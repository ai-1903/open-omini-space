/**
 * 「一个人 → profile 那几个 claim」的映射探针。
 *
 *   NODE_OPTIONS=--conditions=react-server npx tsx scripts/probe-profile-claims.ts
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它钉住的是一件「发错了也没人报错」的事
 * ══════════════════════════════════════════════════════════════════════════
 * claim 是发给**别站**的东西，本站看不到对方拿它画了什么。所以多给一个键、或者把
 * 「保密」发成一个真值，都不会在任何地方报错 —— 只会让某个应用的界面上多出一个
 * 用户本人选择不说的信息。
 *
 * 另一条同样安静：这个映射原先在两个端点里各写了一遍。分叉之后，同一个应用从
 * ID Token 读到的资料与从 userinfo 读到的不一致，而两边都不报错。现在它是一处。
 *
 * ⚠️ 纯函数，不连库、不碰请求。
 */

import { profileClaimsOf } from "../src/lib/identity/profile-claims";

const BASE = {
  nickname: "昵称",
  username: "icerya-id",
  avatarUrl: "/uploads/avatars/x/a.png" as string | null,
  gender: "undisclosed",
  websiteUrl: "https://example.test" as string | null,
  updatedAt: new Date("2026-01-02T03:04:05Z"),
};

/** 探针不碰请求，所以「无 issuer」与「有 issuer」两种情形都显式写出来。 */
const NO_ISSUER = { issuer: null } as const;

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

function main(): void {
  console.log("── 昵称、头像、账号标识");

  const full = profileClaimsOf(BASE, NO_ISSUER);
  ok("昵称进 name", full.name === "昵称");
  ok("iCerya ID 进 preferred_username", full.preferred_username === "icerya-id");
  ok(
    "无 issuer 时头像保留相对值（补不出来就先发相对地址）",
    full.picture === "/uploads/avatars/x/a.png",
  );
  ok(
    "给了 issuer 之后头像变成绝对地址",
    profileClaimsOf(BASE, { issuer: "https://icerya.test" }).picture ===
      "https://icerya.test/uploads/avatars/x/a.png",
  );
  ok(
    "updated_at 是 Unix 秒",
    full.updated_at === Math.floor(BASE.updatedAt.getTime() / 1000),
  );
  ok("网站进 website", full.website === "https://example.test");

  console.log("\n── 性别那四档");

  ok("male", profileClaimsOf({ ...BASE, gender: "male" }, NO_ISSUER).gender === "male");
  ok("female", profileClaimsOf({ ...BASE, gender: "female" }, NO_ISSUER).gender === "female");
  ok(
    "自我性别认同映射成 other",
    profileClaimsOf({ ...BASE, gender: "self_described" }, NO_ISSUER).gender === "other",
  );

  /*
    ⚠️ 这一条是整份探针里最要紧的。

    OIDC 里 claim 缺席就是「没有这个信息」。发一个 "undisclosed" 的话，一个照着
    gender 画图标的应用会画出第三种类别 —— 而那与本人选择不说是两回事。
  */
  const hidden = profileClaimsOf({ ...BASE, gender: "undisclosed" }, NO_ISSUER);
  ok(
    "保密那一档**整个键都不出现**（不是发一个 undisclosed 的值）",
    !("gender" in hidden),
    JSON.stringify(hidden),
  );

  const unknown = profileClaimsOf({ ...BASE, gender: "将来加的某一档" }, NO_ISSUER);
  ok("认不出的档也不发（保守方向）", !("gender" in unknown));

  console.log("\n── 空的那些不出现");

  const minimal = profileClaimsOf({ ...BASE, avatarUrl: null, websiteUrl: null }, NO_ISSUER);
  ok("没有头像时不发 picture", !("picture" in minimal));
  ok("没有网站时不发 website", !("website" in minimal));
  ok(
    "而昵称与账号标识照发",
    minimal.name === "昵称" && minimal.preferred_username === "icerya-id",
  );

  console.log("\n── 一个容易忘的性质");

  /*
    ⚠️ preferred_username 现在**会变**（iCerya ID 每 12 个月可改一次）。

    OIDC 要求认人用 sub。这一条不在这个函数里（sub 由端点从 sso_id 取），但把它
    写进探针是为了让改这里的人看见它 —— 拿 preferred_username 当键的接入方会在
    某一次改名之后把同一个人认成两个人。
  */
  const renamed = profileClaimsOf({ ...BASE, username: "另一个-id" }, NO_ISSUER);
  ok(
    "改了 iCerya ID 之后这个 claim 跟着变（所以它不能当认人键）",
    renamed.preferred_username === "另一个-id" && full.preferred_username === "icerya-id",
  );
}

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

try {
  main();
} catch (error) {
  console.error("✗ 探针自己出错了：", error);
  process.exitCode = 1;
  reported = true;
}
