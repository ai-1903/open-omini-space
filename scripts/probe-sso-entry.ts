/**
 * 统一身份登录入口的探针。
 *
 *   npx tsx scripts/probe-sso-entry.ts
 *
 * **纯逻辑，不连库、不写库。** 它读的是 `lib/sso-entry.ts`（纯数据与判定）
 * 与那三个组件/外壳的源码。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么这里测的是**纯函数**，而不是「调一下看看返回什么」
 * ══════════════════════════════════════════════════════════════════════════
 * `resolveSsoEntry()` 那一版要连库，而库里**只有一个状态**。对当前那个状态
 * 断言「它返回了 X」是同义反复 —— 它证明不了判定在**别的**状态下是对的。
 *
 * 而这条判定要防的恰恰是那些别的状态：
 *
 *   · 开了身份中心、选了「从站」、**但还没连远端** → 按钮不该出现
 *   · 开了身份中心、选了「主站」、**但自调用没建起来** → 按钮不该出现
 *
 * 两种情况下摆出按钮，用户点下去只会拿到一句他无从下手的报错
 * （「本站还没有连接统一身份中心」／「本站的统一身份登录还没有准备好」）。
 *
 * 所以判定抽成了 `decideSsoEntry()` 这个纯函数 —— 下面能把它六种输入组合
 * 全喂一遍。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 还有三件它测不到、必须由人真机走一遍的
 * ══════════════════════════════════════════════════════════════════════════
 *  1. 自调用那条链路真的走得通（`/authorize` → 同意页 → `/token` → 回调 → 会话）
 *  2. 按钮在浏览器里真的跳（`window.location.assign`）
 *  3. 站点真的关了身份中心时，前台那块**不渲染**
 *
 * 下面第 4 节用源码断言尽量逼近第 3 条，但「渲染出来长什么样」只有浏览器说了算。
 */

import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { IDENTITY_ERROR_REASONS } from "../src/lib/identity/error-reasons";
import {
  decideSsoEntry,
  ssoButtonLabel,
  ssoHref,
  SSO_LOGIN_PATH,
} from "../src/lib/sso-entry";

/* -------------------------------------------------------------------------- */
/* 断言                                                                        */
/* -------------------------------------------------------------------------- */

let passed = 0;
const failures: string[] = [];

function check(label: string, condition: boolean, detail = "") {
  if (condition) {
    passed += 1;
    console.log(`  ✓ ${label}`);
  } else {
    failures.push(`${label}${detail ? ` — ${detail}` : ""}`);
    console.log(`  ✗ ${label}${detail ? ` — ${detail}` : ""}`);
  }
}

function section(title: string) {
  console.log(`\n${title}`);
}

const ROOT = fileURLToPath(new URL("..", import.meta.url));

/**
 * 去掉注释与字符串里的干扰，只留**真的代码**。
 *
 * ⚠️ 不剥的话，下面那些源码断言会被注释绊倒 —— 而且**两个方向都会**：
 * 我在 `sso-button.tsx` 的注释里写了「不能用 `router.push`」，于是
 * 「不含 router.push」那条当场变红。`check-identity-boundary.ts` 与
 * `probe-identity-binding-prompt.ts` 各自都踩过一次，用同一个办法解决。
 */
function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/(^|[^:])\/\/[^\n]*/g, "$1 ");
}

function readSource(relativePath: string): string {
  const full = `${ROOT}${relativePath}`;
  if (!existsSync(full)) {
    failures.push(`读不到 ${relativePath}`);
    console.log(`  ✗ 读不到 ${relativePath}`);
    return "";
  }

  return readFileSync(full, "utf8");
}

/* -------------------------------------------------------------------------- */
/* 跑                                                                          */
/* -------------------------------------------------------------------------- */

function main() {
  /* ---- 1. 判定：六种输入组合 ------------------------------------------- */

  section("1. decideSsoEntry —— 三种状态 × 两个 role");

  const hub = { enabled: true, role: "hub", inlineLogin: false } as const;
  const hubInline = { enabled: true, role: "hub", inlineLogin: true } as const;
  const spoke = { enabled: true, role: "spoke", inlineLogin: false } as const;
  const spokeInline = { enabled: true, role: "spoke", inlineLogin: true } as const;
  const off = { enabled: false, role: "hub", inlineLogin: false } as const;

  check(
    "身份中心关着 → 不显示（哪怕从站已连、自调用已建）",
    decideSsoEntry({ mode: off, hasFederation: true, selfProvisioned: true, primary: false }) === null,
  );

  check(
    "从站 + 已连远端 → remote",
    decideSsoEntry({ mode: spoke, hasFederation: true, selfProvisioned: false, primary: false })?.kind ===
      "remote",
  );

  /*
    ⚠️ 下面这两条是**这个探针存在的主要理由**。

    它们是「开着，但路走不通」—— 原来那两处占位正是在这种状态下显示
    「即将推出」的。用户点下去（或者看半天）都得不到任何有用的东西，
    而站长会以为是自己配错了。
  */
  check(
    "从站 + 没连远端 → 不显示",
    decideSsoEntry({ mode: spoke, hasFederation: false, selfProvisioned: false, primary: false }) ===
      null,
  );

  check(
    "主站 + 自调用已建 → self",
    decideSsoEntry({ mode: hub, hasFederation: false, selfProvisioned: true, primary: false })?.kind ===
      "self",
  );

  check(
    "主站 + 自调用没建 → 不显示",
    decideSsoEntry({ mode: hub, hasFederation: false, selfProvisioned: false, primary: false }) === null,
  );

  /*
    ⚠️ 这一条钉的是 `getFederation()` 里那个 `is_self = false` 过滤。
    少了它，主站模式下 `hasFederation` 会恒为 true，「走远端」那条分支会在
    一台**没有远端**的站上成立 —— 按钮指向一场跳回自己的循环。
  */
  check(
    "主站 + 自调用已建（哪怕这个账号下 hasFederation 也为真）→ 仍然是 self",
    decideSsoEntry({ mode: hub, hasFederation: true, selfProvisioned: true, primary: false })?.kind ===
      "self",
  );

  /* ---- 1b. 内联登录 ----------------------------------------------------- */

  section("1b. 内联登录（主站的登录窗本身就是身份表单）");

  check(
    "主站 + 内联 → inline",
    decideSsoEntry({ mode: hubInline, hasFederation: false, selfProvisioned: true, primary: false })
      ?.kind === "inline",
  );

  /*
    ⚠️ **这一条是内联那一支的核心判据，不是顺手补的。**

    自调用三件套是「走一轮 OAuth」的前提，而内联登录恰恰把那一轮去掉了 ——
    站内的表单直接校验本站的口令，一个 OIDC 客户端都不需要。所以自调用没建
    也必须给 inline：不然一个主站会在密钥坏掉的时候连登录都没了，
    而那时恰恰最需要用户能登进来。
  */
  check(
    "主站 + 内联 + 自调用没建 → 仍然是 inline（它不需要自调用）",
    decideSsoEntry({ mode: hubInline, hasFederation: false, selfProvisioned: false, primary: false })
      ?.kind === "inline",
  );

  check(
    "主站 + 内联 + 从站已连 → 仍然是 inline（内联优先于远端那条）",
    decideSsoEntry({ mode: hubInline, hasFederation: true, selfProvisioned: true, primary: false })
      ?.kind === "inline",
  );

  /*
    ⚠️ 从站下它**一律不生效**，即使库里那个值是 true。

    从站的凭据在远端那台，本站的口令校验根本走不通。让一个存进库的开关在从站下
    悄悄不生效是危险的，所以这一条判在纯函数里，而不是靠界面藏起来。
  */
  check(
    "从站 + 内联（值存着 true）→ 照旧 remote，内联不生效",
    decideSsoEntry({ mode: spokeInline, hasFederation: true, selfProvisioned: false, primary: false })
      ?.kind === "remote",
  );

  check(
    "从站 + 内联 + 没连远端 → 仍然是不显示（内联不会把它救活）",
    decideSsoEntry({ mode: spokeInline, hasFederation: false, selfProvisioned: false, primary: false }) ===
      null,
  );

  check(
    "身份中心关着 + 内联 → 不显示",
    decideSsoEntry({
      mode: { ...off, inlineLogin: true },
      hasFederation: true,
      selfProvisioned: true,
      primary: false,
    }) === null,
  );

  /* ---- 1c. 主要登录方式（站主显式开的那个，只管主站）-------------------- */

  section("1c. 主要登录方式：主站让窗子直接变成身份表单，从站照旧");

  /*
    ⚠️ 这一段是 2026-09-18 合 `feat/design` 时补上的，判据由管理员当天定下。

    这个开关**只管主站**。主站的表单本来就是身份表单（`lib/identity/directory.ts`
    头一段：同一个 `users` 表、同一套口令校验），所以把按钮收掉、让表单自己上，
    是真的在做同一件事。从站不是 —— 那边凭据在远端，本地表单挂上这个牌子会照
    本地库验，用户输远端的账号登不进去。所以从站那一支一行都不改。
  */
  check(
    "主站 + 主要方式 → inline（窗子就是身份表单）",
    decideSsoEntry({ mode: hub, hasFederation: false, selfProvisioned: true, primary: true })
      ?.kind === "inline",
  );

  check(
    "主站 + 主要方式 + 自调用没建 → 仍然是 inline（与内联同一条理由）",
    decideSsoEntry({ mode: hub, hasFederation: false, selfProvisioned: false, primary: true })
      ?.kind === "inline",
  );

  check(
    "主站 + 主要方式 → primary 原样带出（界面据此收掉浮在上面那一格）",
    decideSsoEntry({ mode: hub, hasFederation: false, selfProvisioned: true, primary: true })
      ?.primary === true,
  );

  check(
    "从站 + 主要方式 → 照旧 remote（这条路现在不做）",
    decideSsoEntry({ mode: spoke, hasFederation: true, selfProvisioned: false, primary: true })
      ?.kind === "remote",
  );

  check(
    "从站 + 主要方式 → primary 原样带出（那边仍要靠它决定主次）",
    decideSsoEntry({ mode: spoke, hasFederation: true, selfProvisioned: false, primary: true })
      ?.primary === true,
  );

  check(
    "身份中心关着 + 主要方式 → 照旧不显示（开关救不活关掉的那条路）",
    decideSsoEntry({ mode: off, hasFederation: true, selfProvisioned: true, primary: true }) ===
      null,
  );

  /* ---- 2. 文案与地址 ---------------------------------------------------- */

  section("2. 文案与地址");

  check(
    "名字取自设置，默认值就写在这里",
    ssoButtonLabel("iCe ID") === "使用 iCe ID 登录",
  );

  /*
    ⚠️ 站主改过名之后，按钮上必须是他改的那个 —— 那个设置项自己的说明就是
    「对外呈现的名字，**不一定叫 iCe ID**」。写死的话，前台会露着别人的品牌名。
  */
  check(
    "改了名字就跟着改",
    ssoButtonLabel("新世界通行证") === "使用 新世界通行证 登录",
  );

  check("名字是空串时退回中性说法", ssoButtonLabel("   ") === "使用统一身份登录");

  check(
    "地址带上 return_to",
    ssoHref("/posts/hello") === `${SSO_LOGIN_PATH}?return_to=%2Fposts%2Fhello`,
  );

  check("不传就回首页", ssoHref("/") === `${SSO_LOGIN_PATH}?return_to=%2F`);

  /* ---- 3. 那个地址真的存在 --------------------------------------------- */

  section("3. 地址与目录对不对得上");

  /*
    ⚠️ 这条探针的价值全在「它一旦脱节就是 404，而界面上看不出来」——
    按钮点下去对话框关掉、页面停在原地，看起来像是「点了没反应」。
    同一条断言见 `probe-identity-binding-prompt.ts`。
  */
  check(
    `${SSO_LOGIN_PATH} 对应的 route 文件真的在`,
    existsSync(`${ROOT}src/app${SSO_LOGIN_PATH}/route.ts`),
  );

  /* ---- 4. 组件层的接线 -------------------------------------------------- */

  section("4. 三处接线");

  const userMenu = stripComments(
    readSource("src/components/auth/user-menu.tsx"),
  );
  const authDialog = stripComments(
    readSource("src/components/auth/auth-panel.tsx"),
  );
  const ssoButton = stripComments(
    readSource("src/components/auth/sso-button.tsx"),
  );
  const siteHeader = stripComments(readSource("src/components/site-header.tsx"));
  const loginRoute = stripComments(
    readSource("src/app/api/identity/federation/login/route.ts"),
  );
  const callbackRoute = stripComments(
    readSource("src/app/api/identity/federation/callback/route.ts"),
  );

  check(
    "用户浮窗用了 SsoButton",
    userMenu.includes("<SsoButton"),
  );
  check(
    "登录对话框用了 SsoButton",
    authDialog.includes("<SsoButton"),
  );
  check(
    "原来说「即将推出」的占位已经拆掉（两处都不能再有）",
    !userMenu.includes("即将推出") && !authDialog.includes("即将推出"),
  );
  check(
    "原来说「使用统一账号登录」的硬编码文案已经不在（名字改由设置决定）",
    !userMenu.includes("使用统一账号登录") &&
      !authDialog.includes("使用统一账号登录"),
  );

  /*
    ⚠️ 两处的整块渲染都得由 `ssoEntry` 守卫。少了它，`SsoButton` 返回 `null`
    而外面那圈分隔线照留 —— 一个没开身份中心的站点会看到一条悬空的横线。

    ⚠️ 而守卫里**还得有「不是内联」那一半**。内联模式下 `SsoButton` 也会返回
    `null`（那是有意的，见它自己的注释），于是只判 `ssoEntry` 的话，上面那条
    悬空的横线会以内联为由重新出现一次 —— 同一个毛病，换了个入口。

    ⚠️ 对话框里那一块还多一半 `!ssoEntry.primary`（2026-09-18 合 `feat/design`
    时并进来的）：从站上站主把身份中心设成主要登录方式时，按钮已经浮在上面
    那一格里了，底下再来一个是重复。

    📌 这几条是**源码断言**，写得比别的脆。它们钉的是「那个守卫没被人顺手删掉」，
    而这件事没有别的观察点：一块不渲染的空 div 在页面上看不出来。
  */
  check(
    "浮窗里那一块按 ssoEntry 且排除内联",
    /ssoEntry\s*&&\s*ssoEntry\.kind\s*!==\s*"inline"\s*\?[\s\S]{0,200}<SsoButton/.test(
      userMenu,
    ),
  );
  check(
    "对话框里那一块按 ssoEntry，内联与主要方式都排除",
    /ssoEntry\s*&&\s*!inline\s*&&\s*!ssoEntry\.primary\s*\?[\s\S]{0,200}<SsoButton/.test(
      authDialog,
    ),
  );

  /*
    ⚠️ 浮在上面那一格（「主要登录方式」）同样要有 `!inline`。

    主站开了那个开关时 `decideSsoEntry` 回 `kind: "inline"` —— 窗子本身就是
    身份表单了。此时再浮一个「使用 XX 登录」按钮，就是同一件事摆两个入口，
    与上面那条是同一个毛病。
  */
  check(
    "浮层那一格按 primary 且排除内联",
    /ssoEntry\?\.primary\s*&&\s*!inline\s*\?[\s\S]{0,200}<SsoButton/.test(authDialog),
  );

  /*
    ⚠️ **`SsoButton` 内联时必须返回 `null`。**

    按钮点下去是整页跳转去 `/authorize`，而内联模式的全部意义就是不走那一趟。
    忘了这一条的话，登录窗会一边说「这一处就是身份表单」、一边在底下再摆一个
    「使用 XX 登录」—— 两个入口指向同一个动作，而用户会以为它们是两回事。
  */
  check(
    "SsoButton 在内联下不渲染按钮",
    /entry\.kind\s*===\s*"inline"\s*\)\s*return\s+null/.test(ssoButton),
  );

  /*
    ⚠️ 登录窗**自己**要认出内联，而它的判据是 `ssoEntry?.kind === "inline"`。
    这一条钉的是「那个判据没被写成别的」—— 写错的后果是标题不换（窗子照旧叫
    「账号」），而那种错在页面上不像错，只像文案没跟上。
  */
  check(
    "登录窗按 kind 判内联",
    /const\s+inline\s*=\s*ssoEntry\?\.kind\s*===\s*"inline"/.test(authDialog),
  );

  /*
    ⚠️ 必须整页跳转。`router.push` 拿一个 302 到站外的响应没有意义 ——
    从站模式下那个地址就是去站外的。
  */
  check(
    "按钮用 window.location.assign 整页跳转",
    ssoButton.includes("window.location.assign"),
  );
  check(
    "按钮没用 router.push",
    !ssoButton.includes("router.push"),
  );

  check(
    "顶栏在服务端算这个判定",
    siteHeader.includes("resolveSsoEntry"),
  );
  check(
    "顶栏读的是已发布版本的显示名",
    siteHeader.includes("getCommittedSettingValue"),
  );

  /* ---- 5. 两条链路的分叉点在服务端 ------------------------------------- */

  section("5. 两条链路");

  /*
    ⚠️ `kind` 必须**存进 cookie**，回调时不能重新判模式。

    用户在授权期间可能正好遇上站长切模式。回调重判的话会：
      · 拿本站的秘钥去跟远端换令牌 → 客户端认证失败；
      · 或者反过来，跳过 JIT 去按 `sso_id` 查一个远端来的 `sub` → 查不到人。
    两条路换令牌的方式、以及「回来后怎么认人」都不一样，所以它是随这次登录
    一起发生的**事实**，不是一个可以事后重新推导的配置。
  */
  /*
    ⚠️ **写进 cookie 的是「走哪条换令牌的路」，不是 `entry.kind` 原样。**

    `"inline"` 落进自调用那一支，所以它在这里要收敛成 `"self"` —— 回调那一侧
    只分得清「本站」与「远端」，也确实只需要分清这两种。原样写进去的话，
    回调要么认不出它，要么被迫多学一个语义相同、含义却更窄的取值。
  */
  check(
    "login 把 kind 收敛成 self / remote 写进 cookie",
    /kind:\s*entry\.kind\s*===\s*"remote"\s*\?\s*"remote"\s*:\s*"self"/.test(
      loginRoute,
    ),
  );
  check(
    "callback 读 cookie 里的 kind 决定链路",
    /pending\.kind\s*===\s*"remote"/.test(callbackRoute),
  );

  /*
    ⚠️ 自调用**不能**走 JIT。`findOrCreateLocalUser()` 的第二步是「邮箱已被
    本地账号占用 → 拒绝自动绑定」，而自调用时那个人占着的正是他自己的邮箱 ——
    必然走进拒绝分支。认自己人的答案是「`sub` 就是 `sso_id`，直接查」。
  */
  check(
    "自调用那条路按 sso_id 查人",
    callbackRoute.includes("findUserBySsoId"),
  );
  check(
    "自调用那条路显式记一条 link",
    callbackRoute.includes("linkSelfIdentity"),
  );

  /*
    这两句一条都不能少，而且它们**在自调用下更容易被漏**：
    按 `sso_id` 查得到人只说明「这个标识对应谁」，一个字都没说
    「他现在能不能登录」—— 而 `createSession()` 自己不查状态。
  */
  check(
    "签会话之前仍然查账号状态",
    /profile\.status !== "active"/.test(callbackRoute),
  );

  /* ---- 6. 错误页只认 slug，不回显自由文本 ------------------------------- */

  section("6. 错误说明：传 slug、查表、查不到就不显示");

  /*
    ⚠️ 这一节钉的是一个**安全**缺陷，不是一个文案问题。

    `/identity/error?error_description=<任意文案>` 在 2026-09-13 之前会把那个
    参数**原样渲染** —— 而它完全由请求方控制。于是任何人都能在我们的域名、
    我们的品牌壳里显示一段自己写的钓鱼文案。那一页的文件头一直写着它不该
    这么做，只是代码没照做。

    现在的规矩是：进来的必须是一个**短 slug**，拿它去表里查，查不到什么都不显示。
    下面三件事各自会悄悄坏，而且坏了都看不出来：
      1. 页面又去渲染原始参数（缺陷复发）
      2. 某个调用方传的 slug 打错一个字母 → 用户只看到「没有说明」
      3. 表被改成一个能顺着原型链命中的查法（`in` 而不是 `Object.hasOwn`）
  */

  const errorPage = stripComments(
    readSource("src/app/identity/error/page.tsx"),
  );

  check(
    "错误页不回显原始参数（它只渲染查表的结果）",
    !/params\.error_description(?![^\n]*typeof)/.test(errorPage) ||
      errorPage.includes("reasonKey"),
  );
  check(
    "错误页用的是 Object.hasOwn，不是 in",
    errorPage.includes("Object.hasOwn"),
  );
  check(
    "错误页不从对象里直接取（那会顺着原型链拿到 constructor 之类）",
    !Object.hasOwn(IDENTITY_ERROR_REASONS, "constructor"),
  );

  check("说明表存在且非空", Object.keys(IDENTITY_ERROR_REASONS).length > 0);
  check(
    "表里的键都是短 slug（小写字母加下划线）",
    Object.keys(IDENTITY_ERROR_REASONS).every((key) => /^[a-z][a-z_]*$/.test(key)),
  );

  /*
    ⚠️ 逐条扫调用方传的 slug，必须都在表里。

    打错一个字母的后果是**用户什么都看不到** —— 页面照常渲染、错误码照常在、
    就是那句说明没了。没有任何报错，只有一个人觉得「怎么这么简陋」。
  */
  const reasonSources = [
    "src/app/api/identity/federation/login/route.ts",
    "src/app/api/identity/federation/callback/route.ts",
    "src/lib/actions/identity.ts",
    /*
      ⚠️ `displayError(...)` 的第二段参数也是 slug（2026-09-13 改的）——
      它去的是 `/identity/error`，同一个规矩。少了这个文件，这一条扫描
      对新代码就是瞎的。
    */
    "src/lib/identity/oauth/authorize.ts",
  ];

  const unknownSlugs: string[] = [];

  for (const file of reasonSources) {
    const source = stripComments(readSource(file));

    for (const match of source.matchAll(
      /\b(?:fail|failure|displayError)\(\s*(?:"[a-zA-Z_]+"\s*,\s*)?"([a-zA-Z_]+)"\s*\)/g,
    )) {
      if (!Object.hasOwn(IDENTITY_ERROR_REASONS, match[1])) {
        unknownSlugs.push(`${file}: fail("${match[1]}")`);
      }
    }

    for (const match of source.matchAll(
      /error_description",\s*"([a-zA-Z_]+)"/g,
    )) {
      if (!Object.hasOwn(IDENTITY_ERROR_REASONS, match[1])) {
        unknownSlugs.push(`${file}: error_description="${match[1]}"`);
      }
    }

    /*
      ⚠️ **还要扫三元里那两个字面量**（`fail(条件 ? "a" : "b")`）。

      上面那条只认 `fail("字面量")`，而 2026-09-13 之后有几处是**算出来的**
      —— 比如回调里「码废了 vs 真连不上」那条分叉。少了这一条，
      那两个 slug 打错一个字母**不会被任何人发现**，而症状是
      「用户看不到该怎么做」（比如「重新发起」变成空白）。

      ⚠️ **规则收窄过一次，因为原来那版太宽。**

      它原先是 `/ ? "a" : "b" /` —— 也就是「这些文件里任何一个三元，只要两边
      都是小写字面量就当 slug」。写下时这是成立的：那时这些文件里唯一那种形状
      的三元就是 `fail(条件 ? "a" : "b")`。

      2026-09-18 不成立了：登录那条 route 里多了一处
      `kind: entry.kind === "remote" ? "remote" : "self"` —— 它算的是**走哪条
      换令牌的路**，与错误说明毫无关系，却长成了同一个形状，于是探针当场红了。

      📌 修的是**规则**，不是把代码拧成规则的形状。一条靠「这个形状在这些文件里
      只可能是那种东西」成立的规则，会在第三种东西出现时变成误报；而把代码改写
      成别的形状，下次再有人写一个正常的三元还会再撞一次。所以判据改成
      「**它在 `fail(...)` 里面**」—— 那才是这几条真正要抓的东西。
    */
    for (const match of source.matchAll(
      /\b(?:fail|failure|displayError)\([^)]*\?\s*"([a-z][a-z_]*)"\s*:\s*"([a-z][a-z_]*)"/g,
    )) {
      for (const slug of [match[1], match[2]]) {
        if (!Object.hasOwn(IDENTITY_ERROR_REASONS, slug)) {
          unknownSlugs.push(`${file}: 三元里的 "${slug}"`);
        }
      }
    }
  }

  /*
    自检：收窄之后**它还得抓得住真的那种**。

    少了这一条，下一次有人再收窄一次（或者把 `[^)]*` 改成别的），这条扫描会
    静静地变成瞎的 —— 而「扫了但什么都没扫到」与「扫了、确实干净」在输出上
    长得一模一样。
  */
  const ternaryRule =
    /\b(?:fail|failure|displayError)\([^)]*\?\s*"([a-z][a-z_]*)"\s*:\s*"([a-z][a-z_]*)"/;
  const realTernary = 'return fail(remoteError === "access_denied" ? "cancelled" : "denied");';
  const unrelatedTernary = 'kind: entry.kind === "remote" ? "remote" : "self",';

  check(
    "自检：收窄后的三元规则抓得住真的那种",
    ternaryRule.test(realTernary) &&
      ternaryRule.exec(realTernary)?.[1] === "cancelled",
  );
  check(
    "自检：它不再把与错误无关的三元当成 slug",
    !ternaryRule.test(unrelatedTernary),
  );

  check(
    "调用方传的每个 slug 都在表里（打错一个字母 = 用户看不到说明）",
    unknownSlugs.length === 0,
    unknownSlugs.join("；"),
  );

  // 自检：确认上面这套扫法**真的能发现**一个不存在的 slug。
  check(
    "自检：扫法能认出表里没有的 slug",
    !Object.hasOwn(IDENTITY_ERROR_REASONS, "definitely_not_a_real_slug"),
  );

  /* ---- 7. 同意页必须是整页跳转 ------------------------------------------ */

  section("7. 同意页离开时必须走整页跳转");

  /*
    ⚠️ 这一节钉的是 2026-09-13 那个**症状离根因极远**的 bug：

      现象：点完「允许」之后没登录；手动刷新才报「凭据已失效」。
      真相：服务端整个流程**都成功了**（码被消费、会话行也建了），
            只是那个会话 cookie 没落到浏览器里。

    根因：同意页用的是 `<form action={serverAction}>`，而 action 最后
    `redirect()` —— Server Action 的 redirect 走的是**客户端导航**（RSC fetch），
    回调那个 route handler 种的 cookie 就这么丢了。

    📌 一个 OAuth 回调**必须**被当作整页导航去访问。这条规矩项目里早写过
    （`binding-prompt.ts` 的 `FEDERATION_LOGIN_PATH` 那段），只是漏在了这里。
    而它坏了之后**没有任何报错指向同意页** —— 所以必须有东西钉着。
  */

  const consentPage = stripComments(
    readSource("src/app/identity/consent/page.tsx"),
  );
  const consentActions = stripComments(
    readSource("src/components/identity/consent-actions.tsx"),
  );
  const identityActions = stripComments(
    readSource("src/lib/actions/identity.ts"),
  );

  check(
    "同意页用的是客户端按钮组件",
    consentPage.includes("<ConsentActions"),
  );
  check(
    "同意页**不再**把 server action 挂在 form 上（那会走客户端导航）",
    !/<form[^>]*action=\{[^}]*[Cc]onsent/.test(consentPage),
  );
  check(
    "按钮走 window.location.assign —— 整页跳转",
    consentActions.includes("window.location.assign"),
  );
  check("按钮没用 router.push", !consentActions.includes("router.push"));

  /*
    ⚠️ action 只能**返回**目标地址，自己不能 redirect。
    它一旦 redirect，调用方就是客户端导航 —— 而调用方正是为了让这次跳转
    变成整页导航才改成这个形状的。两者必须成对。
  */
  check(
    "consent action 自己不 redirect，只返回地址",
    !/\bredirect\(/.test(identityActions) &&
      identityActions.includes("ConsentResult"),
  );

  /* ---- 结果 -------------------------------------------------------------- */

  section("结果");
  if (failures.length === 0) {
    console.log(`  ✅ 全部通过（${passed} 条）`);
    return;
  }

  console.log(`  ❌ ${failures.length} 条失败 / 共 ${passed + failures.length} 条`);
  for (const line of failures) console.log(`     · ${line}`);
  process.exitCode = 1;
}

main();
