/**
 * OIDC claim 传出的探针：头像（picture）、新增的基础信息，以及 scope 门禁。
 *
 *   NODE_OPTIONS=--conditions=react-server npx tsx scripts/probe-oidc-claims.ts
 *
 * 必须带条件旗标：lib/identity 下的模块都 import 了 server-only。
 *
 * 本探针写开发库（一个夹具用户），执行完按固定用户名删除并打印残留；现有用户一行不碰。
 *
 *
 *  根因证据（2026-10-15）
 *
 * 修复前的实际返回，用带相对头像的夹具调 profileClaimsOf（无 issuer）：
 *   {"name":"…","preferred_username":"…","picture":"/uploads/avatars/<id>/<hex>.png"}
 * picture 是一个以 /uploads/ 开头的串 —— 第三方客户端按自身站点去解析，
 * 自然取不到图。而 users.avatar_url 在本地存储下存的正是该形状的相对路径
 * （services/avatars.ts 走 putObject 的返回值）。所以断点在「未补绝对地址」，
 * 不在「未传 picture」。
 *
 * 另外两条事实（同一轮实核）：开发库里唯一的既有账号 avatar_url 为 null —— 该种
 * 情形下 picture 一条都不发，同样表现为「调用不到头像」；以及 users 表无 locale /
 * zoneinfo 列，所以两个 claim 本轮不发（不做无数据源的猜测）。
 *
 * 覆盖：
 *   - 给了 issuer 之后 picture / website 变成绝对地址；无 issuer 时保留相对值；
 *   - updated_at 是 Unix 秒；email_verified 与 email_verified_at 一致；
 *   - claimsForScopes 按 scope 出字段：openid 只给 sub，profile 不给 email，
 *     email 不给昵称；三个 scope 同时给时两组齐全；
 *   - 服务层链路：夹具用户经 directory 取出后带得上新增字段；
 *   - 两个端点共用同一个组装函数（源码判据，防止再次分叉）；
 *   - scope 注册表的文案跟着新字段更新（同意页据此显示）。
 *
 * 判红方式（每条都要照做一次）：
 *   - 绝对地址：把 absoluteClaimUrl 改成直接返回入参；
 *   - 门禁：把 claimsForScopes 里的 scopes.includes("email") 去掉；
 *   - email_verified：令该值恒为 true；
 *   - 目录链路：从 toIdentityProfile 里删掉 emailVerifiedAt；
 *   - 端点共用：把 userinfo 路由换回各自拼 claims。
 */

import "dotenv/config";

import { readFileSync } from "node:fs";

import { eq } from "drizzle-orm";

import { db } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { findIdentityById } from "@/lib/identity/directory";
import {
  absoluteClaimUrl,
  claimsForScopes,
  emailClaimsOf,
  profileClaimsOf,
  type ClaimAssemblyOptions,
} from "@/lib/identity/profile-claims";
import { IDENTITY_SCOPES, knownScopeIds } from "@/lib/identity/scopes";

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

const PREFIX = "probe-oidc-";
const USERNAME = `${PREFIX}user`;
const ISSUER = "https://probe.example.invalid";
const RELATIVE_AVATAR = `/uploads/avatars/${PREFIX}/a.png`;
const RELATIVE_WEBSITE = "/about";

const WITH_ISSUER: ClaimAssemblyOptions = { issuer: ISSUER };
const NO_ISSUER: ClaimAssemblyOptions = { issuer: null };

const BASE_PROFILE = {
  ssoId: `${PREFIX}sso`,
  nickname: "探针用户",
  username: USERNAME,
  avatarUrl: RELATIVE_AVATAR as string | null,
  gender: "female",
  websiteUrl: RELATIVE_WEBSITE as string | null,
  updatedAt: new Date("2026-02-03T04:05:06Z"),
  email: `${PREFIX}user@example.invalid`,
  emailVerifiedAt: new Date("2026-01-01T00:00:00Z") as Date | null,
};

async function cleanup(): Promise<void> {
  await db.delete(users).where(eq(users.username, USERNAME));
}

async function residual(): Promise<number> {
  const rows = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.username, USERNAME));

  return rows.length;
}

/* --- 主体 --- */

async function main(): Promise<void> {
  await cleanup();

  /* --- A. 头像与网站补绝对地址 --- */
  section("A. 绝对地址");

  const broken = profileClaimsOf(BASE_PROFILE, NO_ISSUER);

  ok(
    "无 issuer 时 picture 仍是相对路径（修复前的行为）",
    broken.picture === RELATIVE_AVATAR,
    String(broken.picture),
  );

  const fixed = profileClaimsOf(BASE_PROFILE, WITH_ISSUER);

  ok(
    "给了 issuer 之后 picture 是绝对地址",
    fixed.picture === `${ISSUER}${RELATIVE_AVATAR}`,
    String(fixed.picture),
  );
  ok(
    "网站也一起补成绝对地址",
    fixed.website === `${ISSUER}${RELATIVE_WEBSITE}`,
    String(fixed.website),
  );
  ok(
    "已经是绝对地址的原样保留",
    absoluteClaimUrl("https://cdn.example.test/x.png", ISSUER) ===
      "https://cdn.example.test/x.png",
  );
  ok(
    "issuer 不成形时保留原值，不抛错",
    absoluteClaimUrl(RELATIVE_AVATAR, "not a url") === RELATIVE_AVATAR,
  );

  /* --- B. 新增的两个字段 --- */
  section("B. 新增字段");

  ok(
    "updated_at 是 Unix 秒",
    fixed.updated_at === Math.floor(BASE_PROFILE.updatedAt.getTime() / 1000),
    String(fixed.updated_at),
  );

  ok(
    "邮箱验证过时 email_verified 为 true",
    emailClaimsOf(BASE_PROFILE).email_verified === true,
  );
  ok(
    "邮箱未验证时为 false",
    emailClaimsOf({ ...BASE_PROFILE, emailVerifiedAt: null }).email_verified === false,
  );
  ok("email 原样传出", emailClaimsOf(BASE_PROFILE).email === BASE_PROFILE.email);

  /* --- C. scope 门禁 --- */
  section("C. scope 门禁");

  const openidOnly = claimsForScopes(BASE_PROFILE, ["openid"], WITH_ISSUER);

  ok("只申请 openid 时给出 sub", openidOnly.sub === BASE_PROFILE.ssoId);
  ok(
    "只申请 openid 时不带任何资料字段",
    !("name" in openidOnly) && !("picture" in openidOnly) && !("email" in openidOnly),
    JSON.stringify(openidOnly),
  );

  const withProfile = claimsForScopes(BASE_PROFILE, ["openid", "profile"], WITH_ISSUER);

  ok("申请 profile 时带上昵称", withProfile.name === BASE_PROFILE.nickname);
  ok("申请 profile 时带上绝对头像", withProfile.picture === `${ISSUER}${RELATIVE_AVATAR}`);
  ok(
    "申请 profile 时带上 updated_at",
    typeof withProfile.updated_at === "number",
    String(withProfile.updated_at),
  );
  ok("申请 profile 时**不带** email", !("email" in withProfile));

  const withEmail = claimsForScopes(BASE_PROFILE, ["openid", "email"], WITH_ISSUER);

  ok("申请 email 时带上 email", withEmail.email === BASE_PROFILE.email);
  ok("申请 email 时带上 email_verified", withEmail.email_verified === true);
  ok("申请 email 时**不带**昵称", !("name" in withEmail), JSON.stringify(withEmail));

  const both = claimsForScopes(
    BASE_PROFILE,
    ["openid", "profile", "email"],
    WITH_ISSUER,
  );

  ok(
    "同时申请两个 scope 时两组字段齐全",
    both.name === BASE_PROFILE.nickname && both.email === BASE_PROFILE.email,
  );
  ok("sub 在任何组合下都在", both.sub === BASE_PROFILE.ssoId);

  /* --- D. 服务层链路 --- */
  section("D. 服务层链路");

  const [fixture] = await db
    .insert(users)
    .values({
      username: USERNAME,
      email: `${PREFIX}user@example.invalid`,
      nickname: "OIDC 探针",
      avatarUrl: RELATIVE_AVATAR,
      emailVerifiedAt: new Date("2026-01-01T00:00:00Z"),
      /*
        网站与站名要成对出现，而且 users 表该条 CHECK 只收 http(s) 绝对地址
        （相对地址拼到外站链接上无意义）。相对网站地址的补全由 A 段覆盖。
      */
      websiteName: "探针站",
      websiteUrl: "https://example.test/about",
    })
    .returning({ id: users.id });

  const profile = await findIdentityById(fixture.id);

  ok("目录视图带上了 emailVerifiedAt", profile?.emailVerifiedAt instanceof Date);
  ok("目录视图带上了 updatedAt", profile?.updatedAt instanceof Date);

  const throughDirectory: Record<string, unknown> = profile
    ? claimsForScopes(profile, ["openid", "profile", "email"], WITH_ISSUER)
    : {};

  ok(
    "从库里取出的头像经组装后是绝对地址",
    typeof throughDirectory.picture === "string" &&
      throughDirectory.picture.startsWith(`${ISSUER}/uploads/avatars/`),
    String(throughDirectory.picture),
  );
  ok(
    "从库里取出的邮箱标记为已验证",
    throughDirectory.email_verified === true,
    String(throughDirectory.email_verified),
  );

  /* --- E. 两个端点共用一处实现 --- */
  section("E. 端点共用");

  const userinfoSource = readFileSync(
    "src/app/api/identity/oauth/userinfo/route.ts",
    "utf8",
  );
  const tokenSource = readFileSync(
    "src/app/api/identity/oauth/token/route.ts",
    "utf8",
  );

  ok(
    "userinfo 用 claimsForScopes 组装",
    userinfoSource.includes("claimsForScopes("),
  );
  ok("ID Token 用同一个函数组装", tokenSource.includes("claimsForScopes("));
  ok(
    "两个端点都不再各自判断 scope",
    !userinfoSource.includes('scopes.includes("profile")') &&
      !tokenSource.includes('scopes.includes("profile")'),
  );

  /* --- F. scope 文案 --- */
  section("F. scope 文案");

  const profileScope = IDENTITY_SCOPES.find((scope) => scope.id === "profile");
  const emailScope = IDENTITY_SCOPES.find((scope) => scope.id === "email");

  ok("profile 文案提到资料更新时间", (profileScope?.description ?? "").includes("更新"));
  ok("email 文案提到是否验证过", (emailScope?.description ?? "").includes("验证"));
  ok("社区版不公开会员 scope", !knownScopeIds().includes("membership"));

  /* --- G. 清理与残留 --- */
  section("G. 清理与残留");

  await cleanup();

  ok("残留行数为 0", (await residual()) === 0);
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
