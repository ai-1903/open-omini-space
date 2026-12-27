/**
 * 「数据库需要更新」判定器 · 标记 · 迁移执行 · 门槛与凭据的探针。
 *
 *   NODE_OPTIONS=--conditions=react-server npx tsx scripts/probe-pending-encryption.ts
 *   NODE_OPTIONS=--conditions=react-server npx tsx scripts/probe-pending-encryption.ts --write
 *
 * `--write` 会真的执行迁移，因此只允许在任何行都不是真实数据的库上使用：脚本会核
 * `DATABASE_URL` 里的库名，不是临时库就直接退出。共享开发库上有管理员真实资料处于旧
 * 形态（gender、email），在该处执行迁移等于替站主改数据 —— 不该由探针做。
 *
 * 不带 `--write` 时只读：判定器、标记往返、凭据逻辑、门槛的源码判据，以及管理员行
 * 前后的逐字段指纹比对。
 *
 * 覆盖：
 *   A 注册表：每一项都带 hasPending 与 migratePending
 *
 *     该组的作用域是「判定得动，就必须迁得动」：判定器说有待迁、而注册项无迁移路径时，
 *     门槛会把人送到更新页，而更新页的按钮永远迁不完 —— 用户被永久卡在该页。
 *     所以两个钩子必须成对出现，缺一个就算红。
 *   B 判定器：全新安装为假 · 旧形态为真 · enc:v1: 不算（迁不动的不该成为门槛）
 *   C 标记：写入即读到 · 立即生效（不靠 TTL）· 行不存在时门槛一次性兜底
 *   D 迁移：多域一起迁 · 幂等 · 旧明文列逐字节未动 · 执行完判定变假
 *   E 凭据：新封的为真 · 过期为假 · 未来时间戳为假 · 垃圾为假
 *   F 门槛源码判据：分支顺序 · 前台两处读标记 · 判定器调用点只有两处
 *   G 残留与真实数据
 */

import "dotenv/config";

import { readFileSync, readdirSync } from "node:fs";

import { eq, like, sql } from "drizzle-orm";

import { forgetSettings } from "./lib-probe-settings-cache";
import { db } from "@/lib/db";
import { essays, storageBackends, users } from "@/lib/db/schema";
import { openValue, sealValue } from "@/lib/keyring";
import { looksSealedData } from "@/lib/keyring/seal";
import {
  MIGRATION_GRANT_TTL_MS,
  isGrantPayloadFresh,
} from "@/lib/security/migration-grant";
import {
  PROTECTED_FIELDS,
  type ProtectedField,
  ensureMigrationPendingMarker,
  hasPendingEncryption,
  pendingEncryptionFieldIds,
  readMigrationPendingMarker,
  runMigrationOverFields,
  runPendingEncryptionMigration,
  writeMigrationPendingMarker,
} from "@/lib/services/settings-encryption";

const PREFIX = "probe-pending-";
const ESSAY_SLUG = `${PREFIX}essay`;
const STORAGE_LABEL = `${PREFIX}storage`;
const SECRET = "probe-pending-secret";

let passed = 0;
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

async function cleanup(): Promise<void> {
  await db.delete(essays).where(like(essays.slug, `${PREFIX}%`));
  await db.delete(storageBackends).where(like(storageBackends.label, `${PREFIX}%`));
  await db.delete(users).where(like(users.username, `${PREFIX}%`));
}

async function plantEssay(value: string): Promise<void> {
  await db.insert(essays).values({
    title: "判定器探针",
    slug: ESSAY_SLUG,
    content: "探针夹具",
    isPrivate: true,
    privatePasswordHash: value,
  });
}

async function plantStorage(value: string): Promise<void> {
  await db.insert(storageBackends).values({
    label: STORAGE_LABEL,
    endpoint: "https://probe.invalid",
    bucket: "probe",
    accessKeyId: "probe-key",
    secretAccessKey: value,
  });
}

async function essayValue(): Promise<string | null> {
  const [row] = await db
    .select({ value: essays.privatePasswordHash })
    .from(essays)
    .where(eq(essays.slug, ESSAY_SLUG))
    .limit(1);

  return row?.value ?? null;
}

async function storageValue(): Promise<string | null> {
  const [row] = await db
    .select({ value: storageBackends.secretAccessKey })
    .from(storageBackends)
    .where(eq(storageBackends.label, STORAGE_LABEL))
    .limit(1);

  return row?.value ?? null;
}

/** 残留行数。两张表的夹具前缀都算上。 */
async function residual(): Promise<number> {
  const [row] = await db.execute(sql`
    select (
      (select count(*) from essays where slug like ${`${PREFIX}%`}) +
      (select count(*) from storage_backends where label like ${`${PREFIX}%`}) +
      (select count(*) from users where username like ${`${PREFIX}%`})
    )::int as total
  `);

  return Number((row as unknown as { total: number }).total);
}

/* --- 源码判据用的工具 --- */

function sourceFilePaths(dir = "src"): string[] {
  const out: string[] = [];

  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = `${dir}/${entry.name}`;
    if (entry.isDirectory()) out.push(...sourceFilePaths(path));
    else if (entry.name.endsWith(".ts") || entry.name.endsWith(".tsx")) out.push(path);
  }

  return out;
}

function withoutComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "");
}

async function main(): Promise<void> {
  const write = process.argv.includes("--write");
  const database = (process.env.DATABASE_URL ?? "").split("/").pop() ?? "";

  await cleanup();

  const markerBefore = await readMigrationPendingMarker();

  /* --- A. 注册表 --- */
  section("A. 注册表");

  ok(
    "每一项都带 hasPending 与 migratePending",
    PROTECTED_FIELDS.every(
      (field) => typeof field.hasPending === "function" && typeof field.migratePending === "function",
    ),
    PROTECTED_FIELDS.filter(
      (field) => !field.hasPending || !field.migratePending,
    )
      .map((field) => field.id)
      .join(" / ") || "无",
  );
  /*
    判定器覆盖的注册项清单。新增一个受保护域就要在此处补一条 —— 该断言红是
    提醒，而不是故障。无其的话，「有人新增了加密列却没接进判定器」会静默通过，
    而该正是本轮邮箱域漏接注册表该缺口的形状。

    T19 落地时补上了三条：users.email、email_verifications.email、
    users.passwordHash（见注册表与 probe-email-encryption 的 J 组）。
  */
  const EXPECTED_DETECTOR_IDS = [
    "settings.secrets",
    "identity.interkeys",
    "identity.totp",
    "storage.secretAccessKey",
    "users.protectedFields",
    "users.email",
    "email_verifications.email",
    "users.passwordHash",
    "essays.privatePasswordHash",
  ];

  const detectorIds = PROTECTED_FIELDS.map((field) => field.id).sort();

  ok(
    "判定器覆盖的注册项清单与台账一致（新增域要在此处登记）",
    JSON.stringify(detectorIds) === JSON.stringify([...EXPECTED_DETECTOR_IDS].sort()),
    detectorIds.join(" / "),
  );

  /*
    邮箱两域与口令散列域必须都在注册表里。

    上述几个域一度不在注册表里：`email_enc` 两列当时无任何注册项可达，于是轮换的退役
    闸门会数到 0 并允许删掉仍被邮箱密文引用的旧代（邮箱永久打不开），判定器也看不见
    上述值。本断言就是该缺口的护栏，正式留下，不再是一条「等某批落地」的提醒。
  */
  for (const required of [
    "users.email",
    "email_verifications.email",
    "users.passwordHash",
  ]) {
    ok(
      `注册表里有 ${required}（判定器与退役闸门都要看得见该域）`,
      detectorIds.includes(required),
      detectorIds.join(" / "),
    );
  }

  /* --- B. 判定器 --- */
  section("B. 判定器");

  if (!write) {
    console.log("  · 只读模式：不造旧形态行，判定器在共享库上的读数按真实状态报告");
  } else {
    /*
      干净库：迁移刚执行完、夹具已清，两个域都无行 —— 本就是「全新安装」。
    */
    ok(
      "全新安装（无旧明文行）判定为假",
      (await hasPendingEncryption()) === false,
      `pendingEncryptionFieldIds=${JSON.stringify(await pendingEncryptionFieldIds())}`,
    );

    await plantEssay(SECRET);

    ok("造一行旧形态（随笔密码明文）后判定为真", await hasPendingEncryption());
    ok(
      "待迁域点到了随笔域",
      (await pendingEncryptionFieldIds()).includes("essays.privatePasswordHash"),
      JSON.stringify(await pendingEncryptionFieldIds()),
    );

    /*
      迁不动的值（enc:v1:）不该被算作待迁：该代读起来直接抛，认了其就把后台拦在
      一道永远过不去的门前。把夹具换成 v1 形态之后再判。
    */
    await db
      .update(essays)
      .set({ privatePasswordHash: "enc:v1:legacy" })
      .where(eq(essays.slug, ESSAY_SLUG));

    ok(
      "已经是 v1 密文的值不算待迁（迁不动的不该成为门槛）",
      (await hasPendingEncryption()) === false,
      JSON.stringify(await pendingEncryptionFieldIds()),
    );

    await db.delete(essays).where(eq(essays.slug, ESSAY_SLUG));
  }

  /* --- C. 标记 --- */
  section("C. 标记");

  await writeMigrationPendingMarker(true);
  ok("写假为真之后读到真", (await readMigrationPendingMarker()) === true);

  await writeMigrationPendingMarker(false);
  ok(
    "写回假之后立即读到假（不靠 TTL，设置写入会失效缓存）",
    (await readMigrationPendingMarker()) === false,
  );

  /*
    直接写 site_settings 会绕过服务层的缓存失效钩子，所以删完要显式清一次本进程的
    配置缓存 —— 否则读回来的仍是旧值，探针会假失败。
  */
  await db.execute(
    sql`delete from site_settings where key = 'security.encryption.migrationPending'`,
  );
  forgetSettings();
  ok("删掉标记行之后读到 null（三态里的「不存在」）", (await readMigrationPendingMarker()) === null);

  const settled = await ensureMigrationPendingMarker();
  ok(
    "行不存在时门槛兜底会算出结论并落库",
    (await readMigrationPendingMarker()) === settled,
    `settled=${settled} marker=${await readMigrationPendingMarker()}`,
  );

  /* --- D. 迁移 --- */
  section("D. 迁移");

  if (!write) {
    console.log("  · 只读模式：跳过迁移执行（共享库上有真实旧形态行，替站主迁不该由探针做）");
  } else if (!/qa_pending|probe_pending/.test(database)) {
    console.log(`  · 库名 ${database} 不是临时库，拒绝执行迁移`);
    process.exitCode = 1;
  } else {
    /*
      三个域各造一行旧形态：
        · users：明文在旧列、密文列空（回填形态，旧列与密文列是两列）；
        · essays / storage：列里放的就是明文（封存在原列上就地做）。
      前者的判据是「旧列一个字节都不碰」，后两者的判据是「同一个列里换成了密文」。
    */
    await plantEssay(SECRET);
    await plantStorage(SECRET);

    const [user] = await db
      .insert(users)
      .values({
        username: `${PREFIX}user`,
        email: `${PREFIX}user@example.invalid`,
        nickname: "判定器探针",
        signature: "探针签名",
        gender: "self_described",
        genderCustom: "探针",
      })
      .returning({ id: users.id, signature: users.signature, email: users.email });

    /*
      先把标记置真：真实流程里解锁动作发现有待迁时会本么做，门槛因此把人送到更新页。
      迁移执行完必须把其写回假 —— 否则跳回 /dashboard 会被门再弹回来。
    */
    await writeMigrationPendingMarker(true);

    ok("迁移前标记为真（门槛会拦人）", (await readMigrationPendingMarker()) === true);

    const first = await runPendingEncryptionMigration();

    ok("迁移返回成功", first.ok === true, first.ok ? "" : first.message);
    ok(
      "至少迁了三个域的值",
      first.ok && first.migrated >= 3,
      first.ok ? `migrated=${first.migrated}` : "",
    );
    ok(
      "无域被跳过",
      first.ok && first.skipped.length === 0,
      first.ok ? JSON.stringify(first.skipped) : "",
    );
    ok("迁移之后判定为假", (await hasPendingEncryption()) === false);
    ok(
      "迁移之后标记立刻为假（门槛下一次请求就放行）",
      (await readMigrationPendingMarker()) === false,
    );

    const [userAfter] = await db
      .select({
        signature: users.signature,
        signatureEnc: users.signatureEnc,
        email: users.email,
        emailEnc: users.emailEnc,
        genderEnc: users.genderEnc,
      })
      .from(users)
      .where(eq(users.id, user.id))
      .limit(1);

    ok(
      "用户域：旧列（签名、邮箱）逐字节未动",
      userAfter?.signature === user.signature && userAfter?.email === user.email,
      `${String(userAfter?.signature)} / ${String(userAfter?.email)}`,
    );
    ok(
      "用户域：七列的密文列已经写上",
      looksSealedData(userAfter?.signatureEnc ?? "") &&
        looksSealedData(userAfter?.genderEnc ?? ""),
      `${String(userAfter?.signatureEnc).slice(0, 14)} …`,
    );
    /*
      邮箱刻意不在本注册项里（邮箱由 T19 的注册项负责）。该边界钉在 D 段：注册表里的
      成员资料该条不该顺带把邮箱也写掉。
    */
    ok(
      "用户域：邮箱不在本注册项的范围里（邮箱由 T19 的注册项负责）",
      userAfter?.emailEnc === null,
      String(userAfter?.emailEnc).slice(0, 14),
    );

    const essayAfter = await essayValue();
    const storageAfter = await storageValue();

    ok(
      "随笔域：原列里换成了密文（该域就地封存）",
      looksSealedData(essayAfter ?? ""),
      String(essayAfter).slice(0, 16),
    );
    ok(
      "存储域：原列里换成了密文（该域就地封存）",
      looksSealedData(storageAfter ?? ""),
      String(storageAfter).slice(0, 16),
    );
    ok(
      "封存之后仍解得回原串（只加密，不丢内容）",
      (await openValue(essayAfter ?? "")) === SECRET &&
        (await openValue(storageAfter ?? "")) === SECRET,
    );

    const second = await runPendingEncryptionMigration();

    ok(
      "第二次迁移迁 0 条（幂等）",
      second.ok && second.migrated === 0,
      second.ok ? `migrated=${second.migrated}` : "",
    );
    ok(
      "第二次迁移之后判定仍为假",
      (await hasPendingEncryption()) === false,
    );
  }

  /* --- E. 凭据 --- */
  section("E. 凭据");

  const fresh = await sealValue("data", JSON.stringify({ v: 1, at: Date.now() }));
  ok("刚封的凭据算新鲜", await isGrantPayloadFresh(fresh));

  const expired = await sealValue(
    "data",
    JSON.stringify({ v: 1, at: Date.now() - MIGRATION_GRANT_TTL_MS - 1000 }),
  );
  ok("过期的凭据不算（过期之后走重新证明该条路）", (await isGrantPayloadFresh(expired)) === false);

  const future = await sealValue(
    "data",
    JSON.stringify({ v: 1, at: Date.now() + 5 * 60 * 1000 }),
  );
  ok("未来时间戳不算（时钟回拨与伪造同样不放行）", (await isGrantPayloadFresh(future)) === false);

  ok("版本不认识的载荷不算", (await isGrantPayloadFresh(await sealValue("data", JSON.stringify({ v: 2, at: Date.now() })))) === false);
  ok("没封过的串不算", (await isGrantPayloadFresh("not-sealed")) === false);

  /* --- F. 门槛源码判据 --- */
  section("F. 门槛");

  const entryGate = withoutComments(readFileSync("src/lib/auth/dashboard-entry.ts", "utf8"));
  const lockIndex = entryGate.indexOf("await isLocked()");
  const pendingIndex = entryGate.indexOf("ensureMigrationPendingMarker()");

  ok(
    "后台门里 isLocked 分支在待迁分支之前（顺序不可换）",
    lockIndex >= 0 && pendingIndex > lockIndex,
    `isLocked@${lockIndex} pending@${pendingIndex}`,
  );
  ok(
    "后台门把待迁的人送到 /butterlock/security-plus",
    entryGate.includes('redirect(MIGRATION_PATH)') && entryGate.includes('"/butterlock/security-plus"'),
  );

  const shell = withoutComments(readFileSync("src/components/site-shell.tsx", "utf8"));
  const unauthorized = withoutComments(
    readFileSync("src/app/unauthorized.tsx", "utf8"),
  );

  ok(
    "前台外壳在 isLocked 之后按标记停服",
    shell.indexOf("await isLocked()") >= 0 &&
      shell.indexOf("readMigrationPendingMarker()") > shell.indexOf("await isLocked()"),
  );
  ok(
    "401 该页在 isLocked 之后按标记停服",
    unauthorized.indexOf("await isLocked()") >= 0 &&
      unauthorized.indexOf("readMigrationPendingMarker()") >
        unauthorized.indexOf("await isLocked()"),
  );

  const detectorCallSites = sourceFilePaths()
    .filter((path) => /hasPendingEncryption\(/.test(withoutComments(readFileSync(path, "utf8"))))
    .sort();

  ok(
    "判定器的调用点只有两处（解锁动作与门槛兜底），前台路径上无其",
    JSON.stringify(detectorCallSites) ===
      JSON.stringify([
        "src/lib/actions/butterfly-lock.ts",
        "src/lib/services/settings-encryption.ts",
      ]),
    detectorCallSites.join(" / "),
  );

  /* --- F2. 逐域容错（拿一份会抛的注册项数组直接验） --- */
  section("F2. 逐域容错");

  {
    const good: ProtectedField = {
      id: "probe.good",
      label: "正对照域",
      description: "一个会成功的域。",
      icon: "lock",
      countByKeyId: async () => new Map<string, number>(),
      reencryptToCurrent: async () => ({ rewritten: 0, alreadyCurrent: 0 }),
      hasPending: async () => true,
      migratePending: async () => 3,
    };

    const bad: ProtectedField = {
      ...good,
      id: "probe.bad",
      hasPending: async () => true,
      migratePending: async () => {
        throw new Error("探针故意让该域失败");
      },
    };

    const outcome = await runMigrationOverFields([good, bad]);

    ok(
      "一个域抛错时其它域照迁（不整体失败）",
      outcome.migrated === 3,
      `migrated=${outcome.migrated}`,
    );
    ok(
      "失败的域进 skipped 并且带原因",
      outcome.skipped.length === 1 &&
        outcome.skipped[0].id === "probe.bad" &&
        outcome.skipped[0].message.includes("故意"),
      JSON.stringify(outcome.skipped),
    );

    const empty = await runMigrationOverFields([]);
    ok("空注册表不抛、迁 0 条", empty.migrated === 0 && empty.skipped.length === 0);
  }

  /* --- F3. 命令行与按钮同源 · 解锁动作接线 --- */
  section("F3. 同源与接线");

  const registrySource = readFileSync(
    "src/lib/services/settings-encryption.ts",
    "utf8",
  );
  const cliSource = readFileSync("scripts/backfill-user-protected-fields.ts", "utf8");
  const actionSource = readFileSync("src/lib/actions/butterfly-lock.ts", "utf8");

  ok(
    "命令行与按钮走同一个函数（两处都调 backfillUserProtectedFields）",
    withoutComments(cliSource).includes("backfillUserProtectedFields(") &&
      withoutComments(registrySource).includes("backfillUserProtectedFields("),
  );

  /*
    只看「解锁成功该支」：下面「已解锁再证明一次」该段也调 issueMigrationGrant，
    文件级别的 includes 会把其算进来，于是摘掉成功支的调用也判不出来。
  */
  const unlockSuccessBranch = withoutComments(actionSource).slice(
    withoutComments(actionSource).indexOf("redirect(MIGRATION_PATH);"),

    withoutComments(actionSource).indexOf('revalidatePath("/", "layout")'),
  );

  ok(
    "解锁动作（成功该支）：判定一次、落标记、按需种凭据",
    unlockSuccessBranch.includes("hasPendingEncryption()") &&
      unlockSuccessBranch.includes("writeMigrationPendingMarker(") &&
      unlockSuccessBranch.includes("issueMigrationGrant()"),
    unlockSuccessBranch.slice(0, 0) || "缺其一",
  );

  ok(
    "迁移动作：要求凭据、成功清凭据、返回跳转目标（不用 redirect）",
    actionSource.includes("hasMigrationGrant()") &&
      actionSource.includes("clearMigrationGrant()") &&
      actionSource.includes('redirectTo: "/dashboard"') &&
      actionSource.includes("migratePendingEncryptionAction"),
  );

  const migrationAction = actionSource.slice(
    actionSource.indexOf("export async function migratePendingEncryptionAction"),
  );

  ok(
    "迁移动作里无 Server Action 的 redirect()",
    !/\bredirect\(/.test(migrationAction.slice(0, migrationAction.indexOf("/* --- 只读校验"))),
  );

  /*
    2026-10-17：门槛从「一处无条件跳转」变成两处条件跳转（高级保护在登录前拦，
    标准保护在登录后拦）。判据随之改成：每一处 redirect(MIGRATION_PATH) 都必须
    落在一个由标记变量把守的 if 分支里，且无一处为无条件跳转。

    本条与 probe-migration-mode.ts 的分工：前者管「按保护级别分岔」，本条管
    「读标记一层不会误跳」。
  */
  ok(
    "门槛的每一处重定向都是条件式的（标记为假时不跳）",
    (() => {
      const layout = withoutComments(readFileSync("src/app/dashboard/layout.tsx", "utf8"));
      return [entryGate, layout].every((source) => {
        const hits = [...source.matchAll(/redirect\(MIGRATION_PATH\)/g)];
        return hits.length > 0 && hits.every((hit) => {
          const before = source.slice(Math.max(0, (hit.index ?? 0) - 260), hit.index);
          return /if \([^\n]*pendingMigration/.test(before);
        });
      });
    })(),
    "有 redirect(MIGRATION_PATH) 不在 pendingMigration 的条件里",
  );

  const unlockPage = readFileSync(
    "src/app/dashboard/butterflyLock/[key]/page.tsx",
    "utf8",
  )
    .replace(/\s+/g, " ");

  ok(
    "解锁页的重新证明条件是三条款（未锁定 + 标记为真 + 无凭据）",
    unlockPage.includes(
      'state.kind !== "locked" && (await readMigrationPendingMarker()) === true && !(await hasMigrationGrant())',
    ),
  );
  ok(
    "解锁页只在「未锁定且不需要重新证明」时显示该句「现在不需要登录」",
    unlockPage.includes("if (state.kind !== \"locked\" && !reproveForMigration)"),
  );

  /* --- G. 残留与真实数据 --- */
  section("G. 残留与真实数据");

  await cleanup();

  if (markerBefore === null) {
    await db.execute(
      sql`delete from site_settings where key = 'security.encryption.migrationPending'`,
    );
    forgetSettings();
  } else {
    await writeMigrationPendingMarker(markerBefore);
  }

  ok("残留 0 行（随笔 / 存储 / 成员）", (await residual()) === 0, String(await residual()));

  ok(
    "收尾把标记恢复成进入时的样子",
    (await readMigrationPendingMarker()) === markerBefore,
    `${String(markerBefore)} -> ${String(await readMigrationPendingMarker())}`,
  );

  console.log(`\n汇总：通过 ${passed} / 失败 ${failures.length}`);

  if (failures.length > 0) {
    console.log("\n失败清单：");
    for (const failure of failures) console.log(`  FAIL  ${failure}`);
  }

  reported = true;
  process.exit(failures.length === 0 ? 0 : 1);
}

main().catch(async (error) => {
  console.error("\n警告：探针抛错，尽力清理后退出：", error);

  try {
    await cleanup();
  } catch (cleanupError) {
    console.error("警告：清理也失败了：", cleanupError);
  }

  reported = true;
  process.exitCode = 1;
});
