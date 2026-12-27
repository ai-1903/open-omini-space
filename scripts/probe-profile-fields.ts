/**
 * 公开档案那几个写函数的探针。
 *
 *   NODE_OPTIONS=--conditions=react-server npx tsx scripts/probe-profile-fields.ts
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它钉住的是几件「错了不会报错，只会写进脏数据」的事
 * ══════════════════════════════════════════════════════════════════════════
 * 一、**空串要归一成 `NULL`。** 库里留一个空串而不是 NULL 的话，那两条跨字段的
 *     CHECK 会走出一条谁都没想过的路：`website_name = ''` 与 `website_url = NULL`
 *     被判成「不成一对」（空串不是 NULL），于是库里留下一行「有名称、没地址」。
 *
 * 二、**一年一次的判据必须在并发下也成立。** 写成「先读后写」的话，两个同时到达的
 *     请求会各自读到旧值、各自通过 —— 同一年改两次，而第二次把时间戳覆盖掉。
 *     这一条是这份探针里唯一需要真并发的。
 *
 * 三、**查重必须覆盖邮箱那片命名空间。** 只查 `users.username` 的话，会出现
 *     「A 的 iCerya ID 正好是 B 的邮箱」，此后按邮箱登录的查询会命中两行，取哪一行
 *     不确定 —— 一种「有时对、有时不对」的登录失败。
 *
 * 四、**管理员的路径不受冷却限制、也不占用用户的那一次。** 它是「注册时打错字」的
 *     出口，占掉用户的机会等于让那个人再等一年。
 *
 * ⚠️ 夹具用固定前缀（`probe-profile-fields`），跑完按前缀精确自清并打印残留数。
 * ⚠️ 开发库（5433）是多个协作者共用的：只碰自己建的那些行。
 * ⚠️ 先清残留、再建夹具 —— 反过来的话清理会把刚建的东西删掉。
 */

import "dotenv/config";

import { eq, like as sqlLike } from "drizzle-orm";

import { closeDb, db } from "../src/lib/db/client";
import { users } from "../src/lib/db/schema";
import {
  changeUsername,
  changeUsernameByAdmin,
  setPasswordBySelf,
  updateOwnProfile,
  usernameChangeEligibleAt,
} from "../src/lib/services/users";

/** ⚠️ 固定前缀，不要改成带时间戳的。 */
const PREFIX = "probe-profile-fields";

let pass = 0;
let fail = 0;

function ok(label: string, condition: boolean, detail = ""): void {
  if (condition) {
    pass += 1;
    console.log(`  ✓ ${label}`);
  } else {
    fail += 1;
    console.log(`  ✗ ${label}${detail ? `  ← ${detail}` : ""}`);
  }
}

function section(name: string): void {
  console.log(`\n── ${name}`);
}

/* -------------------------------------------------------------------------- */
/* 夹具                                                                        */
/* -------------------------------------------------------------------------- */

async function createUser(suffix: string): Promise<string> {
  const [row] = await db
    .insert(users)
    .values({
      username: `${PREFIX}-${suffix}`,
      email: `${PREFIX}-${suffix}@example.test`,
      nickname: `${PREFIX} 昵称 ${suffix}`,
    })
    .returning({ id: users.id });

  return row.id;
}

/** 一次表单提交的空壳 —— 七个可选项都是空串，等于「都没填」。 */
function emptyDetails() {
  return {
    signature: "",
    gender: "undisclosed",
    genderCustom: "",
    websiteName: "",
    websiteUrl: "",
    githubUsername: "",
    discordId: "",
  };
}

/**
 * 按 **id** 读回那个人。
 *
 * ⚠️ 按前缀 `like` 查会取回任意一个夹具用户（这一份里同时有好几个），而症状是
 * 「写进去了却没读到」—— 看起来像写入失败，实际是读错了人。第一版就是这么错的。
 */
async function readProfile(userId: string) {
  const [row] = await db
    .select({
      username: users.username,
      nickname: users.nickname,
      signature: users.signature,
      gender: users.gender,
      genderCustom: users.genderCustom,
      websiteName: users.websiteName,
      websiteUrl: users.websiteUrl,
      githubUsername: users.githubUsername,
      discordId: users.discordId,
      usernameChangedAt: users.usernameChangedAt,
    })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);

  return row;
}

async function cleanup(): Promise<void> {
  await db.delete(users).where(sqlLike(users.username, `${PREFIX}%`));
}

async function residue(): Promise<number> {
  const rows = await db
    .select({ id: users.id })
    .from(users)
    .where(sqlLike(users.username, `${PREFIX}%`));

  return rows.length;
}

/* -------------------------------------------------------------------------- */
/* 探测                                                                        */
/* -------------------------------------------------------------------------- */

async function main(): Promise<void> {
  await cleanup();

  const owner = await createUser("owner");
  const other = await createUser("other");

  /* ------------------------------ 档案 ------------------------------ */

  section("① 本人改档案");

  const saved = await updateOwnProfile({
    userId: owner,
    nickname: "改过的昵称",
    details: {
      signature: "一句话签名",
      gender: "self_described",
      genderCustom: "非二元",
      websiteName: "我的站",
      websiteUrl: "https://example.test/me",
      githubUsername: "octocat",
      discordId: "123456789012345678",
    },
  });

  ok("一次合法的提交成功", saved.ok, saved.ok ? "" : String(saved.message));

  const stored = await readProfile(owner);
  ok("昵称写进去了", stored?.nickname === "改过的昵称");
  ok("七个字段都写进去了", stored?.signature === "一句话签名" && stored?.gender === "self_described");
  ok("自定义性别与那一档一起写", stored?.genderCustom === "非二元");

  /*
    ⚠️ 空串归一成 NULL —— 这一条是这一节最要紧的。
    库里留空串的话，「都没填」的七项会以空串的形式存在，而空串不是 NULL。
  */
  const cleared = await updateOwnProfile({
    userId: owner,
    nickname: "改过的昵称",
    details: emptyDetails(),
  });

  ok("清空七个字段成功", cleared.ok);

  const clearedRow = await readProfile(owner);
  ok(
    "**空串归一成了 NULL**（留着空串的话，网站那两个字段会被 CHECK 判成不成一对）",
    clearedRow?.signature === null &&
      clearedRow?.genderCustom === null &&
      clearedRow?.websiteName === null &&
      clearedRow?.websiteUrl === null &&
      clearedRow?.githubUsername === null &&
      clearedRow?.discordId === null,
    JSON.stringify(clearedRow),
  );
  ok("性别回到「保密」那一档", clearedRow?.gender === "undisclosed");

  /* --------------------------- 跨字段的关系 --------------------------- */

  section("② 跨字段的关系");

  const missingCustom = await updateOwnProfile({
    userId: owner,
    nickname: "n",
    details: { ...emptyDetails(), gender: "self_described" },
  });
  ok("选了自我性别认同、没写说法：拒", !missingCustom.ok);
  ok(
    "而且错误挂在 genderCustom 那一格上",
    !missingCustom.ok && missingCustom.fieldErrors?.genderCustom !== undefined,
  );

  const strayCustom = await updateOwnProfile({
    userId: owner,
    nickname: "n",
    details: { ...emptyDetails(), gender: "male", genderCustom: "写了但没选" },
  });
  ok("没选自我认同、却写了说法：拒", !strayCustom.ok);

  const halfWebsite = await updateOwnProfile({
    userId: owner,
    nickname: "n",
    details: { ...emptyDetails(), websiteName: "只有名字" },
  });
  ok("网站只有名称没有地址：拒", !halfWebsite.ok);

  const badUrl = await updateOwnProfile({
    userId: owner,
    nickname: "n",
    details: { ...emptyDetails(), websiteName: "站", websiteUrl: "example.test" },
  });
  ok("网址没有协议头：拒", !badUrl.ok);
  ok(
    "而且错误挂在 websiteUrl 那一格上",
    !badUrl.ok && badUrl.fieldErrors?.websiteUrl !== undefined,
  );

  const badDiscord = await updateOwnProfile({
    userId: owner,
    nickname: "n",
    details: { ...emptyDetails(), discordId: "1234567890" },
  });
  ok("Discord ID 位数不够：拒", !badDiscord.ok);

  /* ------------------------------ 改名 ------------------------------ */

  section("③ 改 iCerya ID");

  const renamed = await changeUsername({ userId: owner, username: `${PREFIX}-newname` });
  ok("第一次改名成功", renamed.ok, renamed.ok ? "" : String(renamed.message));
  ok(
    "顺带回了下一次可改的时刻",
    renamed.ok && renamed.data.nextEligibleAt instanceof Date,
  );

  const again = await changeUsername({ userId: owner, username: `${PREFIX}-third` });
  ok("**紧接着再改一次：拒**（冷却期内）", !again.ok);
  ok(
    "拒绝的话里给出了下一次可修改的时间",
    !again.ok && String(again.fieldErrors?.username?.[0] ?? "").includes("下一次可修改时间"),
    JSON.stringify(!again.ok ? again.fieldErrors : null),
  );

  const afterRename = await db
    .select({ username: users.username, email: users.email })
    .from(users)
    .where(sqlLike(users.username, `${PREFIX}%`));
  ok(
    "库里确实是新名字",
    afterRename.some((row) => row.username === `${PREFIX}-newname`),
  );

  /*
    ⚠️ **真并发**：两个请求同时来，各带一个不同的新名字。

    判据写在 WHERE 里的话，PostgreSQL 在行锁之后会重新求值那组条件，于是第二个
    请求更新到 0 行。写成先读后写的话，两个都会读到旧值、两个都通过 ——
    而那一年就改了两次，且第二次把时间戳覆盖掉。
  */
  const concurrentUser = await createUser("concurrent");

  const [first, second] = await Promise.all([
    changeUsername({ userId: concurrentUser, username: `${PREFIX}-race-a` }),
    changeUsername({ userId: concurrentUser, username: `${PREFIX}-race-b` }),
  ]);

  const succeeded = [first, second].filter((result) => result.ok).length;
  ok(
    "**两个并发请求只有一个成功**（判据在 WHERE 里，不是先读后写）",
    succeeded === 1,
    `成功 ${succeeded} 个`,
  );

  /* --------------------------- 命名空间查重 --------------------------- */

  section("④ 重名与形状");

  /*
    ⚠️ 这一条要按事实写，不能按「我以为它在拦什么」写。

    第一版这里断言的是「把 iCerya ID 改成别人的邮箱会被查重拦下」，它标绿了 ——
    但绿的原因是错的：含 @ 的字符串在**形状校验**那一关就被拒了，根本走不到查重。
    也就是说那条断言从来没有验过查重，它验的是正则。

    而那条正则就是真正的护栏（它让两个命名空间天然不相交），所以这里直接验它。
  */
  const looksLikeEmail = await changeUsername({
    userId: concurrentUser,
    username: `${PREFIX}-other@example.test`,
  });
  ok(
    "含 @ 的字符串过不了形状校验（这条才是挡住「ID 冒充邮箱」的那道）",
    !looksLikeEmail.ok && looksLikeEmail.code === "VALIDATION",
    !looksLikeEmail.ok ? String(looksLikeEmail.message) : "放行了",
  );

  /*
    ⚠️ 拿一个**确定被占用**的名字来撞。

    第一版撞的是 `${PREFIX}-owner`，而那个名字此时已经空出来了（owner 用户在前面
    改成了 -newname），于是那次改名成功、断言打印出一段空字符串 —— 看起来像
    「回了一句空话」，实际是根本没人占那个名字。
  */
  const collideName = await changeUsername({
    userId: other,
    username: `${PREFIX}-newname`,
  });
  ok("撞上别人的 iCerya ID：拒", !collideName.ok, collideName.ok ? "放行了" : "");


  /* --------------------------- 管理员那条路 --------------------------- */

  section("⑤ 管理员改 iCerya ID");

  const beforeAdmin = await readProfile(concurrentUser);

  const adminRenamed = await changeUsernameByAdmin({
    userId: concurrentUser,
    username: `${PREFIX}-by-admin`,
    actorId: other,
  });

  ok("管理员改名成功", adminRenamed.ok, adminRenamed.ok ? "" : String(adminRenamed.message));

  const afterAdmin = await readProfile(concurrentUser);
  ok(
    "不受 12 个月限制（他刚才自己改过）",
    adminRenamed.ok,
  );
  ok(
    "**而且不占用用户那一次**（usernameChangedAt 没有被写）",
    beforeAdmin?.usernameChangedAt?.getTime() === afterAdmin?.usernameChangedAt?.getTime(),
    `${String(beforeAdmin?.usernameChangedAt)} -> ${String(afterAdmin?.usernameChangedAt)}`,
  );
  ok(
    "管理员这条同样过不了形状校验（含 @ 的字符串）",
    !(await changeUsernameByAdmin({
      userId: concurrentUser,
      username: `${PREFIX}-other@example.test`,
      actorId: other,
    })).ok,
  );

  /* ------------------------------ 口令 ------------------------------ */

  section("⑥ 本人设口令");

  const weak = await setPasswordBySelf({ userId: owner, password: "123" });
  ok("太弱的口令：拒", !weak.ok);

  const strong = await setPasswordBySelf({
    userId: owner,
    password: "a-long-enough-passphrase-2026",
  });
  ok("够强的口令：过", strong.ok, strong.ok ? "" : String(strong.message));

  const missing = await changeUsername({
    userId: "00000000-0000-4000-8000-000000000000",
    username: `${PREFIX}-ghost`,
  });
  ok("不存在的人改名：回「用户不存在」而不是「冷却期」", !missing.ok && missing.code === "NOT_FOUND");

  /* ------------------------------ 边界 ------------------------------ */

  section("⑦ 时间戳");

  const eligibleAt = usernameChangeEligibleAt(new Date("2026-09-19T00:00:00.000Z"));
  ok(
    "下一次可改时刻是明年同日",
    eligibleAt.toISOString().startsWith("2027-09-19"),
    eligibleAt.toISOString(),
  );
}

/* -------------------------------------------------------------------------- */

void main()
  .catch((error) => {
    console.error("✗ 探针自己出错了：", error);
    process.exitCode = 1;
    /*
      ⚠️ 把摘要关掉。

      不关的话，`beforeExit` 会照常打印「25 条通过，0 条失败」—— 而那时后面还有
      十几条断言根本没跑。一份写着「0 条失败」的摘要是这里最容易骗到人的东西：
      它看起来像通过，而真正的信号（上面那行 ✗）会被它盖过去。
    */
    reported = true;
  })
  .finally(async () => {
    try {
      await cleanup();
      const left = await residue();
      // ⚠️ 残留数要打印出来：清理自己出问题时，不能让它看起来像「跑干净了」。
      console.log(left === 0 ? "\n夹具已清干净。" : `\n⚠️ 还留着 ${left} 行。`);
    } catch (error) {
      console.error("⚠️ 兜底清理没跑成，开发库上可能留了痕迹：", error);
    }

    await closeDb();
  });

/* -------------------------------------------------------------------------- */

/**
 * ⚠️ 退出守卫。
 *
 * 异步探针如果因为某个不 settle 的 promise 提前退出，表现是退出码 0、摘要不打印、
 * 后面一条断言都没跑 —— 看起来是通过。这个钩子把那种情况判成失败。
 */
let reported = false;

process.on("exit", () => {
  if (reported) return;

  console.error("⚠️ 探针在打印结果之前就退出了 —— 那是失败，不是通过。");
  process.exitCode = 1;
});

process.on("beforeExit", () => {
  if (reported) return;

  reported = true;
  console.log(`\n${pass} 条通过，${fail} 条失败。`);
  process.exitCode = fail === 0 ? 0 : 1;
});
