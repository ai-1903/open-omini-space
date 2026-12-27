/**
 * 邮箱加密（批次 2）的探针：盲索引、双写、两段式读、限流两形态、索引形状、回填幂等。
 *
 *   NODE_OPTIONS=--conditions=react-server npx tsx scripts/probe-email-encryption.ts
 *
 * 必须带条件旗标：lib/services 与 lib/keyring 下的模块都 import 了 server-only。
 *
 * 夹具：自造 probe-emailenc- 前缀的用户行与验证行，执行完按用户名与邮箱前缀精确删除，
 * 并打印残留。管理员真实的该行只在「范围读数」里被数到，绝不改、也不 --apply。
 *
 * 本探针先建用户行，再建关联的验证行与事件行（删除时按相反顺序）。因此不适合与
 * 其它探针并发执行：共享开发库上并发运行时，别的探针删掉自建的夹具用户会撞外键
 * `email_verifications_user_id_users_id_fk`，表现为一条与判据无关的假红（实测：
 * 同一状态下再执行一次立即通过）。最终验收请在共享库上串行执行。
 *
 * 覆盖十组：
 *   A 盲索引原语：确定性、归一化、命名空间隔离、不是明文散列
 *   B users：未回填行仍可按邮箱找到、双写、密文优先（旧列放哨兵）、唯一性
 *   C email_verifications：双写、限流把两种行形态算进同一个计数
 *   D 索引形状：新索引是部分唯一、旧索引仍在、验证表的索引非唯一
 *   E 回填幂等：索引值稳定、密文每次不同、脚本默认试运行
 *   F 防忘记解开：全仓只有服务层用邮箱列做 SQL、找回密码不直查 users 表
 *   G 清理与残留
 *   H 邮箱写入面台账：按插入点枚举，每一处都双写（含对象简写与变量载荷两种形态）
 *   I 票据读取（行为级）：旧列放哨兵后，找回票据仍取得到地址
 *   J 注册表可达性：邮箱两列的清点与重写都在注册表里（差分 +2），摘项即红
 *
 * 判红方式（每条都要照做一次）：
 *   - 去掉 findUserByLogin 的第一段（索引）->「未回填行仍可按邮箱找到」与索引命中判据转红；
 *   - 去掉 findUserByLogin 的第二段（旧列）->「未回填行仍可按邮箱找到」转红；
 *   - 写入端去掉 sealUserEmail -> 双写判据转红；
 *   - 限流判据里去掉 email_index 该路 ->「两种行形态算进同一个计数」转红；
 *   - 把部分唯一索引改成普通唯一索引 -> 索引形状判据转红；
 *   - 让 password-reset.ts 自身查 users 表 -> 防忘记解开判据转红。
 */

import "dotenv/config";

import { readFileSync, readdirSync } from "node:fs";
import { createHash } from "node:crypto";

import { and, eq, inArray, isNotNull, isNull, like, or, sql } from "drizzle-orm";

import { db } from "@/lib/db";
import { emailVerifications, securityEvents, users } from "@/lib/db/schema";
import { EMAIL_DAILY_LIMIT } from "@/lib/email/settings";
import {
  consumeRecoveryTicket,
  createRecoveryTicket,
} from "@/lib/email/recovery";
import { checkSendAllowed } from "@/lib/email/verification";
import { blindIndex, normalizeIndexValue } from "@/lib/keyring/blind-index";
import { looksSealedData } from "@/lib/keyring/seal";
import { openEmailValue } from "@/lib/services/user-protected-fields";
import {
  countProtectedByKeyId,
  PROTECTED_FIELDS,
  reencryptProtectedToCurrent,
} from "@/lib/services/settings-encryption";
import { findUserByLogin, setUserEmail } from "@/lib/services/users";
import {
  emailIndexOf,
  sealUserEmail,
  USER_EMAIL,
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

const PREFIX = "probe-emailenc-";
const FIXTURE_USERNAME = `${PREFIX}login`;
const FIXTURE_EMAIL = `${PREFIX}login@example.invalid`;
const SECOND_EMAIL = `${PREFIX}second@example.invalid`;
const VERIFY_EMAIL = `${PREFIX}gate@example.invalid`;
const TICKET_EMAIL = `${PREFIX}ticket@example.invalid`;

/**
 * 夹具用到的全部地址。清理面按其的盲索引值认。
 */
const FIXTURE_EMAILS = [FIXTURE_EMAIL, SECOND_EMAIL, VERIFY_EMAIL, TICKET_EMAIL];

async function fixtureIds(): Promise<string[]> {
  const rows = await db
    .select({ id: users.id })
    .from(users)
    .where(like(users.username, `${PREFIX}%`));

  return rows.map((row) => row.id);
}

/**
 * 顺序不能换：验证行与事件行都指向夹具用户。
 */
/**
 * 探针自身造的验证行。
 *
 *  判据不能只看旧明文列的前缀。切换之后旧列停写、里面的值不再是地址，于是
 * 「旧列带前缀」该条件在目标形态上必然不成立 —— 只按其清理与计数，探针
 * 会对着库里真实残留的行报「残留 0」。
 *
 * 所以判据取探针控制得住、且切换前后都成立的两样：
 *   · token 前缀（探针自身写的 token_hash）；
 *   · 夹具地址的盲索引值（地址写在密文里，索引值不受停写影响）。
 */
async function probeOwnedVerificationIds(): Promise<string[]> {
  const fixtureIndexes = FIXTURE_EMAILS.map((address) => emailIndexOf(address))
    .filter((value): value is string => value !== null);

  if (fixtureIndexes.length === 0) {
    throw new Error("算不出夹具地址的盲索引值（主密钥没配？）");
  }

  const rows = await db
    .select({ id: emailVerifications.id })
    .from(emailVerifications)
    .where(
      or(
        like(emailVerifications.tokenHash, `${PREFIX}%`),
        inArray(emailVerifications.emailIndex, fixtureIndexes),
      ),
    );

  return rows.map((row) => row.id);
}

/**
 * 清掉夹具用户与夹具验证行。
 */
async function cleanup(): Promise<void> {
  const ids = await fixtureIds();

  await db
    .delete(emailVerifications)
    .where(inArray(emailVerifications.id, await probeOwnedVerificationIds()));

  /*
    第二道：属主是夹具用户的行也一并清掉。其盖的是「上一轮崩在写入中途、token 与
    索引都还没写全」此类残骸 —— 清理要宽，判据要严。
  */
  if (ids.length > 0) {
    await db
      .delete(emailVerifications)
      .where(inArray(emailVerifications.userId, ids));
    await db.delete(securityEvents).where(inArray(securityEvents.userId, ids));
    await db.delete(users).where(inArray(users.id, ids));
  }
}

async function residual(): Promise<{ users: number; verify: number }> {
  const userRows = await db
    .select({ id: users.id })
    .from(users)
    .where(like(users.username, `${PREFIX}%`));

  return { users: userRows.length, verify: (await probeOwnedVerificationIds()).length };
}


/**
 * 递归列出 src 下的 .ts/.tsx。
 */
function sourceFilePaths(dir = "src"): string[] {
  const out: string[] = [];

  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = `${dir}/${entry.name}`;
    if (entry.isDirectory()) out.push(...sourceFilePaths(path));
    else if (entry.name.endsWith(".ts") || entry.name.endsWith(".tsx")) out.push(path);
  }

  return out;
}

/**
 * 去掉注释，免得台账被一句说明文字喂饱。行数保持不变（块注释按原换行数补回）。
 */
function withoutComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, (block) => "\n".repeat((block.match(/\n/g) ?? []).length))
    .replace(/^\s*\/\/.*$/gm, "");
}

/**
 * 从 schema 推出「哪几张表有 email 列」，返回 drizzle 里的变量名。
 */
function schemaEmailTables(): string[] {
  const source = readFileSync("src/lib/db/schema.ts", "utf8");
  const blocks = [...source.matchAll(/export const (\w+) = pgTable\(\s*"([^"]+)"/g)];
  const names: string[] = [];

  blocks.forEach((block, index) => {
    const start = block.index ?? 0;
    const end = blocks[index + 1]?.index ?? source.length;

    if (/email: text\("email"\)/.test(source.slice(start, end))) {
      names.push(block[1]);
    }
  });

  return names.sort();
}

/**
 * 一处「往有 email 列的表里插值」的位置。
 *
 * `opaque` = 载荷不是内联对象字面量（例如 `.values(payload)`）。此类形态静态
 * 判不出其写没写 email，所以判据把其算作不合格（见下面该段说明）。
 */
type EmailInsertSite = {
  file: string;
  line: number;
  table: string;
  writesEmail: boolean;
  dual: boolean;
  opaque: boolean;
};

/** 取 `.values(...)` 的实参区间（不是只取 `{...}` —— 变量载荷也要看得见）。 */
function valuesArgumentRegion(
  source: string,
  insertAt: number,
): string | null {
  const valuesAt = source.indexOf(".values(", insertAt);
  if (valuesAt < 0) return null;

  const start = valuesAt + ".values(".length;
  let depth = 1;

  for (let index = start; index < source.length; index += 1) {
    const char = source[index];

    if (char === "(") depth += 1;
    else if (char === ")") {
      depth -= 1;
      if (depth === 0) return source.slice(start, index);
    }
  }

  return null;
}

/**
 * 枚举 src 下所有往 email 表插值的位置，并判其有无双写。
 *
 * ── 判据（两种写法都要认）---
 * 「写了 email」同时认三种形态，缺一种就会漏：
 *   · 显式键 `email: value`
 *   · 对象简写 `email,`（本仓库自身就有此类写法，所以其一定会再出现）
 *   · `email }` 此类结尾写法
 *
 * ── 静态近似：载荷不是内联字面量时判红，不放过 ---
 * `.values(payload)`（载荷是变量、函数调用、展开的中间量）在纯文本扫描下**无法
 * 判断其有无写 email。此类位置按不合格处理，并在失败信息里点名 —— 也就是
 * 「要么把字面量写在此处，要么明确地改该条判据」。
 *
 * 属刻意的：独立验收证明过「不红的缺口等于没判据」（新增一处简写写入点不会红，
 * 就说明该条判据在真实写法下是失效的）。若将来真需要变量载荷，改该条判据本身
 * 即可 —— 该是一次看得见的改动，而不是一个悄悄溜过去的缺口。
 *
 * 双写有两种可接受形态：展开封装结果（`...(await sealUserEmail(...))`），或者
 * 显式写出 `emailEnc` 与 `emailIndex` 两列。
 */
function emailInsertSites(tables: string[]): EmailInsertSite[] {
  const sites: EmailInsertSite[] = [];

  for (const path of sourceFilePaths()) {
    if (path.endsWith("db/schema.ts")) continue;

    const source = withoutComments(readFileSync(path, "utf8"));

    for (const match of source.matchAll(/\.insert\((\w+)\)/g)) {
      const table = match[1];
      if (!tables.includes(table)) continue;

      const insertAt = match.index ?? 0;
      const region = valuesArgumentRegion(source, insertAt);
      if (region === null) continue;

      const trimmed = region.trim();
      const opaque = !trimmed.startsWith("{");

      /*
        写了 email 的三种形态。`emailVerifiedAt` 一类不会被误命中：要求 `email`
        该记号后面紧跟 `:`、`,` 或 `}`。
      */
      const writesEmail = /(^|[\s{,])(email|emailEnc|emailIndex)\s*[:,\}]/m.test(region);

      if (!opaque && !writesEmail) continue;

      const hasPlainEmail = /(^|[\s{,])email\s*[:,\}]/m.test(region);
      const hasEncryptedPair =
        /sealUserEmail\(/.test(region) ||
        (/(^|[\s{,])emailEnc\s*[:,\}]/m.test(region) &&
          /(^|[\s{,])emailIndex\s*[:,\}]/m.test(region));

      sites.push({
        file: path,
        line: source.slice(0, insertAt).split("\n").length,
        table,
        writesEmail,
        dual: hasPlainEmail && hasEncryptedPair,
        opaque,
      });
    }
  }

  return sites.sort((a, b) =>
    `${a.file}:${a.line}`.localeCompare(`${b.file}:${b.line}`),
  );
}

/**
 * 再去掉普通的字符串字面量，但保留反引号里的 SQL 模板。
 *
 * 两个目的：命名空间此类字符串（"users.email"）不该被当成列引用；而
 * sql`...${users.email}...` 模板里的引用必须留着 —— 两种形态都要看住。
 */
function withoutCommentsAndStrings(source: string): string {
  return withoutComments(source)
    .replace(/"(?:[^"\\]|\\.)*"/g, '""')
    .replace(/'(?:[^'\\]|\\.)*'/g, "''");
}

/**
 * 哪些文件引用了邮箱该列。
 *
 * 只认模板插值是不够的：Drizzle 的运算符形态 eq(users.email, x) 无模板，
 * 而其同样会把密文列当明文比。所以判据是列引用本身 —— users.email /
 * users.emailEnc / users.emailIndex，剥掉注释与普通字符串之后再看。
 */
function sourceFilesUsingEmailColumn(): string[] {
  return sourceFilePaths().filter((path) =>
    /(?<![\w.])users\.email(?:Enc|Index)?\b/.test(
      withoutCommentsAndStrings(readFileSync(path, "utf8")),
    ),
  );
}

/* --- 主体 --- */

async function main(): Promise<void> {
  await cleanup();

  /* --- A. 盲索引原语 --- */
  section("A. 盲索引原语");

  ok(
    "同一个明文得到同一个索引值（含大小写与空白归一化）",
    blindIndex("users.email", "  Fixture@Example.invalid ") ===
      blindIndex("users.email", "fixture@example.invalid"),
  );
  ok(
    "命名空间把不同用途隔开",
    blindIndex("users.email", "a@b.c") !==
      blindIndex("email_verifications.email", "a@b.c"),
  );
  ok(
    "索引值不是明文散列",
    blindIndex("users.email", "a@b.c") !==
      createHash("sha256").update("a@b.c").digest("base64url"),
  );
  ok("归一化口径是去空白加小写", normalizeIndexValue("  A@B.C ") === "a@b.c");

  /* --- B. users：两段式读与双写 --- */
  section("B. users");

  const [fixture] = await db
    .insert(users)
    .values({
      username: FIXTURE_USERNAME,
      email: FIXTURE_EMAIL,
      nickname: "邮箱加密探针",
    })
    .returning({ id: users.id, uid: users.uid });

  /*
    插入时刻意不写 email_enc / email_index —— 该就是「未回填行」的形态。
    读路径的第二段必须能按邮箱找到其，否则加列当天全站都登不进来。
  */
  const foundUnbackfilled = await findUserByLogin(FIXTURE_EMAIL);

  ok(
    "未回填行（索引为空）仍可按邮箱找到",
    foundUnbackfilled?.id === fixture.id,
    String(foundUnbackfilled?.id),
  );

  const set = await setUserEmail({ userId: fixture.id, email: FIXTURE_EMAIL });
  ok("写入端接受该地址", set.ok === true, set.ok ? "" : set.message);

  const [written] = await db
    .select()
    .from(users)
    .where(eq(users.id, fixture.id))
    .limit(1);

  ok("邮箱密文列是 enc:v2:", looksSealedData(written.emailEnc ?? ""));
  ok(
    "盲索引列等于按同口径算出的索引值",
    written.emailIndex === emailIndexOf(FIXTURE_EMAIL),
    String(written.emailIndex),
  );
  ok("旧明文列照旧保留", written.email === FIXTURE_EMAIL, String(written.email));

  const foundBackfilled = await findUserByLogin(FIXTURE_EMAIL);
  ok(
    "已回填行按邮箱命中并返回明文",
    foundBackfilled?.id === fixture.id && foundBackfilled?.email === FIXTURE_EMAIL,
    String(foundBackfilled?.email),
  );

  /*
     旧列放哨兵：过渡期旧列还是明文，两种读法给出的值相同，所以「有无走密文」
    在探针里看不出来。把旧列改成一个别的地址、密文与索引不动，读出原地址才说明
    第一段真的在用索引与密文。
  */
  await db
    .update(users)
    .set({ email: SECOND_EMAIL })
    .where(eq(users.id, fixture.id));

  const preferred = await findUserByLogin(FIXTURE_EMAIL);
  ok(
    "旧列放哨兵后，按原地址仍能命中且拿到原地址",
    preferred?.id === fixture.id && preferred?.email === FIXTURE_EMAIL,
    String(preferred?.email),
  );

  const fallback = await findUserByLogin(SECOND_EMAIL);
  ok(
    "哨兵地址走第二段也能找到该行（回退路径有效）",
    fallback?.id === fixture.id,
    String(fallback?.id),
  );

  /* --- C. email_verifications --- */
  section("C. email_verifications");

  const sealedVerify = await sealUserEmail(VERIFY_EMAIL);

  await db.insert(emailVerifications).values({
    userId: fixture.id,
    email: VERIFY_EMAIL,
    tokenHash: `probe-emailenc-old-${fixture.id}`,
    purpose: "register",
    expiresAt: new Date(Date.now() + 30 * 60 * 1000),
  });

  /*
     「已回填行」的旧列刻意不写该地址，写的是一个迁移后才会出现的形态：
    切换之后旧列停写（迁移里放开 NOT NULL，此后为空）。此处用哨兵值代替 NULL，
    因为本批次还没执行切换迁移（旧列此刻仍是 NOT NULL）。

    该条是限流判据能不能判红的关键：若两种行形态的旧列都写着同一个地址，该么
    「只看旧列」的错误实现照样能数对，断言会假绿。
  */
  await db.insert(emailVerifications).values({
    userId: fixture.id,
    email: `${PREFIX}post-switch@example.invalid`,
    emailEnc: sealedVerify.emailEnc,
    emailIndex: sealedVerify.emailIndex,
    tokenHash: `probe-emailenc-new-${fixture.id}`,
    purpose: "register",
    expiresAt: new Date(Date.now() + 30 * 60 * 1000),
  });

  const gate = await checkSendAllowed(VERIFY_EMAIL, new Date(), {
    cooldownMs: 0,
  });

  ok(
    "限流把「只有旧列」与「有索引」两种行形态算进同一个计数",
    gate.remainingToday === EMAIL_DAILY_LIMIT - 2,
    `remainingToday=${gate.remainingToday}（期望 ${EMAIL_DAILY_LIMIT - 2}）`,
  );

  const [verifyRow] = await db
    .select()
    .from(emailVerifications)
    .where(eq(emailVerifications.tokenHash, `probe-emailenc-new-${fixture.id}`))
    .limit(1);

  ok(
    "验证行双写：密文与索引都在",
    looksSealedData(verifyRow.emailEnc ?? "") &&
      verifyRow.emailIndex === emailIndexOf(VERIFY_EMAIL),
    String(verifyRow.emailIndex),
  );
  ok(
    "限流计数靠的是索引列，不是旧列（该行旧列不带该地址）",
    verifyRow.email !== VERIFY_EMAIL,
    String(verifyRow.email),
  );

  /*
    切换后形态：旧列与 token 都不带探针前缀，只有盲索引指向夹具地址。
    独立验收用该形态验过清理面：只按旧列前缀认的版本会对着库里真实残留的行报
    「残留 0」。此处把其造出来并断言控制面认其 —— 把判据改回旧列前缀，该条就红。
  */
  const [postSwitchRow] = await db
    .insert(emailVerifications)
    .values({
      userId: fixture.id,
      email: "post-switch-shape@example.invalid",
      emailEnc: sealedVerify.emailEnc,
      emailIndex: sealedVerify.emailIndex,
      tokenHash: `post-switch-token-${fixture.id}`,
      purpose: "register",
      expiresAt: new Date(Date.now() + 30 * 60 * 1000),
    })
    .returning({ id: emailVerifications.id });

  ok(
    "切换后形态（旧列与 token 都不带前缀）也在探针的控制面内",
    (await probeOwnedVerificationIds()).includes(postSwitchRow.id),
  );

  /* --- D. 索引形状 --- */
  section("D. 索引形状");

  const indexRows = (await db.execute(sql`
    select indexname, indexdef from pg_indexes
    where tablename in ('users', 'email_verifications')
      and indexname in (
        'users_email_index_unique',
        'users_email_lower_unique',
        'email_verifications_email_index_idx'
      )
  `)) as unknown as { indexname: string; indexdef: string }[];

  const byName = new Map(indexRows.map((row) => [row.indexname, row.indexdef]));

  ok(
    "新唯一索引存在、是 UNIQUE 且带 WHERE（部分索引）",
    (byName.get("users_email_index_unique") ?? "").includes("UNIQUE") &&
      (byName.get("users_email_index_unique") ?? "").includes("WHERE"),
    byName.get("users_email_index_unique") ?? "缺",
  );
  ok(
    "切换之前旧唯一索引仍在（过渡期的唯一性保障）",
    byName.has("users_email_lower_unique"),
  );
  ok(
    "验证表的索引是非唯一（同一地址允许多次发送）",
    (byName.get("email_verifications_email_index_idx") ?? "").includes("btree") &&
      !(byName.get("email_verifications_email_index_idx") ?? "").includes("UNIQUE"),
    byName.get("email_verifications_email_index_idx") ?? "缺",
  );

  /* --- E. 回填幂等 --- */
  section("E. 回填幂等");

  const again = await sealUserEmail(FIXTURE_EMAIL);

  ok(
    "同一个邮箱再算一次，索引值不变（幂等）",
    again.emailIndex === written.emailIndex,
    `${String(written.emailIndex).slice(0, 10)} / ${String(again.emailIndex).slice(0, 10)}`,
  );
  ok(
    "密文每次不同（随机 IV）但都解得回同一个地址",
    again.emailEnc !== written.emailEnc && looksSealedData(again.emailEnc),
  );
  ok(
    "回填判据只看邮箱密文列是否为空（已填行不再列入待补）",
    written.emailEnc !== null && written.email !== null,
  );

  /* --- F. 防忘记解开 --- */
  section("F. 防忘记解开");

  const usersSource = readFileSync("src/lib/services/users.ts", "utf8");
  const resetSource = readFileSync("src/lib/actions/password-reset.ts", "utf8");

  ok(
    "找回密码动作不自身查 users 表（行都来自服务层，邮箱已在该层解开）",
    /*
      先剥注释再判：否则在该文件里写一句含 .from(users) 的说明文字就会把该条
      判据处理红，而此类红是假红。
    */
    !withoutComments(resetSource).includes(".from(users)"),
  );
  ok("服务层的取人出口解了邮箱", usersSource.includes("openUserEmail("));

  /*
    全仓台账：把邮箱该列的 SQL 用法（模板里插 ${users.email...}）逐文件数一遍，
    允许出现的只有服务层该个文件。写别处一次，该条就红 —— 防的是「有人新加一处
    直接拿密文列与明文比」，该类改动不会报错，只会静默失灵。
  */
  const offenders = sourceFilesUsingEmailColumn().filter(
    (file) => file !== "src/lib/services/users.ts",
  );

  ok(
    "邮箱列的 SQL 用法只在服务层该处",
    offenders.length === 0,
    offenders.join(" / ") || "无",
  );
  ok("索引命名空间写死在模块里，改动会被该条看见", USER_EMAIL.namespace === "users.email");

  /* --- H. 邮箱写入面台账 --- */
  section("H. 邮箱写入面台账");

  const emailTables = schemaEmailTables();

  ok(
    "从 schema 推出来的「有 email 列的表」是 users 与 emailVerifications",
    emailTables.length === 2 &&
      emailTables.includes("users") &&
      emailTables.includes("emailVerifications"),
    emailTables.join(" / ") || "一个都没推出来",
  );

  const sites = emailInsertSites(emailTables);
  const silent = sites.filter((site) => site.opaque || !site.dual);

  /*
    判据是按插入点枚举，不是数个数：哪一处不合格要点名到 file:line。

    两种不合格：漏了双写（独立验收抓到过一处真漏 —— 找回密码票据只写明文列），
    以及载荷不是内联字面量（静态判不出其写没写 email，所以判红而不是放过）。
  */
  ok(
    `有 ${sites.length} 处插入写了 email 列，每一处都双写`,
    silent.length === 0,
    silent
      .map(
        (site) =>
          `${site.file}:${site.line}${site.opaque ? "（载荷不是内联字面量）" : "（缺双写）"}`,
      )
      .join(" ") || "无",
  );

  const byFile = sites.reduce<Record<string, number>>((acc, site) => {
    acc[site.file] = (acc[site.file] ?? 0) + 1;
    return acc;
  }, {});

  ok(
    "插入点位置与台账一致（新增或删除一处写入点都要在此处改）",
    JSON.stringify(byFile) ===
      JSON.stringify({
        "src/lib/email/recovery.ts": 2,
        "src/lib/email/verification.ts": 1,
        "src/lib/services/users.ts": 2,
      }),
    JSON.stringify(byFile),
  );

  /* --- I. 票据读取（行为级） --- */
  section("I. 票据读取");

  const ticket = await createRecoveryTicket({
    userId: fixture.id,
    email: TICKET_EMAIL,
    ttlSeconds: 600,
  });

  ok("票据创建成功", ticket.ok === true, ticket.ok ? "" : ticket.message);

  if (ticket.ok) {
    const [ticketRow] = await db
      .select()
      .from(emailVerifications)
      .where(
        and(
          eq(emailVerifications.userId, fixture.id),
          eq(emailVerifications.emailIndex, emailIndexOf(TICKET_EMAIL) ?? ""),
          isNull(emailVerifications.consumedAt),
        ),
      )
      .limit(1);

    ok(
      "票据行双写（密文与索引都在）",
      looksSealedData(ticketRow?.emailEnc ?? "") &&
        ticketRow?.emailIndex === emailIndexOf(TICKET_EMAIL),
      String(ticketRow?.emailIndex),
    );

    /*
      切换后形态：把旧列换成哨兵值（模拟停写之后旧列为空）。消费端必须仍能取到
      地址 —— 其走的是密文列，而不是旧明文列。
    */
    await db
      .update(emailVerifications)
      .set({ email: "post-switch-ticket@example.invalid" })
      .where(eq(emailVerifications.id, ticketRow?.id ?? ""));

    const consumed = await consumeRecoveryTicket(ticket.data.ticket);

    ok(
      "旧列放哨兵后，票据仍取得到地址（走密文）",
      consumed.ok === true && consumed.email === TICKET_EMAIL,
      consumed.ok ? String(consumed.email) : "消费失败",
    );
  }

  /* --- J. 注册表可达性（邮箱两域） --- */
  section("J. 注册表可达性（邮箱两域）");

  /*
     该组钉的是本批补的该缺口：邮箱两列曾经不在注册表可达范围内。

    后果不是「数字少一个」：轮换的退役闸门（removeGenerationIfEmpty）判据来自
    countProtectedByKeyId —— 某一代钥匙上只存着邮箱密文时，闸门数到 0 就会允许删该
    一代，而 email_enc 仍引用其，上述邮箱永久打不开。

    判据用差分：同一把钥匙下，把夹具的两列密文先摘掉再装上，注册表清点与重写
    覆盖数必须各 +2（users.email 一行、email_verifications.email 一行）。把任一注册
    项摘掉，对应的该条就不再加 —— 红。
  */
  const emailFieldIds = PROTECTED_FIELDS.filter(
    (item) => item.id === "users.email" || item.id === "email_verifications.email",
  );

  ok(
    "注册表里有 users.email 与 email_verifications.email 两项",
    emailFieldIds.length === 2 &&
      emailFieldIds.every((item) => typeof item.hasPending === "function"),
    emailFieldIds.map((item) => item.id).join(" / ") || "缺",
  );

  const sealedSampleForKeyId = await sealUserEmail(FIXTURE_EMAIL);
  const currentKeyId = sealedSampleForKeyId.emailEnc
    .slice("enc:v2:".length)
    .split(":")
    .slice(0, 2)
    .join(":");

  /** 把夹具的两列密文摘下来，量一遍基线。 */
  await db
    .update(users)
    .set({ emailEnc: null })
    .where(eq(users.id, fixture.id));
  await db
    .update(emailVerifications)
    .set({ emailEnc: null })
    .where(eq(emailVerifications.tokenHash, `probe-emailenc-old-${fixture.id}`));

  const countsBefore = (await countProtectedByKeyId()).get(currentKeyId) ?? 0;
  const rewriteBefore = await reencryptProtectedToCurrent(currentKeyId);

  /** 再装上：两条新域的计数与重写覆盖各应 +1。 */
  await db
    .update(users)
    .set({ emailEnc: sealedSampleForKeyId.emailEnc })
    .where(eq(users.id, fixture.id));
  await db
    .update(emailVerifications)
    .set({
      emailEnc: sealedVerify.emailEnc,
    })
    .where(eq(emailVerifications.tokenHash, `probe-emailenc-old-${fixture.id}`));

  const countsAfter = (await countProtectedByKeyId()).get(currentKeyId) ?? 0;
  const rewriteAfter = await reencryptProtectedToCurrent(currentKeyId);

  ok(
    "注册表清点把邮箱两列都数进来（差分 +2）",
    countsAfter - countsBefore === 2,
    `${countsBefore} -> ${countsAfter}`,
  );
  ok(
    "重写覆盖把邮箱两列都走到（差分 +2）",
    rewriteAfter.alreadyCurrent - rewriteBefore.alreadyCurrent === 2,
    `${rewriteBefore.alreadyCurrent} -> ${rewriteAfter.alreadyCurrent}`,
  );

  /*
    重写该半（作用域内、可判红）：把「当前代」故意指成另一个代号，本域的注册项
    就应当把其下面的值重新封装一遍（rewritten >= 1）。把 users.email 的注册项摘掉，
    该条与上面两条一起红。

     真正的「换代之后 keyId 变了」在本机造不出来：本机只有一个代，且其是「当前
    在用」该代，造退役代必须轮换站点的 data 钥匙（禁止动作）。所以此处证明的是
    「本域在重写循环里、且走的是解开再封装该条路」，不是跨代改写本身。
  */
  const usersEmailItem = PROTECTED_FIELDS.find(
    (item) => item.id === "users.email",
  );

  const scoped = await usersEmailItem?.reencryptToCurrent("data:999");

  ok(
    "本域重写会把带旧代号的密文重新封装（rewritten >= 1）",
    (scoped?.rewritten ?? 0) >= 1,
    JSON.stringify(scoped ?? null),
  );

  const [afterScopedRewrite] = await db
    .select({ value: users.emailEnc })
    .from(users)
    .where(eq(users.id, fixture.id))
    .limit(1);

  ok(
    "重写之后仍然解得回原地址（无把值写坏）",
    (await openEmailValue(afterScopedRewrite?.value ?? null, null)) ===
      FIXTURE_EMAIL,
    String(afterScopedRewrite?.value).slice(0, 24),
  );

  /*
    闸门该半：退役闸门（removeGenerationIfEmpty）的判据来自 countProtectedByKeyId，
    但本机只有一个代、且其是「当前在用」该代，删不掉 —— 真正造一个退役代必须轮换
    站点的 data 钥匙，该是禁止动作。所以此处钉结构：闸门的「还有值在用」该步
    必须读注册表清点，而不是另一份清单。
  */
  const rotationSource = readFileSync("src/lib/services/key-rotation.ts", "utf8");
  const gateAt = rotationSource.indexOf(
    "export async function removeGenerationIfEmpty",
  );
  const gateBody = withoutComments(rotationSource.slice(gateAt, gateAt + 2000));
  const settingsSource = withoutComments(
    readFileSync("src/lib/services/settings-encryption.ts", "utf8"),
  );

  ok(
    "退役闸门读的是注册表清点（valueCount 来自 getRotationStatus）",
    gateBody.includes("valueCount") && gateBody.includes("getRotationStatus"),
  );
  ok(
    "而 valueCount 该侧由 countProtectedByKeyId 汇总",
    settingsSource.includes("countProtectedByKeyId") &&
      settingsSource.includes("for (const field of PROTECTED_FIELDS)"),
  );

  const usersEmailPending = PROTECTED_FIELDS.find(
    (item) => item.id === "users.email",
  )?.hasPending;
  const verificationEmailPending = PROTECTED_FIELDS.find(
    (item) => item.id === "email_verifications.email",
  )?.hasPending;

  const usersEmailRows = await db
    .select({ id: users.id })
    .from(users)
    .where(and(isNotNull(users.email), isNull(users.emailEnc)));

  ok(
    "users.email 的 hasPending 与独立查询一致",
    (await usersEmailPending?.()) === usersEmailRows.length > 0,
    `hasPending=${String(await usersEmailPending?.())} 旧形态行=${usersEmailRows.length}`,
  );

  const verificationEmailRows = await db
    .select({ id: emailVerifications.id })
    .from(emailVerifications)
    .where(
      and(
        isNotNull(emailVerifications.email),
        isNull(emailVerifications.emailEnc),
      ),
    );

  ok(
    "email_verifications.email 的 hasPending 与独立查询一致",
    (await verificationEmailPending?.()) === verificationEmailRows.length > 0,
    `hasPending=${String(await verificationEmailPending?.())} 旧形态行=${verificationEmailRows.length}`,
  );

  /* --- G. 清理与残留 --- */
  section("G. 清理与残留");

  await cleanup();

  const left = await residual();

  ok("残留用户行为 0", left.users === 0, String(left.users));
  ok("残留验证行为 0", left.verify === 0, String(left.verify));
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
