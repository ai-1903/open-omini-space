/**
 * 验证码重发与重发限制 · 信息辅助验证提示可自定义。
 *
 *   NODE_OPTIONS=--conditions=react-server npx tsx scripts/probe-password-recovery-resend.ts
 *
 * 覆盖范围与一处如实交代的边界
 *
 * 重发路径要分三层看：
 *
 *   策略读取     getPasswordRecoveryPolicy().resend（开关与间隔，含出厂值）
 *   发信判定     sendRecoveryCode() / checkSendAllowed()（剩余毫秒与当日余量）
 *   动作分叉     resendRecoveryCodeAction()（四道早退：策略不可用、重发未开启、
 *                人机验证、限流）
 *
 * 本探针驱动前两层全部，并驱动动作层两道不需要请求作用域的早退。原因如实写
 * 在下一段：tsx 无 Next 请求作用域，动作一走到 screenAction() 就会在 headers()
 * 上抛；而「限流未过」与「发信成功」两支都在该处之后。
 *
 * 反向对照（缺了该组，一个「恒返回不可重发」的实现也能让主断言全过）：
 *   1. 无历史记录的干净邮箱必须拿到 ok:true 且 remainingToday 等于当日上限 ——
 *      恒不可用的实现当场转红。
 *   2. 开关关闭时动作回 RECOVERY_RESEND_DISABLED_MESSAGE，开关开启且发信层放行时
 *      同一地址拿到 ok:true —— 两条成对，只测前一条会放过「永远拒绝」的实现。
 *
 * 判红方式（逐条给出把哪一处放宽会转红）：
 *   - 去掉 writeBackend 式之外的 resendEnabled 判断（email/settings.ts 的 resend.enabled）
 *     「开关关闭时动作回拒绝」转红。
 *   - 把 checkSendAllowed 的 cooldownMs 参数忽略、恒用 60 秒常量：间隔 30 秒的
 *     「未到间隔返回剩余毫秒」与「到间隔后可重发」两组同时转红（数值对不上）。
 *   - 把 EMAIL_DAILY_LIMIT 判断去掉：「当日上限用尽」转红，remainingToday 不为 0。
 *   - 把 getAssistVerifyFailureMessage 改成 getSettingValue（读工作副本）
 *     「改了但未应用时前台仍读出出厂句」转红。
 *   - 把空串回退去掉：「空白设置读出空串」转红。
 *
 * 会写库：只碰探针自造的三类行（两个固定探测邮箱的验证码行、辅助提示的一项设置、
 * 以及为「已应用副本」一项临时打开的开发模式快照）。开头与结尾各清一次，结尾打印
 * 残留数；开发模式若在结尾仍开着，一律 discard，不留快照。
 */

import "dotenv/config";

import { eq, inArray } from "drizzle-orm";

import { db } from "../src/lib/db";
import { emailVerifications, users } from "../src/lib/db/schema";
import { resendRecoveryCodeAction } from "../src/lib/actions/password-reset";
import {
  prepareRecoveryCodeResend,
  recoveryCodeResendReceipt,
  sendRecoveryCode,
} from "../src/lib/email/recovery";
import {
  EMAIL_DAILY_LIMIT,
  PASSWORD_RESET_UNAVAILABLE_MESSAGE,
  RECOVERY_RESEND_DISABLED_MESSAGE,
  getPasswordRecoveryPolicy,
} from "../src/lib/email/settings";
import {
  checkSendAllowed,
  sendGateMessage,
} from "../src/lib/email/verification";
import { SECURITY_SETTING_KEYS } from "../src/lib/security/settings";
import {
  ASSIST_VERIFY_DEFAULTS,
  ASSIST_VERIFY_SETTING_KEYS,
} from "../src/lib/settings/assist-verify";
import { getAssistVerifyFailureMessage } from "../src/lib/settings/assist-verify-value";
import {
  applyDevMode,
  discardDevMode,
  enterDevMode,
  isDevModeActive,
} from "../src/lib/services/dev-mode";
import {
  deleteSetting,
  getSetting,
  upsertSetting,
} from "../src/lib/services/settings";

let pass = 0;
let failed = 0;

function check(label: string, condition: boolean, detail = ""): void {
  if (condition) {
    pass += 1;
    console.log(`  ok    ${label}`);
    return;
  }

  failed += 1;
  console.error(`  FAIL  ${label}${detail === "" ? "" : `  (${detail})`}`);
}

function section(name: string): void {
  console.log(`\n${name}`);
}

const PROBE_EMAIL = "probe-resend@example.test";
const FRESH_EMAIL = "probe-resend-fresh@example.test";
const RESEND_INTERVAL_SECONDS = 30;
const RESEND_INTERVAL_MS = RESEND_INTERVAL_SECONDS * 1000;

/** 探针会临时改动的设置项，结束时按原样恢复（原本不存在的删掉）。 */
const MANAGED_KEYS = [
  SECURITY_SETTING_KEYS.emailVerifyOnReset,
  SECURITY_SETTING_KEYS.emailHost,
  SECURITY_SETTING_KEYS.emailFrom,
  SECURITY_SETTING_KEYS.emailResendEnabled,
  SECURITY_SETTING_KEYS.emailRecoveryResendIntervalSeconds,
  ASSIST_VERIFY_SETTING_KEYS.failureMessage,
] as const;

type SettingRow = Awaited<ReturnType<typeof getSetting>>;

async function snapshotSettings(): Promise<Map<string, SettingRow>> {
  const snapshot = new Map<string, SettingRow>();

  for (const key of MANAGED_KEYS) {
    snapshot.set(key, await getSetting(key));
  }

  return snapshot;
}

async function restoreSettings(
  snapshot: Map<string, SettingRow>,
): Promise<void> {
  for (const key of MANAGED_KEYS) {
    const row = snapshot.get(key) ?? null;

    if (!row) {
      await deleteSetting(key);
      continue;
    }

    await upsertSetting({
      key,
      value: row.value,
      category: row.category,
      description: row.description ?? undefined,
      exposure: row.exposure,
    });
  }
}

async function writeSetting(
  key: string,
  value: unknown,
  fallbackCategory = "security",
): Promise<void> {
  const row = await getSetting(key);
  const result = await upsertSetting({
    key,
    value,
    category: row?.category ?? fallbackCategory,
    description: row?.description ?? undefined,
    exposure: row?.exposure ?? "protected",
  });

  if (!result.ok) {
    throw new Error(`写设置 ${key} 失败：${result.message}`);
  }
}

function formDataOf(input: Record<string, string>): FormData {
  const data = new FormData();

  for (const [key, value] of Object.entries(input)) {
    data.set(key, value);
  }

  return data;
}

/** 两个对象的键集合是否逐字相同（顺序无关）。 */
function sameKeys(left: object, right: object): boolean {
  return Object.keys(left).sort().join(",") === Object.keys(right).sort().join(",");
}

/** 某个地址在 email_verifications 里的行数。 */
async function countRows(email: string): Promise<number> {
  const rows = await db
    .select({ id: emailVerifications.id })
    .from(emailVerifications)
    .where(eq(emailVerifications.email, email));

  return rows.length;
}

async function clearProbeRows(): Promise<void> {
  await db
    .delete(emailVerifications)
    .where(inArray(emailVerifications.email, [PROBE_EMAIL, FRESH_EMAIL]));
}

/** 往探测地址插一行「刚发出」的记录，用来构造冷却与当日计数。 */
async function insertSendRow(input: {
  userId: string;
  email: string;
  ageMs: number;
  code?: string;
}): Promise<void> {
  await db.insert(emailVerifications).values({
    userId: input.userId,
    email: input.email,
    tokenHash: `recovery-code:probe-${input.code ?? "row"}-${Math.random()}`,
    purpose: "reset",
    expiresAt: new Date(Date.now() + 10 * 60 * 1000),
    createdAt: new Date(Date.now() - input.ageMs),
  });
}

async function main(): Promise<void> {
  const before = await snapshotSettings();

  if (await isDevModeActive()) {
    console.log("跳过：开发模式已被其他进程开启，本探针不修改该状态。");
    await restoreSettings(before);
    process.exit(0);
  }

  await clearProbeRows();

  const [owner] = await db.select({ id: users.id }).from(users).limit(1);

  if (!owner) {
    console.log("跳过：库里无账号行，外键建不出测试数据。");
    await restoreSettings(before);
    process.exit(0);
  }

  try {

    section("一、设置项与策略读取");

    await deleteSetting(SECURITY_SETTING_KEYS.emailResendEnabled);
    await deleteSetting(
      SECURITY_SETTING_KEYS.emailRecoveryResendIntervalSeconds,
    );

    const defaults = await getPasswordRecoveryPolicy();

    check(
      "未配置时重发出厂开启",
      defaults.resend.enabled === true,
      JSON.stringify(defaults.resend),
    );
    check(
      `未配置时重发间隔出厂 ${RESEND_INTERVAL_SECONDS} 秒`,
      defaults.resend.intervalSeconds === RESEND_INTERVAL_SECONDS,
      String(defaults.resend.intervalSeconds),
    );

    await writeSetting(
      SECURITY_SETTING_KEYS.emailRecoveryResendIntervalSeconds,
      30,
    );

    const configured = await getPasswordRecoveryPolicy();

    check(
      "间隔按设置读到",
      configured.resend.intervalSeconds === RESEND_INTERVAL_SECONDS,
      String(configured.resend.intervalSeconds),
    );


    section("二、动作层：策略不可用与重发未开启两道早退");

    await writeSetting(SECURITY_SETTING_KEYS.emailVerifyOnReset, true);
    await writeSetting(SECURITY_SETTING_KEYS.emailHost, "smtp.probe.invalid");
    await writeSetting(SECURITY_SETTING_KEYS.emailFrom, "probe@probe.invalid");
    await writeSetting(SECURITY_SETTING_KEYS.emailResendEnabled, false);

    const resendForm = formDataOf({
      email: PROBE_EMAIL,
      username: "probe-resend-user",
      method: "email_code",
    });

    const disabledAction = await resendRecoveryCodeAction(null, resendForm);

    check(
      "开关关闭时动作回拒绝",
      disabledAction.ok === false,
      JSON.stringify(disabledAction).slice(0, 160),
    );
    check(
      "开关关闭时的提示句来自服务端唯一出口",
      disabledAction.ok === false &&
        disabledAction.message === RECOVERY_RESEND_DISABLED_MESSAGE,
      disabledAction.ok === false ? disabledAction.message : "",
    );

    await writeSetting(SECURITY_SETTING_KEYS.emailHost, "");

    const unavailableAction = await resendRecoveryCodeAction(null, resendForm);

    check(
      "发信未配置时动作回不可用，且先于重发开关判断",
      unavailableAction.ok === false &&
        unavailableAction.message === PASSWORD_RESET_UNAVAILABLE_MESSAGE,
      unavailableAction.ok === false ? unavailableAction.message : "",
    );

    await writeSetting(SECURITY_SETTING_KEYS.emailHost, "smtp.probe.invalid");
    await writeSetting(SECURITY_SETTING_KEYS.emailResendEnabled, true);


    section("三、反向对照：干净地址必须拿得到可重发态");

    const freshGate = await checkSendAllowed(FRESH_EMAIL, new Date(), {
      cooldownMs: RESEND_INTERVAL_MS,
    });

    check(
      "无历史记录的地址放行",
      freshGate.ok === true,
      JSON.stringify(freshGate),
    );
    check(
      "放行时当日余量等于上限",
      freshGate.ok === true && freshGate.remainingToday === EMAIL_DAILY_LIMIT,
      JSON.stringify(freshGate),
    );

    const freshSent = await sendRecoveryCode({
      userId: owner.id,
      email: FRESH_EMAIL,
      codeLength: 6,
      ttlSeconds: 600,
    });

    check(
      "干净地址能真的发出一枚（恒不可用的实现当场转红）",
      freshSent.ok === true,
      JSON.stringify(freshSent),
    );
    check(
      "发完之后当日余量减一",
      freshSent.ok === true && freshSent.remainingToday === EMAIL_DAILY_LIMIT - 1,
      JSON.stringify(freshSent),
    );

    await clearProbeRows();


    section("四、未到重发间隔：回剩余毫秒，且按毫秒断言");

    await insertSendRow({
      userId: owner.id,
      email: PROBE_EMAIL,
      ageMs: 5_000,
    });

    const cooling = await checkSendAllowed(PROBE_EMAIL, new Date(), {
      cooldownMs: RESEND_INTERVAL_MS,
    });

    check(
      "冷却期内被拒",
      cooling.ok === false && cooling.reason === "cooldown",
      JSON.stringify(cooling),
    );
    check(
      "剩余等待是毫秒，且不超过间隔",
      cooling.ok === false &&
        cooling.reason === "cooldown" &&
        cooling.retryAfterMs > 0 &&
        cooling.retryAfterMs <= RESEND_INTERVAL_MS,
      cooling.ok === false && cooling.reason === "cooldown"
        ? String(cooling.retryAfterMs)
        : "",
    );
    check(
      "已过的 5 秒被扣掉（约 25 秒）",
      cooling.ok === false &&
        cooling.reason === "cooldown" &&
        cooling.retryAfterMs <= RESEND_INTERVAL_MS - 4_000 &&
        cooling.retryAfterMs >= RESEND_INTERVAL_MS - 8_000,
      cooling.ok === false && cooling.reason === "cooldown"
        ? String(cooling.retryAfterMs)
        : "",
    );
    check(
      "冷却期内仍报出当日余量",
      cooling.remainingToday === EMAIL_DAILY_LIMIT - 1,
      String(cooling.remainingToday),
    );

    const coolingSend = await sendRecoveryCode({
      userId: owner.id,
      email: PROBE_EMAIL,
      codeLength: 6,
      ttlSeconds: 600,
      cooldownMs: RESEND_INTERVAL_MS,
    });

    check(
      "发信层同样按该间隔拒绝（动作走的就是该分支）",
      coolingSend.ok === false && coolingSend.reason === "cooldown",
      JSON.stringify(coolingSend),
    );
    check(
      "拒绝时两个数都给了界面",
      coolingSend.ok === false &&
        coolingSend.reason === "cooldown" &&
        coolingSend.retryAfterMs > 0 &&
        coolingSend.remainingToday === EMAIL_DAILY_LIMIT - 1,
      JSON.stringify(coolingSend),
    );
    const coolingFailure =
      coolingSend.ok === false && coolingSend.reason === "cooldown"
        ? {
            ok: false as const,
            reason: "cooldown" as const,
            retryAfterMs: coolingSend.retryAfterMs,
            remainingToday: coolingSend.remainingToday,
          }
        : null;

    check(
      "冷却提示句由 sendGateMessage 一处生成",
      coolingFailure !== null && sendGateMessage(coolingFailure).includes("秒"),
      "",
    );


    section("五、到间隔之后可重发");

    await clearProbeRows();
    await insertSendRow({
      userId: owner.id,
      email: PROBE_EMAIL,
      ageMs: RESEND_INTERVAL_MS + 1_000,
    });

    const elapsedGate = await checkSendAllowed(PROBE_EMAIL, new Date(), {
      cooldownMs: RESEND_INTERVAL_MS,
    });

    check(
      "超过间隔之后放行",
      elapsedGate.ok === true,
      JSON.stringify(elapsedGate),
    );

    const resent = await sendRecoveryCode({
      userId: owner.id,
      email: PROBE_EMAIL,
      codeLength: 6,
      ttlSeconds: 600,
      cooldownMs: RESEND_INTERVAL_MS,
    });

    check("可以再发一枚", resent.ok === true, JSON.stringify(resent));
    check(
      "再发之后余量继续递减",
      resent.ok === true && resent.remainingToday === EMAIL_DAILY_LIMIT - 2,
      JSON.stringify(resent),
    );


    section("六、当日上限用尽：余量为 0 并拒绝");

    await clearProbeRows();

    for (let index = 0; index < EMAIL_DAILY_LIMIT; index += 1) {
      await insertSendRow({
        userId: owner.id,
        email: PROBE_EMAIL,
        ageMs: (index + 1) * RESEND_INTERVAL_MS * 2,
        code: String(index),
      });
    }

    const capped = await sendRecoveryCode({
      userId: owner.id,
      email: PROBE_EMAIL,
      codeLength: 6,
      ttlSeconds: 600,
      cooldownMs: RESEND_INTERVAL_MS,
    });

    check(
      "上限用尽被拒",
      capped.ok === false && capped.reason === "daily_limit",
      JSON.stringify(capped),
    );
    check(
      "上限用尽时当日余量为 0",
      capped.ok === false && capped.remainingToday === 0,
      JSON.stringify(capped),
    );

    const cappedGate = await checkSendAllowed(PROBE_EMAIL, new Date(), {
      cooldownMs: RESEND_INTERVAL_MS,
    });

    check(
      "限流判定同样给 0",
      cappedGate.ok === false &&
        cappedGate.reason === "daily_limit" &&
        cappedGate.remainingToday === 0,
      JSON.stringify(cappedGate),
    );
    check(
      "上限提示句提到每日上限",
      sendGateMessage({ ok: false, reason: "daily_limit", remainingToday: 0 }).includes(
        "上限",
      ),
      "",
    );


    section("七、辅助提示：出厂句、改后句、空白回退");

    await deleteSetting(ASSIST_VERIFY_SETTING_KEYS.failureMessage);

    const assistDefault = await getAssistVerifyFailureMessage();

    check(
      "未改动时读出出厂句",
      assistDefault === ASSIST_VERIFY_DEFAULTS.failureMessage,
      assistDefault,
    );

    const custom = "信息验证未通过：本次无法确认环境安全，请改用邮箱验证码。";

    await writeSetting(ASSIST_VERIFY_SETTING_KEYS.failureMessage, custom, "users");

    check(
      "改动之后读出改后句",
      (await getAssistVerifyFailureMessage()) === custom,
      await getAssistVerifyFailureMessage(),
    );

    await writeSetting(ASSIST_VERIFY_SETTING_KEYS.failureMessage, "   ", "users");

    check(
      "纯空白退回出厂句，而不是读出空白",
      (await getAssistVerifyFailureMessage()) ===
        ASSIST_VERIFY_DEFAULTS.failureMessage,
      await getAssistVerifyFailureMessage(),
    );


    section("八、辅助提示读的是已应用副本");

    await deleteSetting(ASSIST_VERIFY_SETTING_KEYS.failureMessage);

    const entered = await enterDevMode("probe-password-recovery-resend");

    check("进入开发模式（拍下当前快照）", entered.ok, JSON.stringify(entered));

    if (entered.ok) {
      await writeSetting(ASSIST_VERIFY_SETTING_KEYS.failureMessage, custom, "users");

      const whileDraft = await getAssistVerifyFailureMessage();

      check(
        "改了但未应用时，前台仍读出出厂句",
        whileDraft === ASSIST_VERIFY_DEFAULTS.failureMessage,
        whileDraft,
      );

      const applied = await applyDevMode();

      check("应用改动", applied.ok, JSON.stringify(applied));

      const afterApply = await getAssistVerifyFailureMessage();

      check(
        "应用之后前台读出改后句",
        afterApply === custom,
        afterApply,
      );
    }
    section("九、重发回执：匹配与不匹配逐字同形");

    const receiptPolicy = await getPasswordRecoveryPolicy();

    /*
      成对比较必须钉住同一个时刻：两次调用相隔几毫秒时，冷却剩余的毫秒数会差 1，
      该差值来自调用时刻，与形状无关。`prepareRecoveryCodeResend()` 的 `now` 入参
      正是为成对比较留的。
    */
    const fixedNow = new Date();

    await clearProbeRows();

    /*
      不匹配一支：账号定位不到，因此不写发送记录。回执仍要走同一个构造点，
      与下面真发成功一支逐字相同，本动作才不成「某地址是否注册过」的探测接口。
    */
    const unmatched = await prepareRecoveryCodeResend({
      policy: receiptPolicy,
      email: FRESH_EMAIL,
      matchedUserId: null,
      now: fixedNow,
    });

    check(
      "不匹配时也回「已受理」形状",
      unmatched.receipt.sent === true,
      JSON.stringify(unmatched.receipt),
    );
    check("不匹配时不带明文验证码", unmatched.code === null);
    check(
      "不匹配时不写发送记录",
      (await countRows(FRESH_EMAIL)) === 0,
      String(await countRows(FRESH_EMAIL)),
    );

    const matched = await prepareRecoveryCodeResend({
      policy: receiptPolicy,
      email: FRESH_EMAIL,
      matchedUserId: owner.id,
      now: fixedNow,
    });

    check("匹配时给出明文验证码", matched.code !== null);
    check(
      "匹配时写了发送记录",
      (await countRows(FRESH_EMAIL)) === 1,
      String(await countRows(FRESH_EMAIL)),
    );

    check(
      "两次回执键集合逐字相同",
      sameKeys(unmatched.receipt, matched.receipt),
      `${Object.keys(unmatched.receipt).join(",")} / ${Object.keys(matched.receipt).join(",")}`,
    );
    check(
      "两次回执的 JSON 逐字相同",
      JSON.stringify(unmatched.receipt) === JSON.stringify(matched.receipt),
      `${JSON.stringify(unmatched.receipt)} / ${JSON.stringify(matched.receipt)}`,
    );
    check(
      "放行支 retryAfterMs 取间隔毫秒",
      unmatched.receipt.sent === true &&
        unmatched.receipt.retryAfterMs === RESEND_INTERVAL_MS,
      JSON.stringify(unmatched.receipt),
    );
    check(
      "放行支 remainingToday 按发完扣一",
      unmatched.receipt.sent === true &&
        unmatched.receipt.remainingToday === EMAIL_DAILY_LIMIT - 1,
      JSON.stringify(unmatched.receipt),
    );

    /* 冷却期内，两支仍然同形 */

    await clearProbeRows();
    await insertSendRow({ userId: owner.id, email: PROBE_EMAIL, ageMs: 5_000 });

    const coolingMatched = await prepareRecoveryCodeResend({
      policy: receiptPolicy,
      email: PROBE_EMAIL,
      matchedUserId: owner.id,
      now: fixedNow,
    });
    const coolingUnmatched = await prepareRecoveryCodeResend({
      policy: receiptPolicy,
      email: PROBE_EMAIL,
      matchedUserId: null,
      now: fixedNow,
    });

    check(
      "冷却时两支都回 sent:false 与 cooldown",
      coolingMatched.receipt.sent === false &&
        coolingMatched.receipt.reason === "cooldown" &&
        coolingUnmatched.receipt.sent === false &&
        coolingUnmatched.receipt.reason === "cooldown",
      `${JSON.stringify(coolingMatched.receipt)} / ${JSON.stringify(coolingUnmatched.receipt)}`,
    );
    check(
      "冷却时两支逐字相同",
      JSON.stringify(coolingMatched.receipt) ===
        JSON.stringify(coolingUnmatched.receipt),
      `${JSON.stringify(coolingMatched.receipt)} / ${JSON.stringify(coolingUnmatched.receipt)}`,
    );
    check(
      "冷却剩余按毫秒且不超过间隔",
      coolingMatched.receipt.sent === false &&
        coolingMatched.receipt.retryAfterMs > 0 &&
        coolingMatched.receipt.retryAfterMs <= RESEND_INTERVAL_MS,
      JSON.stringify(coolingMatched.receipt),
    );
    check(
      "冷却时两支都不写新记录",
      (await countRows(PROBE_EMAIL)) === 1,
      String(await countRows(PROBE_EMAIL)),
    );

    /* 上限用尽，两支仍然同形 */

    await clearProbeRows();

    for (let index = 0; index < EMAIL_DAILY_LIMIT; index += 1) {
      await insertSendRow({
        userId: owner.id,
        email: PROBE_EMAIL,
        ageMs: (index + 1) * RESEND_INTERVAL_MS * 2,
        code: `shape-${index}`,
      });
    }

    const cappedMatched = await prepareRecoveryCodeResend({
      policy: receiptPolicy,
      email: PROBE_EMAIL,
      matchedUserId: owner.id,
      now: fixedNow,
    });
    const cappedUnmatched = await prepareRecoveryCodeResend({
      policy: receiptPolicy,
      email: PROBE_EMAIL,
      matchedUserId: null,
      now: fixedNow,
    });

    check(
      "上限用尽时两支都回 daily_limit",
      cappedMatched.receipt.sent === false &&
        cappedMatched.receipt.reason === "daily_limit" &&
        cappedUnmatched.receipt.sent === false &&
        cappedUnmatched.receipt.reason === "daily_limit",
      `${JSON.stringify(cappedMatched.receipt)} / ${JSON.stringify(cappedUnmatched.receipt)}`,
    );
    check(
      "上限用尽时两支逐字相同",
      JSON.stringify(cappedMatched.receipt) ===
        JSON.stringify(cappedUnmatched.receipt),
      `${JSON.stringify(cappedMatched.receipt)} / ${JSON.stringify(cappedUnmatched.receipt)}`,
    );
    check(
      "上限用尽时 retryAfterMs 归 0、余量归 0",
      cappedMatched.receipt.sent === false &&
        cappedMatched.receipt.retryAfterMs === 0 &&
        cappedMatched.receipt.remainingToday === 0,
      JSON.stringify(cappedMatched.receipt),
    );

    /* 构造点自身的号码映射（两条路共用此处） */

    const pureCooldown = recoveryCodeResendReceipt({
      policy: receiptPolicy,
      gate: { ok: false, reason: "cooldown", retryAfterMs: 12_345, remainingToday: 2 },
    });
    const pureDaily = recoveryCodeResendReceipt({
      policy: receiptPolicy,
      gate: { ok: false, reason: "daily_limit", remainingToday: 0 },
    });
    const pureOk = recoveryCodeResendReceipt({
      policy: receiptPolicy,
      gate: { ok: true, remainingToday: 3 },
    });

    check(
      "构造点按文档映射 cooldown",
      pureCooldown.sent === false &&
        pureCooldown.retryAfterMs === 12_345 &&
        pureCooldown.remainingToday === 2,
      JSON.stringify(pureCooldown),
    );
    check(
      "构造点按文档映射 daily_limit",
      pureDaily.sent === false &&
        pureDaily.retryAfterMs === 0 &&
        pureDaily.remainingToday === 0,
      JSON.stringify(pureDaily),
    );
    check(
      "构造点放行支取间隔并扣一",
      pureOk.sent === true &&
        pureOk.retryAfterMs === RESEND_INTERVAL_MS &&
        pureOk.remainingToday === 2,
      JSON.stringify(pureOk),
    );

  } finally {
    if (await isDevModeActive()) {
      const discarded = await discardDevMode();
      console.log(`清理：开发模式已丢弃（${JSON.stringify(discarded)}）`);
    }

    await clearProbeRows();
    await restoreSettings(before);

    const residue = await db
      .select({ email: emailVerifications.email })
      .from(emailVerifications)
      .where(inArray(emailVerifications.email, [PROBE_EMAIL, FRESH_EMAIL]));

    check("残留为 0", residue.length === 0, String(residue.length));
  }

  console.log(`\n${pass} 通过 / ${failed} 失败`);
  process.exit(failed === 0 ? 0 : 1);
}

void main();
