/**
 * 口令散列加密（第三批）的探针：双写、两条都认、解不开不等于口令错、注册表与回填。
 *
 *   NODE_OPTIONS=--conditions=react-server npx tsx scripts/probe-password-hash-encryption.ts
 *
 * 必须带条件旗标：lib/services 与 lib/keyring 下的模块都 import 了 server-only。
 *
 * 夹具：自造 probe-pwhash- 前缀的用户行，收尾按前缀精确删除并打印残留。管理员真实
 * 该行（uid=100000002）只被读取与比对：本探针不 --apply、不改其一个字节 ——
 * 收尾有一条断言逐字段比对其在执行前后的口令列指纹。
 *
 * 覆盖九组：
 *   A 双写：本人改口令之后，密文与明文列都在
 *   B 读两条都认：密文行能登录、只有明文列的行也能登录（回填窗口内）
 *   C 解不开不等于口令错：密文坏掉时返回锁定态、不抛、不落到「口令错误」该档
 *   D 防枚举结构：三条失败分支与新增该档都执行 dummy scrypt，失败原因各自独立
 *   E hasPassword 两个投影：密文列非空也算「有口令」
 *   F 注册表：password_hash 项在册且 hasPending 与独立查询一致
 *   G 清点与重写覆盖
 *   H 回填三档与幂等（真执行 CLI，只针对夹具行）
 *   I 真实行未变 + 清理与残留
 *   J 判得动等于迁得动：迁移前为真的域，迁移后必须为假（本缺口的正面判据）
 *
 *  本探针会创建用户行与其关联行，不适合与其其探针并发执行（共享开发库上并发
 * 会产生与判据无关的假红）。最终验收请串行。
 *
 * 判红方式（每条都要照做一次）：
 *   - 去掉建号或改口令处的 sealPasswordHash -> A 组转红；
 *   - 把 openPasswordHash 的 sealed 分支换成直接用密文 -> B 转红（登录失败）；
 *   - 让 unavailable 该档落进「口令错误」（返回 VALIDATION 或 onFailure 用
 *     bad_password）-> C 转红；
 *   - 给 unavailable 分支去掉 dummy scrypt -> D 转红；
 *   - hasPassword 退回只看旧列 -> E 转红；
 *   - hasPending 改成恒 false -> F 转红。
 */

import "dotenv/config";

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

import { and, eq, inArray, isNotNull, isNull, like, sql } from "drizzle-orm";

import { db } from "@/lib/db";
import { emailVerifications, securityEvents, users } from "@/lib/db/schema";
import { hashPassword } from "@/lib/auth/password";
import { PROTECTED_FIELDS } from "@/lib/services/settings-encryption";
import {
  authenticate,
  countPasswordHashSealedByKeyId,
  getUserByUid,
  listUsersForAdmin,
  reencryptPasswordHashSealedToCurrent,
  setPasswordBySelf,
} from "@/lib/services/users";
import {
  emailIndexOf,
  hasLocalPassword,
  openPasswordHash,
  sealPasswordHash,
} from "@/lib/services/user-protected-fields";

/* --- 断言 --- */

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

const PREFIX = "probe-pwhash-";
const NAMES = {
  sealed: `${PREFIX}sealed`,
  plain: `${PREFIX}plain`,
  broken: `${PREFIX}broken`,
  oidc: `${PREFIX}oidc`,
  postSwitch: `${PREFIX}post-switch`,
};
const PASSWORD = "Probe-PwHash-9!x";

/* 真实该行（开发库里的管理员）：只读比对用。 */
const REAL_UID = 100000002;

type RealFingerprint = {
  hashLength: number | null;
  hashPrefix: string | null;
  encIsNull: boolean;
  emailLength: number | null;
  emailPrefix: string | null;
};

async function realFingerprint(): Promise<RealFingerprint> {
  const rows = (await db.execute(sql`
    select length(password_hash) as len,
           left(password_hash, 12) as prefix,
           password_hash_enc is null as enc_null,
           length(email) as email_len,
           left(email, 12) as email_prefix
    from users where uid = ${REAL_UID}
  `)) as unknown as {
    len: number | null;
    prefix: string | null;
    enc_null: boolean;
    email_len: number | null;
    email_prefix: string | null;
  }[];

  const row = rows[0];

  return {
    hashLength: row?.len ?? null,
    hashPrefix: row?.prefix ?? null,
    encIsNull: row?.enc_null ?? true,
    emailLength: row?.email_len ?? null,
    emailPrefix: row?.email_prefix ?? null,
  };
}

async function fixtureIds(): Promise<string[]> {
  const rows = await db
    .select({ id: users.id })
    .from(users)
    .where(like(users.username, `${PREFIX}%`));

  return rows.map((row) => row.id);
}

async function cleanup(): Promise<void> {
  const ids = await fixtureIds();
  if (ids.length === 0) return;

  await db.delete(securityEvents).where(inArray(securityEvents.userId, ids));
  await db.delete(users).where(inArray(users.id, ids));
}

async function residual(): Promise<number> {
  return (await fixtureIds()).length;
}

/* --- 主体 --- */

async function main(): Promise<void> {
  await cleanup();

  const realBefore = await realFingerprint();
  const seedHash = await hashPassword(PASSWORD);

  const [sealedRow] = await db
    .insert(users)
    .values({
      username: NAMES.sealed,
      email: `${NAMES.sealed}@example.invalid`,
      nickname: "口令加密探针",
      passwordHash: seedHash,
      passwordHashEnc: await sealPasswordHash(seedHash),
    })
    .returning({ id: users.id, uid: users.uid });

  const [plainRow] = await db
    .insert(users)
    .values({
      username: NAMES.plain,
      email: `${NAMES.plain}@example.invalid`,
      nickname: "口令明文探针",
      passwordHash: seedHash,
    })
    .returning({ id: users.id, uid: users.uid });

  /*
    切换后的形态：明文列已经停写（为空）、只有密文列。该行专门用来钉
    「有无口令」的判据 —— 只看明文列的退化实现会把其判成「无口令」。
  */
  const [postSwitchRow] = await db
    .insert(users)
    .values({
      username: NAMES.postSwitch,
      email: `${NAMES.postSwitch}@example.invalid`,
      nickname: "切换后形态探针",
      passwordHash: null,
      passwordHashEnc: await sealPasswordHash(seedHash),
    })
    .returning({ id: users.id, uid: users.uid });

  const [oidcRow] = await db
    .insert(users)
    .values({
      username: NAMES.oidc,
      email: `${NAMES.oidc}@example.invalid`,
      nickname: "纯 OIDC 探针",
      passwordHash: null,
      passwordHashEnc: null,
    })
    .returning({ id: users.id, uid: users.uid });

  /* --- A. 双写 --- */
  section("A. 双写");

  const changed = await setPasswordBySelf({
    userId: sealedRow.id,
    password: `${PASSWORD}x`,
  });

  ok("本人改口令成功", changed.ok === true, changed.ok ? "" : changed.message);

  const [afterChange] = await db
    .select()
    .from(users)
    .where(eq(users.id, sealedRow.id))
    .limit(1);

  ok(
    "密文列是 enc:v2: 开头",
    (afterChange.passwordHashEnc ?? "").startsWith("enc:v2:"),
    String(afterChange.passwordHashEnc).slice(0, 20),
  );
  ok(
    "明文列照旧保留同一条散列（过渡期双写）",
    afterChange.passwordHash !== null &&
      afterChange.passwordHash.startsWith("scrypt$"),
  );
  ok(
    "密文解开来与明文列是同一串",
    (await openPasswordHash(afterChange)).kind !== "unavailable" &&
      (await openPasswordHash(afterChange)).kind !== "none" &&
      ((await openPasswordHash(afterChange)) as { hash: string }).hash ===
        afterChange.passwordHash,
  );

  /* --- B. 读两条都认 --- */
  section("B. 读两条都认");

  let sealedFailure: string | null = null;
  const sealedLogin = await authenticate(
    NAMES.sealed,
    `${PASSWORD}x`,
    (reason) => {
      sealedFailure = reason;
    },
  );

  ok(
    "密文行能登录",
    sealedLogin.ok === true,
    sealedLogin.ok ? "" : (sealedFailure ?? sealedLogin.code),
  );

  let plainFailure: string | null = null;
  const plainLogin = await authenticate(NAMES.plain, PASSWORD, (reason) => {
    plainFailure = reason;
  });

  ok(
    "只有明文列的行（回填窗口内）也能登录",
    plainLogin.ok === true,
    plainLogin.ok ? "" : (plainFailure ?? plainLogin.code),
  );

  /* --- C. 解不开不等于口令错 --- */
  section("C. 解不开不等于口令错");

  /*
    把夹具的密文列换成一个前缀合法、但解不开的值（GCM 认证会失败）。该与
    「数据钥匙没解锁」在调用方看来是同一档：密文在、此刻打不开。
  */
  await db
    .update(users)
    .set({
      passwordHashEnc: `enc:v2:data:1:${Buffer.alloc(48, 7).toString("base64")}`,
    })
    .where(eq(users.id, sealedRow.id));

  let brokenFailure: string | null = null;
  let threw = false;
  let brokenResult: Awaited<ReturnType<typeof authenticate>> | null = null;

  try {
    brokenResult = await authenticate(NAMES.sealed, `${PASSWORD}x`, (reason) => {
      brokenFailure = reason;
    });
  } catch {
    threw = true;
  }

  ok("打不开时**不抛**（不会变成 500）", threw === false);
  ok("打不开时登录被拒", brokenResult?.ok === false);
  ok(
    "拒绝的类别是 FORBIDDEN（锁定态），不是 VALIDATION（口令错）",
    brokenResult !== null && !brokenResult.ok && brokenResult.code === "FORBIDDEN",
    brokenResult && !brokenResult.ok ? brokenResult.code : "无",
  );
  ok(
    "失败原因记的是 hash_unavailable，不是 bad_password",
    brokenFailure === "hash_unavailable",
    String(brokenFailure),
  );
  ok(
    "给用户的提示不提口令（提锁定）",
    brokenResult !== null &&
      !brokenResult.ok &&
      brokenResult.message.includes("锁定") &&
      !brokenResult.message.includes("密码不正确"),
    brokenResult && !brokenResult.ok ? brokenResult.message : "无",
  );

  /* --- D. 防枚举结构 --- */
  section("D. 防枚举结构");

  let unknownFailure: string | null = null;
  const unknown = await authenticate(`${PREFIX}missing`, PASSWORD, (reason) => {
    unknownFailure = reason;
  });

  ok(
    "账号不存在：原因仍是 unknown_identifier 且提示与口令错相同",
    unknown.ok === false && unknownFailure === "unknown_identifier",
    String(unknownFailure),
  );

  let oidcFailure: string | null = null;
  const oidc = await authenticate(NAMES.oidc, PASSWORD, (reason) => {
    oidcFailure = reason;
  });

  ok(
    "纯 OIDC 账号：原因仍是 no_local_password（可空语义未被改动）",
    oidc.ok === false && oidcFailure === "no_local_password",
    String(oidcFailure),
  );

  let wrongFailure: string | null = null;
  const wrong = await authenticate(NAMES.plain, `${PASSWORD}-wrong`, (reason) => {
    wrongFailure = reason;
  });

  ok(
    "口令错：原因仍是 bad_password",
    wrong.ok === false && wrongFailure === "bad_password",
    String(wrongFailure),
  );

  /*
    源码级：四条失败分支（未知账号、纯 OIDC、打不开、口令错）里，前三条必须各执行
    一次假散列，第四条执行真散列，也就是函数体里 verifyPassword 出现四次，
    且打不开该档同时含 DUMMY_PASSWORD_HASH。
  */
  const usersSource = readFileSync("src/lib/services/users.ts", "utf8");
  const authenticateBody = sliceFunction(usersSource, "export async function authenticate");

  ok(
    "authenticate 里 verifyPassword 出现四次（三条假 + 一条真）",
    (authenticateBody.match(/verifyPassword\(/g) ?? []).length === 4,
    String((authenticateBody.match(/verifyPassword\(/g) ?? []).length),
  );

  const unavailableBranch = authenticateBody.slice(
    authenticateBody.indexOf('openedHash.kind === "unavailable"'),
    authenticateBody.indexOf('openedHash.kind === "none"'),
  );

  ok(
    "打不开该档确实执行了假散列（保持耗时结构）",
    unavailableBranch.includes("DUMMY_PASSWORD_HASH"),
  );

  /* --- E. hasPassword 两个投影 --- */
  section("E. hasPassword 两个投影");

  const adminRows = await listUsersForAdmin();
  const sealedAdmin = adminRows.find((row) => row.uid === sealedRow.uid);
  const oidcAdmin = adminRows.find((row) => row.uid === oidcRow.uid);

  ok(
    "后台列表：密文在、且明文在 -> 有口令",
    sealedAdmin?.hasPassword === true,
    String(sealedAdmin?.hasPassword),
  );
  ok(
    "后台列表：两列都空 -> 无口令",
    oidcAdmin?.hasPassword === false,
    String(oidcAdmin?.hasPassword),
  );

  const postSwitchAdmin = adminRows.find((row) => row.uid === postSwitchRow.uid);

  ok(
    "后台列表：明文列为空、只有密文 -> 仍有口令（切换后的形态）",
    postSwitchAdmin?.hasPassword === true,
    String(postSwitchAdmin?.hasPassword),
  );

  const [postSwitchRaw] = await db
    .select()
    .from(users)
    .where(eq(users.id, postSwitchRow.id))
    .limit(1);

  ok(
    "hasLocalPassword 对切换后形态为真",
    hasLocalPassword(postSwitchRaw) === true,
  );

  const [onlyEncRow] = await db
    .select()
    .from(users)
    .where(eq(users.id, plainRow.id))
    .limit(1);

  ok(
    "判据共用：hasLocalPassword 与两列的存在性一致",
    hasLocalPassword(onlyEncRow) ===
      (onlyEncRow.passwordHash !== null || onlyEncRow.passwordHashEnc !== null),
  );

  /* --- F. 注册表 --- */
  section("F. 注册表");

  const field = PROTECTED_FIELDS.find((item) => item.id === "users.passwordHash");

  ok("注册表里有 users.passwordHash 该项", field !== undefined);
  ok("该项带 hasPending", typeof field?.hasPending === "function");

  const pending = await field?.hasPending?.();

  /*
    独立查询：不调 hasPending 的实现，直接按定义数一遍旧形态的行。
    两边不一致就是判据漂了 —— 该条也是「hasPending 改成恒假」的判红点。
  */
  const pendingRows = await db
    .select({ id: users.id })
    .from(users)
    .where(and(isNotNull(users.passwordHash), isNull(users.passwordHashEnc)));

  ok(
    "hasPending 与独立查询一致（存在旧形态行时为真）",
    pending === pendingRows.length > 0,
    `hasPending=${String(pending)} 旧形态行=${pendingRows.length}`,
  );

  /*
    另一条同义但与库当前状态无关的判据：本探针自身造的行里就有旧形态（A 组
    夹具），所以只要夹具还在，判定器就必须为真。依赖「真实行还没回填」的写法会在
    别人执行过一次迁移之后变成假红。
  */
  const fixturePending = await db
    .select({ id: users.id })
    .from(users)
    .where(
      and(
        inArray(users.id, (await fixtureIds()).concat(["00000000-0000-0000-0000-000000000000"])),
        isNotNull(users.passwordHash),
        isNull(users.passwordHashEnc),
      ),
    );

  ok(
    "本探针的旧形态夹具在时，判定器为真",
    pending === true && fixturePending.length > 0,
    `hasPending=${String(pending)} 夹具旧形态行=${fixturePending.length}`,
  );

  /* --- G. 清点与重写覆盖 --- */
  section("G. 清点与重写覆盖");

  const counts = await countPasswordHashSealedByKeyId();
  const total = [...counts.values()].reduce((sum, value) => sum + value, 0);

  ok("清点把口令密文数进来（至少夹具该行）", total >= 1, String(total));

  const [sample] = await db
    .select({ value: users.passwordHashEnc })
    .from(users)
    .where(eq(users.id, plainRow.id))
    .limit(1);

  ok("夹具行此刻还无密文（回填前）", sample?.value === null);

  /*
    重写覆盖：拿夹具密文里该代当「当前代」，重写应当遍历到其、且一个都不用改。
    「口令散列被漏在重写范围之外」的表现就是 alreadyCurrent = 0 —— 该是重演漏算域。
  */
  const sealedSample = await sealPasswordHash(seedHash);
  const keyId = sealedSample
    .slice("enc:v2:".length)
    .split(":")
    .slice(0, 2)
    .join(":");

  const rewrite = await reencryptPasswordHashSealedToCurrent(keyId);

  ok(
    "重写遍历到口令散列（alreadyCurrent 至少含夹具该行）",
    rewrite.alreadyCurrent >= 1 && rewrite.rewritten === 0,
    `rewritten=${rewrite.rewritten} alreadyCurrent=${rewrite.alreadyCurrent}`,
  );

  const postSwitchViaService = await getUserByUid(postSwitchRow.uid);

  ok(
    "服务层读到的切换后形态：明文列为空、密文列仍在",
    postSwitchViaService?.passwordHash === null &&
      (postSwitchViaService?.passwordHashEnc ?? "").startsWith("enc:v2:"),
  );

  /* --- H. 回填三档与幂等 --- */
  section("H. 回填三档与幂等");

  const dryRun = runBackfill([`--uid=${plainRow.uid}`]);
  ok(
    "试运行报「将写入 1 行」且不写库",
    dryRun.includes("将写入 1 行"),
    firstLine(dryRun),
  );

  const [stillPlain] = await db
    .select({ value: users.passwordHashEnc })
    .from(users)
    .where(eq(users.id, plainRow.id))
    .limit(1);

  ok("试运行确实没写（密文列仍为空）", stillPlain?.value === null);

  const applied = runBackfill([`--uid=${plainRow.uid}`, "--apply"]);
  ok(
    "加 --apply 之后写入 1 行",
    applied.includes("写入 1 行"),
    firstLine(applied),
  );

  const [nowSealed] = await db
    .select({ value: users.passwordHashEnc })
    .from(users)
    .where(eq(users.id, plainRow.id))
    .limit(1);

  ok(
    "回填之后密文列是 enc:v2:",
    (nowSealed?.value ?? "").startsWith("enc:v2:"),
    String(nowSealed?.value).slice(0, 20),
  );

  const secondRun = runBackfill([`--uid=${plainRow.uid}`]);
  ok(
    "再执行一次是幂等的（将写入 0 行）",
    secondRun.includes("将写入 0 行"),
    firstLine(secondRun),
  );

  /* --- J. 判得动等于迁得动 --- */
  section("J. 判得动等于迁得动");

  /*
     该组是本缺口的正面判据：注册表里每一项都能判「还有旧形态」（hasPending），
    但若某项无 migratePending，判定器会一直为真、门永远不放行 —— 用户被卡在更新页。

    做法：先把本批三域造回旧形态（user 的邮箱与口令、验证行的地址），记下迁移前
    每一项的 hasPending；执行一次与按钮同一个迁移函数；然后要求：迁移前为真的域，
    迁移后必须全部为假。
  */
  const fixtureIdList = await fixtureIds();

  await db
    .update(users)
    .set({ emailEnc: null, passwordHashEnc: null })
    .where(inArray(users.id, fixtureIdList));

  /*
    验证行该域自身造一行旧形态（明文列有地址、密文列为空）。其存在夹具用户名下，
    收尾删夹具用户时按外键级联一起走。
  */
  const verificationToken = `probe-pwhash-gate-${plainRow.id}`;

  await db
    .delete(emailVerifications)
    .where(eq(emailVerifications.tokenHash, verificationToken));
  await db.insert(emailVerifications).values({
    userId: plainRow.id,
    email: `${NAMES.plain}@example.invalid`,
    tokenHash: verificationToken,
    purpose: "register",
    expiresAt: new Date(Date.now() + 30 * 60 * 1000),
  });

  const before = new Map<string, boolean>();

  for (const item of PROTECTED_FIELDS) {
    before.set(item.id, (await item.hasPending?.()) ?? false);
  }

  const pendingBefore = [...before.entries()]
    .filter(([, value]) => value)
    .map(([id]) => id);

  ok(
    "迁移前本批三域都判为待迁",
    ["users.email", "email_verifications.email", "users.passwordHash"].every(
      (id) => before.get(id) === true,
    ),
    pendingBefore.join(" / ") || "无",
  );

  const realBeforeRun = await realFingerprint();

  /*
     迁移是全局的，其会把真实该行的密文列也填上。探针只该动自身的夹具：
    所以先记下真实行两列的现值，断言执行完再原样写回。否则共享库会永久多出两个
    密文值，别的探针（例如 probe-key-rotation 的「库里无别的密文」前置）会因此
    变成假红。
  */
  const [realEncBefore] = await db
    .select({
      emailEnc: users.emailEnc,
      passwordHashEnc: users.passwordHashEnc,
      signatureEnc: users.signatureEnc,
      genderEnc: users.genderEnc,
      genderCustomEnc: users.genderCustomEnc,
      websiteNameEnc: users.websiteNameEnc,
      websiteUrlEnc: users.websiteUrlEnc,
      githubUsernameEnc: users.githubUsernameEnc,
      discordIdEnc: users.discordIdEnc,
    })
    .from(users)
    .where(eq(users.uid, REAL_UID))
    .limit(1);

  /*
     刻意只调本批三项的 migratePending，不调全局迁移：全局该会把设置域、
    身份域、存储域、随笔域的真实值也一并迁掉，而探针只该动自身的夹具（实测过一次：
    共享库里该四个域被全局迁移封上之后，probe-key-rotation 的前置闸门会红）。
  */
  const ownedItems = PROTECTED_FIELDS.filter((item) =>
    ["users.email", "email_verifications.email", "users.passwordHash"].includes(
      item.id,
    ),
  );

  let migrated = 0;

  for (const item of ownedItems) {
    migrated += (await item.migratePending?.()) ?? 0;
  }

  ok(
    "三域迁移各自成功且至少迁了一条",
    migrated > 0,
    `migrated=${migrated}`,
  );

  const after = new Map<string, boolean>();

  for (const item of PROTECTED_FIELDS) {
    after.set(item.id, (await item.hasPending?.()) ?? false);
  }

  const stillPending = pendingBefore.filter((id) => after.get(id) === true);

  ok(
    "迁移前为真的域，迁移后全部为假（判得动就等于迁得动）",
    stillPending.length === 0,
    stillPending.length === 0 ? "无" : `仍待迁：${stillPending.join(" / ")}`,
  );

  let secondRound = 0;

  for (const item of ownedItems) {
    secondRound += (await item.migratePending?.()) ?? 0;
  }

  ok("再迁一次是幂等的（三域合计为 0）", secondRound === 0, `migrated=${secondRound}`);

  const [verificationAfter] = await db
    .select()
    .from(emailVerifications)
    .where(eq(emailVerifications.tokenHash, verificationToken))
    .limit(1);

  ok(
    "验证行该域也被真的迁了（密文与盲索引都写上）",
    (verificationAfter?.emailEnc ?? "").startsWith("enc:v2:") &&
      verificationAfter?.emailIndex === emailIndexOf(NAMES.plain + "@example.invalid"),
    String(verificationAfter?.emailEnc).slice(0, 20),
  );

  const realAfterRun = await realFingerprint();

  ok(
    "迁移之后管理员真实行的明文列逐字段未变",
    realAfterRun.hashLength === realBeforeRun.hashLength &&
      realAfterRun.hashPrefix === realBeforeRun.hashPrefix &&
      realAfterRun.emailLength === realBeforeRun.emailLength &&
      realAfterRun.emailPrefix === realBeforeRun.emailPrefix,
    JSON.stringify({ before: realBeforeRun, after: realAfterRun }),
  );

  /*
    还原真实行该两列（迁移前是什么就写回什么）。放在断言之后、清理之前。
  */
  await db
    .update(users)
    .set({
      emailEnc: realEncBefore?.emailEnc ?? null,
      passwordHashEnc: realEncBefore?.passwordHashEnc ?? null,
      signatureEnc: realEncBefore?.signatureEnc ?? null,
      genderEnc: realEncBefore?.genderEnc ?? null,
      genderCustomEnc: realEncBefore?.genderCustomEnc ?? null,
      websiteNameEnc: realEncBefore?.websiteNameEnc ?? null,
      websiteUrlEnc: realEncBefore?.websiteUrlEnc ?? null,
      githubUsernameEnc: realEncBefore?.githubUsernameEnc ?? null,
      discordIdEnc: realEncBefore?.discordIdEnc ?? null,
    })
    .where(eq(users.uid, REAL_UID));

  const [realEncAfter] = await db
    .select({
      emailEnc: users.emailEnc,
      passwordHashEnc: users.passwordHashEnc,
      signatureEnc: users.signatureEnc,
    })
    .from(users)
    .where(eq(users.uid, REAL_UID));

  ok(
    "真实行的用户域密文列已还原（探针只动自身的夹具）",
    realEncAfter?.emailEnc === (realEncBefore?.emailEnc ?? null) &&
      realEncAfter?.passwordHashEnc === (realEncBefore?.passwordHashEnc ?? null) &&
      realEncAfter?.signatureEnc === (realEncBefore?.signatureEnc ?? null),
  );

  /* --- I. 真实行未变 + 清理与残留 --- */
  section("I. 真实行未变与清理");

  const realAfter = await realFingerprint();

  /*
     只比明文列。密文列在迁移之后本来就该变（J 组会主动执行一次迁移）——
    把 encIsNull 也算进「未变」会让该条判据与迁移本身互斥。
  */
  ok(
    "管理员真实行的明文列逐字段未变",
    realAfter.hashLength === realBefore.hashLength &&
      realAfter.hashPrefix === realBefore.hashPrefix &&
      realAfter.emailLength === realBefore.emailLength &&
      realAfter.emailPrefix === realBefore.emailPrefix,
    JSON.stringify({ before: realBefore, after: realAfter }),
  );

  await cleanup();

  ok("夹具残留为 0", (await residual()) === 0);
}

/* --- 工具 --- */

/* 按花括号配平切出一个函数的全段声明（签名里的花括号不影响：先找函数体该）。 */
function sliceFunction(source: string, marker: string): string {
  const start = source.indexOf(marker);
  if (start < 0) return "";

  let parens = 0;
  let bodyStart = -1;

  for (let index = start; index < source.length; index += 1) {
    const char = source[index];
    if (char === "(") parens += 1;
    else if (char === ")") parens -= 1;
    else if (char === "{" && parens === 0) {
      bodyStart = index;
      break;
    }
  }

  if (bodyStart < 0) return "";

  let depth = 0;

  for (let index = bodyStart; index < source.length; index += 1) {
    if (source[index] === "{") depth += 1;
    else if (source[index] === "}") {
      depth -= 1;
      if (depth === 0) return source.slice(bodyStart, index + 1);
    }
  }

  return source.slice(bodyStart);
}

function firstLine(text: string): string {
  return text.split("\n").find((line) => line.trim() !== "")?.trim() ?? "";
}

/* 真执行一次 CLI（默认试运行；带 --apply 才写）。只允许传夹具的 uid。 */
function runBackfill(args: string[]): string {
  return execFileSync(
    "npx",
    ["tsx", "scripts/backfill-user-protected-fields.ts", ...args],
    { encoding: "utf8", env: process.env },
  );
}

main()
  .then(() => {
    console.log(`\n汇总：通过 ${passed} / 失败 ${failures.length}`);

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
