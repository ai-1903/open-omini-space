/**
 * 用户公开档案七列加密的探针：双写、读回路、回退、清点与重写范围。
 *
 *   NODE_OPTIONS=--conditions=react-server npx tsx scripts/probe-user-field-encryption.ts
 *
 * 必须带条件旗标：lib/services 与 lib/keyring 下的模块都 import 了 server-only。
 *
 * 夹具：自造 `probe-userenc-` 前缀的用户行（二至三行），执行完按用户名精确删除，
 * 并打印残留。管理员真实的该行一行都不碰 —— 其只在「范围读数」里被数到。
 *
 * 覆盖：
 *   - 写入端双份：七个 `*_enc` 都是 `enc:v2:` 密文，同时旧列仍是明文（CHECK 与
 *     成对约束要靠旧列活着）；
 *   - 读回路：`getUserByUid()` 返回明文，且与写入值逐字段相等；
 *   - 回退：只有旧列有值的行照常读出明文（回填尚未覆盖的此类行）；
 *   - 清点与重写范围：七列都被 count 与 reencrypt 走到（漏一列就是重演漏算域）；
 *   - 回填脚本的安全性质：入参只给一列时，返回的对象也只有该列（不会把同行的
 *     其其密文抹成 null）；
 *   - 结构：七列上无建任何索引（给四值域建盲索引等于把候选集写在纸上）。
 *
 * 做不到的一条（如实仍有）：真跨代重写（把旧代钥匙的密文改写成当前代）
 * 在本机造不出 —— 该需要轮换站点的 `data` 钥匙，属于硬约束里禁止的动作。此处
 * 证明的是「七列都在重写范围内」（alreadyCurrent 覆盖七列），不是跨代改写本身。
 *
 * 判红方式（每条都要照做一次）：
 *   - 从 USER_PROTECTED_FIELDS 里删掉一项 -> 双写与清点/重写范围判据转红；
 *   - 把写入端的 sealedDetails 去掉 -> 「七个密文列都写了」转红；
 *   - 把 sealUserProtectedFields 的 `in` 判断去掉 -> 只给一列的判据转红；
 *   - 把 getUserByUid 的 openUserRow 去掉 -> 读回路转红；
 *   - 给某一列加一条索引 -> 「七列都无索引」转红。
 */

import "dotenv/config";

import { readFileSync } from "node:fs";

import { eq, inArray, like, sql } from "drizzle-orm";

import { db } from "@/lib/db";
import { securityEvents, users } from "@/lib/db/schema";
import { looksSealedData } from "@/lib/keyring/seal";
import {
  countUserSealedByKeyId,
  getUserByUid,
  reencryptUserSealedToCurrent,
  updateOwnProfile,
} from "@/lib/services/users";
import {
  sealUserProtectedFields,
  USER_PROTECTED_FIELDS,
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

const PREFIX = "probe-userenc-";
const USERNAMES = [`${PREFIX}full`, `${PREFIX}legacy`];

/** 与 updateOwnProfile 的入参同形。 */
const PROFILE = {
  nickname: "加密探针",
  details: {
    signature: "探针签名",
    gender: "self_described",
    genderCustom: "探针自述",
    websiteName: "探针站",
    websiteUrl: "https://probe-userenc.example.invalid/",
    githubUsername: "probe-userenc",
    discordId: "123456789012345678",
  },
};

async function fixtureIds(): Promise<string[]> {
  const rows = await db
    .select({ id: users.id })
    .from(users)
    .where(inArray(users.username, USERNAMES));

  return rows.map((row) => row.id);
}

/** 顺序不能换：事件行的外键是 SET NULL，删用户之前要按 user_id 清掉。 */
async function cleanup(): Promise<void> {
  const ids = await fixtureIds();
  if (ids.length === 0) return;

  await db.delete(securityEvents).where(inArray(securityEvents.userId, ids));
  await db.delete(users).where(inArray(users.id, ids));
}

async function residual(): Promise<number> {
  const rows = await db
    .select({ id: users.id })
    .from(users)
    .where(like(users.username, `${PREFIX}%`));

  return rows.length;
}

/* --- 主体 --- */

async function main(): Promise<void> {
  await cleanup();

  /* --- A. 双写 --- */
  section("A. 双写（密文 + 旧列明文）");

  const [full] = await db
    .insert(users)
    .values({
      username: USERNAMES[0],
      email: `${PREFIX}full@example.invalid`,
      nickname: "加密探针",
    })
    .returning({ id: users.id, uid: users.uid });

  const updated = await updateOwnProfile({
    userId: full.id,
    nickname: PROFILE.nickname,
    details: PROFILE.details,
  });

  ok("档案更新成功", updated.ok === true, updated.ok ? "" : updated.message);

  const [row] = await db.select().from(users).where(eq(users.id, full.id)).limit(1);

  const encMissing = USER_PROTECTED_FIELDS.filter(
    (field) => !looksSealedData((row[field.key] as string | null) ?? ""),
  ).map((field) => field.id as string);

  ok(
    "七个密文列都写成了 enc:v2:",
    encMissing.length === 0,
    `缺少 ${encMissing.join("/") || "无"}`,
  );

  const plainKept = USER_PROTECTED_FIELDS.filter(
    (field) => (row[field.plainKey] as string | null) !== null,
  ).length;

  ok("旧列明文照旧保留（CHECK 与成对约束靠其活着）", plainKept === 7, `实际 ${plainKept} 列`);

  /* --- B. 读回路 --- */
  section("B. 读回路");

  const readBack = await getUserByUid(full.uid);

  ok("读得回明文签名", readBack?.signature === PROFILE.details.signature, String(readBack?.signature));
  ok("读得回性别档位", readBack?.gender === PROFILE.details.gender, String(readBack?.gender));
  ok("读得回自述", readBack?.genderCustom === PROFILE.details.genderCustom, String(readBack?.genderCustom));
  ok("读得回网站名", readBack?.websiteName === PROFILE.details.websiteName);
  ok("读得回网站地址", readBack?.websiteUrl === PROFILE.details.websiteUrl);
  ok("读得回 GitHub 用户名", readBack?.githubUsername === PROFILE.details.githubUsername);
  ok("读得回 Discord ID", readBack?.discordId === PROFILE.details.discordId);

  /*
    读路径必须优先密文。该点在过渡期不会自身暴露：旧列还是明文，两种读法
    返回同一个值 —— 于是「去掉 openUserRow」此类回归在探针里看不出来。
    所以把夹具行的旧列改成一个哨兵值、密文不动：读出哨兵说明读的是旧列，读出原值
    才说明密文优先。
  */
  await db
    .update(users)
    .set({ signature: "旧列哨兵值" })
    .where(eq(users.id, full.id));

  const preferred = await getUserByUid(full.uid);

  ok(
    "旧列被改成哨兵后，读到的仍是密文里的值",
    preferred?.signature === PROFILE.details.signature,
    String(preferred?.signature),
  );

  /* --- C. 回退（只有旧列有值的行） --- */
  section("C. 回退");

  const [legacy] = await db
    .insert(users)
    .values({
      username: USERNAMES[1],
      email: `${PREFIX}legacy@example.invalid`,
      nickname: "回退探针",
      signature: "只有旧列有值",
      gender: "female",
      websiteName: "旧站",
      websiteUrl: "https://legacy.example.invalid/",
    })
    .returning({ id: users.id, uid: users.uid });

  const legacyRead = await getUserByUid(legacy.uid);

  ok(
    "密文列为空时退回旧列读明文",
    legacyRead?.signature === "只有旧列有值" && legacyRead?.gender === "female",
    `${String(legacyRead?.signature)} / ${String(legacyRead?.gender)}`,
  );

  /* --- D. 清点与重写范围 --- */
  section("D. 清点与重写范围");

  const counts = await countUserSealedByKeyId();
  const counted = [...counts.values()].reduce((sum, value) => sum + value, 0);

  ok(
    "清点至少覆盖七列夹具值（同一 keyId 下不丢列）",
    counted >= 7,
    `实际 ${counted}`,
  );

  /*
    当前该代的 keyId 从库里的密文自身读 —— 不猜、也不去问密钥环的内部状态：
    夹具刚写下的密文里就带着其。
  */
  const sealedSample = row.signatureEnc ?? "";
  const readCurrent = sealedSample
    .slice("enc:v2:".length)
    .split(":")
    .slice(0, 2)
    .join(":");

  ok("能从夹具密文里读出当前代号", readCurrent.startsWith("data:"), readCurrent);

  const rewrite = await reencryptUserSealedToCurrent(readCurrent);

  ok(
    "重写遍历到全部七列（alreadyCurrent 计入七列）",
    rewrite.alreadyCurrent >= 7 && rewrite.rewritten === 0,
    `rewritten=${rewrite.rewritten} alreadyCurrent=${rewrite.alreadyCurrent}`,
  );

  /* --- E. 回填脚本的安全性质 --- */
  section("E. 回填的安全性质");

  const partial = await sealUserProtectedFields({ signature: "只有该列" });
  const partialKeys = Object.keys(partial);

  ok(
    "只给一列时只返回一列（不会把同行其其密文抹成 null）",
    partialKeys.length === 1 && partialKeys[0] === "signatureEnc",
    partialKeys.join("/") || "空",
  );

  const withNull = await sealUserProtectedFields({ signature: null });

  ok(
    "明文为 null 时给的是 null，不是空串的密文",
    withNull.signatureEnc === null,
    String(withNull.signatureEnc),
  );

  /* --- F. 结构：七列无索引 --- */
  section("F. 结构");

  const indexed = (await db.execute(sql`
    select indexdef from pg_indexes
    where tablename = 'users'
      and indexdef ~ '(signature_enc|gender_enc|gender_custom_enc|website_name_enc|website_url_enc|github_username_enc|discord_id_enc)'
  `)) as unknown as unknown[];

  ok("七个密文列上无建任何索引", indexed.length === 0, `实际 ${indexed.length} 条`);

  const usersSource = readFileSync("src/lib/services/users.ts", "utf8");
  const directorySource = readFileSync("src/lib/identity/directory.ts", "utf8");

  ok(
    "服务层的读出口都过 openUserRow（不少于三处）",
    usersSource.split("openUserRow(").length - 1 >= 3,
    `实际 ${usersSource.split("openUserRow(").length - 1} 处`,
  );
  ok(
    "身份中心按登录标识取人时也解开（OIDC 的性别与网站）",
    directorySource.includes("openUserRow("),
  );

  /* --- G. 清理与残留 --- */
  section("G. 清理与残留");

  await cleanup();

  ok("残留用户行数为 0", (await residual()) === 0);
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
