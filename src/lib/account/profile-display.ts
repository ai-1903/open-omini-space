import type { UserGender } from "@/lib/db/schema";

/**
 * 公开档案那七个字段怎么变成屏幕上的一行。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 每一个都**再校验一次形状**，尽管写入时都校验过
 * ══════════════════════════════════════════════════════════════════════════
 * 这是与 `safeExternalHref`（评论那边）、`moment-body` 那几处同一条精神：
 * 写入时的校验发生在**另一个时刻**，库里的值可能来自更早的版本、也可能被人直接
 * 改过。渲染是最后一道，也是唯一一道「无论数据怎么来的都成立」的检查。
 *
 * 而这里比别处更要紧一点：这几段**要拼进 URL 里**。
 *
 *   `https://github.com/${username}` —— 用户名里若有一个 `/` 或 `..`，拼出来就是
 *   另一个地址（`https://github.com/../../evil`）。Discord 那个同理。所以形状不对
 *   时返回 `null`，界面上那一格**整个不渲染** —— 与「评论里的坏链接渲染成文字」
 *   同一个方向：宁可不显示，也不显示一个指向别处的链接。
 *
 * ⚠️ 纯模块：不 import React、不读库、不 import `server-only`。探针要读它。
 */

/*
  ⚠️ 两条正则与 `lib/validation/auth.ts` 里那两个 schema **是同一判据**，
  但这里刻意不 import 它们。

  那两个是 zod schema，带着「空串也算合法」这一层（表单允许留空），而这里问的是
  相反的问题：「有一个值，它能不能变成一个安全的 URL」。把两者合成一个的话，
  某天为了让表单好写而放松一点校验，渲染这一侧会**跟着一起松** —— 而它不知道。

  改了其中一条时另一条要跟着改，这一句是那个提醒。
*/
const GITHUB_USERNAME = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/;
const DISCORD_SNOWFLAKE = /^\d{17,20}$/;

/**
 * 性别那一行显示成什么。**永远有一个值**，包括「保密」。
 *
 * ⚠️ 「保密」显示成「保密」两个字，**不是不显示这一格**。
 *
 * 我先前在这里写反过，理由是「本人选择不说，与本人说了保密不是一回事」。站主
 * 2026-09-19 驳了：保密是他从四个选项里挑出来的一个答案，不是他要藏起来的东西。
 * 把它抹掉，读的人是「这个人没填」，而事实是「这个人填了保密」—— 两句话不一样，
 * 而后者才是他自己说的那句。
 *
 * 它也因此与「个人信息」那一页（`profile-panel.tsx` 的 `genderLabel`）**同一口径**：
 * 那里一直显示「保密」。同一个值在自己的设置页与公开主页上长得不一样，是这一处
 * 最难解释的那种毛病。
 *
 * 📌 这与 OIDC 那条**不是**同一条判据。`lib/identity/profile-claims.ts` 里
 * `undisclosed` 会整个省略 `gender` claim —— 那说的是「要不要把这一项交给一个
 * 第三方应用」，与「他自己的主页上写不写」是两件事。那一处没有被驳，理由在那里。
 */
export function genderText(gender: UserGender, custom: string | null): string {
  switch (gender) {
    case "male":
      return "男";
    case "female":
      return "女";
    case "self_described":
      /*
        本人自己写的那一段。为空时退回一个通用的说法，而不是显示空白 ——
        CHECK 保证它与 `gender` 同进同出，所以「为空」只可能来自更早的数据。
      */
      return custom?.trim() || "自我性别认同";
    default:
      /*
        「保密」，以及任何将来加的档。认不出的一律显示「保密」而不是空着 ——
        与那一页的 `?? "保密"` 同一条兜底，两处对同一个值给出同一个说法。
      */
      return "保密";
  }
}

/** 个人网站那个 Badge 的地址。`null` 表示不渲染。 */
export function websiteHref(url: string | null): string | null {
  if (url === null) return null;

  const value = url.trim();

  /*
    ⚠️ 只放行 http(s)，白名单不是黑名单。

    这一列上有 CHECK 约束（`website_url` 以 http(s) 开头），但那道约束是**后加的**
    —— 它管不住约束加上之前写进去的行。而这一串会被放进 `href`。
  */
  return /^https?:\/\//i.test(value) ? value : null;
}

/** 个人网站 Badge 上写什么。没填名字时退回主机名。 */
export function websiteLabel(name: string | null, url: string): string {
  const trimmed = name?.trim();
  if (trimmed) return trimmed;

  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

/**
 * GitHub 主页的地址。形状不对时 `null`。
 *
 * ⚠️ 存的是**用户名**不是整条 URL（见 `schema.ts` 那一列的注释），所以这里拼。
 * 拼之前必须判形状 —— 见文件头。
 */
export function githubProfileUrl(username: string | null): string | null {
  if (username === null) return null;

  const value = username.trim();

  return GITHUB_USERNAME.test(value) ? `https://github.com/${value}` : null;
}

/**
 * Discord 主页的地址。形状不对时 `null`。
 *
 * ⚠️ snowflake 是 17 至 20 位十进制数字，**超出 JS 能精确表示的整数范围**，
 * 所以它一路都是字符串（见 `schema.ts` 那一列的注释）。这里也是按字符串拼，
 * 全程不经过 `Number` —— 过一道就会被静默截掉低位，而那打开的是**别人的**主页。
 */
export function discordProfileUrl(id: string | null): string | null {
  if (id === null) return null;

  const value = id.trim();

  return DISCORD_SNOWFLAKE.test(value) ? `https://discord.com/users/${value}` : null;
}
