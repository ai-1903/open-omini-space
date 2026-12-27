/**
 * 日志覆盖探针：三档日志的入口判据，以及被点名的失败路径确实会写日志。
 *
 *   NODE_OPTIONS=--conditions=react-server npx tsx scripts/probe-log-coverage.ts
 *
 * 必须带条件旗标：lib/logs 与 lib/services 下的模块都 import 了 server-only。
 *
 * 本探针写开发库（一个夹具用户、若干条 system_logs 行），执行完按固定前缀自清并打印残留。
 *
 * 覆盖：
 *   - 三个写入入口的形状：logSystem 无操作者、logOperation 必带操作者、logUi 无操作者；
 *   - 写入失败不抛：用一个不存在的操作者 id 触发外键错误，断言返回 false 而不是抛错；
 *   - 被点名的失败路径：发信未配置、登录失败分档、Passkey 失败事件类型；
 *   - 后台日志页对操作日志显示操作者一列（源码判据，无请求上下文也能查）；
 *   - 管理动作的操作日志调用点仍在（覆盖台账，删掉任一处即转红）。
 *
 * 覆盖不到的（如实列出）：对象存储失败需要一套可用的对象存储配置，本探针不碰设置；
 * 该两条路径只做源码判据。
 *
 * 判红方式（每条都要照做一次）：
 *   - 入口判据：让 logOperation 不传 actorId，或把 writeLog 的 catch 改成 rethrow；
 *   - 发信路径：删掉 email/send.ts 里 not_configured 分支的 logSystem；
 *   - 分档：把 authenticate 的 onFailure 调用删掉；
 *   - 覆盖台账：删掉任一被列出文件里的 logOperation 调用；
 *   - 日志页：把 page.tsx 里 channel === "operation" 对应的一列删掉。
 */

import "dotenv/config";

import { readFileSync } from "node:fs";

import { eq, inArray, like } from "drizzle-orm";

import { db } from "@/lib/db";
import { systemLogs, users } from "@/lib/db/schema";
import { sendEmail } from "@/lib/email/send";
import { getSmtpConfig } from "@/lib/email/settings";
import { actorLabel, showsActorColumn } from "@/lib/logs/levels";
import { logOperation, logSystem, logUi } from "@/lib/logs/write";
import { eventTypeById } from "@/lib/security/event-types";
import { authenticate } from "@/lib/services/users";

/* --- 断言 --- */

let passed = 0;
let skipped = 0;
const failures: string[] = [];

function ok(label: string, condition: boolean, detail = ""): void {
  if (condition) {
    passed += 1;
    console.log(`  ok    ${label}`);
  } else {
    failures.push(`${label}${detail ? ` - ${detail}` : ""}`);
    console.log(`  FAIL  ${label}${detail ? ` - ${detail}` : ""}`);
  }
}

function skip(label: string, why: string): void {
  skipped += 1;
  console.log(`  skip  ${label} - ${why}`);
}

function section(name: string): void {
  console.log(`\n== ${name}`);
}

let reported = false;

process.on("exit", () => {
  if (reported) return;

  console.error("\n警告：探针在打印结果之前就退出了，该情况算失败，不算通过。");
  process.exitCode = 1;
});

/* --- 夹具 --- */

const PREFIX = "probe-logcov-";
const USERNAME = `${PREFIX}user`;
/** 本探针写的事件名前缀。清理按该前缀精确删，不猜「哪些行看着像探针造的」。 */
const EVENT_PREFIX = "probe.logcov";
const ACTOR_MISSING = "00000000-0000-0000-0000-000000000001";

async function cleanup(): Promise<void> {
  const ids = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.username, USERNAME));

  await db.delete(systemLogs).where(like(systemLogs.event, `${EVENT_PREFIX}%`));

  if (ids.length > 0) {
    // 先删日志再删用户：actor_id 的外键是 SET NULL，反过来的话行会留下来。
    await db
      .delete(systemLogs)
      .where(inArray(systemLogs.actorId, ids.map((row) => row.id)));
    await db.delete(users).where(inArray(users.id, ids.map((row) => row.id)));
  }
}

async function residual(): Promise<number> {
  const ids = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.username, USERNAME));

  const rows = await db
    .select({ id: systemLogs.id })
    .from(systemLogs)
    .where(like(systemLogs.event, `${EVENT_PREFIX}%`));

  return rows.length + ids.length;
}

async function rowOf(event: string): Promise<{
  channel: string;
  level: string;
  actorId: string | null;
  message: string;
  detail: Record<string, unknown>;
} | null> {
  const rows = await db
    .select({
      channel: systemLogs.channel,
      level: systemLogs.level,
      actorId: systemLogs.actorId,
      message: systemLogs.message,
      detail: systemLogs.detail,
    })
    .from(systemLogs)
    .where(eq(systemLogs.event, event))
    .limit(1);

  return rows[0] ?? null;
}

/* --- 主体 --- */

async function main(): Promise<void> {
  await cleanup();

  const [actor] = await db
    .insert(users)
    .values({
      username: USERNAME,
      email: `${PREFIX}user@example.invalid`,
      nickname: "日志探针",
    })
    .returning({ id: users.id });

  /* --- A. 三个入口的形状 --- */
  section("A. 三个写入入口");

  const systemWritten = await logSystem({
    level: "info",
    event: `${EVENT_PREFIX}.system`,
    message: "系统档写入判据。",
    detail: { probe: true },
  });

  ok("logSystem 返回 true", systemWritten === true);

  const systemRow = await rowOf(`${EVENT_PREFIX}.system`);
  ok("系统档的 channel 是 system", systemRow?.channel === "system", String(systemRow?.channel));
  ok("系统档的操作者恒为 null", systemRow?.actorId === null);

  const operationWritten = await logOperation(actor.id, {
    level: "success",
    event: `${EVENT_PREFIX}.operation`,
    message: "操作档写入判据。",
    detail: { probe: true },
  });

  ok("logOperation 返回 true", operationWritten === true);

  const operationRow = await rowOf(`${EVENT_PREFIX}.operation`);
  ok("操作档的 channel 是 operation", operationRow?.channel === "operation", String(operationRow?.channel));
  ok("操作档记下了操作者", operationRow?.actorId === actor.id, String(operationRow?.actorId));

  const uiWritten = await logUi({
    level: "warning",
    event: `${EVENT_PREFIX}.ui`,
    message: "UI 档写入判据。",
    detail: { probe: true },
  });

  ok("logUi 返回 true", uiWritten === true);

  const uiRow = await rowOf(`${EVENT_PREFIX}.ui`);
  ok("UI 档的 channel 是 ui", uiRow?.channel === "ui", String(uiRow?.channel));
  ok("UI 档的操作者恒为 null", uiRow?.actorId === null);

  /*
    写入失败不抛：一个不存在的操作者会撞上外键约束，而写入层对自身失败只打告警。
    断言的是返回值，不是控制台输出 —— 后者读不到。
  */
  let writeFailureThrew = false;
  let writeFailureResult: boolean | null = null;

  try {
    writeFailureResult = await logOperation(ACTOR_MISSING, {
      level: "info",
      event: `${EVENT_PREFIX}.shouldFail`,
      message: "该行写不进去（操作者不存在）。",
      detail: {},
    });
  } catch {
    writeFailureThrew = true;
  }

  ok("写入失败不抛错", !writeFailureThrew);
  ok("写入失败返回 false", writeFailureResult === false, String(writeFailureResult));
  ok(
    "失败的写入未留下行",
    (await rowOf(`${EVENT_PREFIX}.shouldFail`)) === null,
  );

  /* --- B. 被点名的失败路径 --- */
  section("B. 被点名的失败路径");

  const smtp = await getSmtpConfig();

  if (smtp.host === "" || smtp.from === "") {
    const before = await db
      .select({ id: systemLogs.id })
      .from(systemLogs)
      .where(eq(systemLogs.event, "email.notConfigured"));
    const beforeIds = new Set(before.map((row) => row.id));

    const mail = await sendEmail({
      to: `${PREFIX}recipient@example.invalid`,
      subject: "日志覆盖探针",
      text: "该邮件不会真的发出：开发库未配发信服务器。",
    });

    ok("未配置发信时 sendEmail 回 not_configured", mail.ok === false && mail.reason === "not_configured", JSON.stringify(mail));

    const after = await db
      .select({ id: systemLogs.id })
      .from(systemLogs)
      .where(eq(systemLogs.event, "email.notConfigured"));

    const created = after.filter((row) => !beforeIds.has(row.id));
    ok("发信未配置写了一条系统日志", created.length >= 1, `新增 ${created.length} 条`);

    /*
      收件地址不能出现在 detail 里：本表会被导出成文件交给内测反馈流程。
      该断言与实现是同一件事的两面，所以必须能判红。
    */
    const createdRow = await rowOf("email.notConfigured");
    ok(
      "系统日志的 detail 里无收件地址",
      JSON.stringify(createdRow?.detail ?? {}).includes(PREFIX) === false,
      JSON.stringify(createdRow?.detail),
    );

    // 只清本次新增的行，别人的行一行不碰。
    if (created.length > 0) {
      await db
        .delete(systemLogs)
        .where(inArray(systemLogs.id, created.map((row) => row.id)));
    }
  } else {
    skip("发信失败路径写系统日志", "开发库配了发信服务器，本探针不发真信");
  }

  let loginReason: string | null = null;
  const loginResult = await authenticate(
    `${PREFIX}no-such-user`,
    "probe-password",
    (reason) => {
      loginReason = reason;
    },
  );

  ok("不存在的账号登录失败", loginResult.ok === false);
  ok("失败原因回调给出 unknown_identifier", loginReason === "unknown_identifier", String(loginReason));

  const disabledType = eventTypeById("auth.loginFailedDisabled");
  ok("停用账号登录失败已登记为事件类型", disabledType !== null);
  ok("该事件是 negative", disabledType?.kind === "negative", String(disabledType?.kind));

  for (const type of ["identity.passkeyRegistrationFailed", "identity.passkeyAssertionFailed"]) {
    ok(`${type} 已登记`, eventTypeById(type) !== null);
  }

  /* --- C. 覆盖台账 --- */
  section("C. 覆盖台账（源码判据）");

  /*
    上述文件里的管理动作此前均无操作日志。台账断言的是「调用点还在」——
    数量取本轮落下的值，判据是「不少于该数」：删掉任一处即转红，而以后在同一个
    文件里补新调用不会误报。加了新调用时把该数一并提高，让台账继续有效。

    注意：只数 logOperation( 的调用，不数 import —— 后者无括号。
  */
  const operationFiles: Array<[string, number]> = [
    ["src/lib/actions/categories.ts", 2],
    ["src/lib/actions/tags.ts", 1],
    ["src/lib/actions/gallery.ts", 3],
    ["src/lib/actions/notices.ts", 1],
    ["src/lib/actions/legal.ts", 1],
    ["src/lib/actions/media.ts", 5],
    ["src/lib/actions/comments.ts", 3],
    ["src/lib/actions/essays.ts", 2],
    ["src/lib/actions/moments.ts", 4],
    ["src/lib/actions/live-text.ts", 3],
  ];

  for (const [file, expected] of operationFiles) {
    const source = readFileSync(file, "utf8");
    const count = source.split("logOperation(").length - 1;

    ok(`${file} 的操作日志调用点不少于 ${expected}`, count >= expected, `实际 ${count} 处`);
  }

  const storageSource = readFileSync("src/lib/services/storage.ts", "utf8");
  ok(
    "对象存储失败落系统日志",
    storageSource.includes('event: "storage.unreachable"') &&
      storageSource.includes('event: "storage.rejected"'),
  );

  const emailSource = readFileSync("src/lib/email/send.ts", "utf8");
  ok(
    "发信失败落系统日志",
    emailSource.includes('event: "email.sendFailed"') &&
      emailSource.includes('event: "email.notConfigured"'),
  );

  /* --- D. 后台日志页 --- */
  section("D. 后台日志页");

  /*
    判据分两层：取值层验 showsActorColumn 与 actorLabel 的行为（能被变异打断），
    接线层验表头列与单元格列各自真的渲染 —— 按块比，不数出现次数。数次数会被注释里的
    函数名撑住：注释提一句函数名，把表头块删掉就测不出来（独立验收指出过该形状）。
  */
  ok("操作档显示操作者列", showsActorColumn("operation"));
  ok("系统档不显示操作者列", !showsActorColumn("system"));
  ok("UI 档不显示操作者列", !showsActorColumn("ui"));
  ok("无操作者时显示破折号", actorLabel(null) === "—", actorLabel(null));
  ok(
    "有操作者时取 uuid 前 8 位",
    actorLabel("01234567-89ab-cdef-0123-456789abcdef") === "01234567",
    actorLabel("01234567-89ab-cdef-0123-456789abcdef"),
  );

  const pageSource = readFileSync(
    "src/app/dashboard/settings/security/log/page.tsx",
    "utf8",
  );

  /*
    两处分别比：表头处要判定加「操作者」表头，单元格处要判定加 actorLabel 取值。
    两条独立 —— 删掉任一处都各自转红，而单靠「函数名出现几次」做不到。
  */
  const actorHeaderRendered =
    /\{showsActorColumn\(channel\)\s*\?\s*\(\s*<th[^>]*>操作者<\/th>\s*\)\s*:\s*null\}/.test(
      pageSource,
    );
  const actorCellRendered =
    /\{showsActorColumn\(channel\)\s*\?\s*\(\s*<td[^>]*>\s*\{actorLabel\(row\.actorId\)\}\s*<\/td>\s*\)\s*:\s*null\}/.test(
      pageSource,
    );

  ok("表头渲染操作者列", actorHeaderRendered);
  ok("单元格渲染操作者取值", actorCellRendered);

  /* --- E. 清理与残留 --- */
  section("E. 清理与残留");

  await cleanup();

  const after = await residual();
  ok("残留行数为 0", after === 0, `实际 ${after} 行`);
}

main()
  .then(() => {
    console.log(
      `\n汇总：通过 ${passed} / 失败 ${failures.length} / 跳过 ${skipped}`,
    );

    if (failures.length > 0) {
      console.log("\n失败清单：");
      for (const failure of failures) console.log(`  FAIL  ${failure}`);
    }

    reported = true;
    process.exit(failures.length === 0 ? 0 : 1);
  })
  .catch(async (error) => {
    console.error("\n警告：探针抛错，尽力清理后退出：", error);

    try {
      await cleanup();
    } catch (cleanupError) {
      console.error("警告：清理也失败了：", cleanupError);
    }

    reported = true;
    process.exitCode = 1;
  });
