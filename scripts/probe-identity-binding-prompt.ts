/**
 * 绑定缓冲期弹窗的探针。
 *
 *   npx tsx scripts/probe-identity-binding-prompt.ts
 *
 * **纯逻辑，不连库、不写库。** 它读的是 `lib/binding-prompt.ts` 与那个组件的源码。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  这一件为什么能测的只有这么多
 * ══════════════════════════════════════════════════════════════════════════
 * 它的主体是界面，而「弹窗到底有没有挡住人」要浏览器点过才算数 —— 那是站主的验收，
 * 这里测不到。所以下面只钉三件**会悄悄错、且错了看不出来**的事：
 *
 *   1. **该挡的判据**。把 `grace` 也判成该挡，症状是「刚开启就照着所有人脸上拍一个
 *      关不掉的窗」，而那看起来像功能上线了，不像 bug。
 *   2. **那个地址真的存在**。它一旦与目录名脱节，按钮点下去就是 404 ——
 *      而界面上看不出来（弹窗关掉、页面停在原地）。
 *   3. **弹窗是不可关闭的**。这条没有任何别的办法测：`dismissable` 是个布尔字面量，
 *      类型系统管不到「有没有传」。
 */

import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import {
  BINDING_PROMPT_COPY,
  FEDERATION_LOGIN_PATH,
  shouldBlockOnBinding,
} from "../src/lib/binding-prompt";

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

/* -------------------------------------------------------------------------- */
/* 跑                                                                          */
/* -------------------------------------------------------------------------- */

function main() {
  const DAY = 86_400_000;
  const now = Date.now();

  /* ---- A. 该挡谁 ------------------------------------------------------ */

  section("A. 该挡谁");

  check(
    "没开从站 / 早就绑好了 → 不挡",
    shouldBlockOnBinding({ kind: "not_required" }) === false,
  );

  /*
    ⚠️ 这一条是这一节的重点。`grace` 是**知情期内** —— 他只是还没绑，而站主给了他
    30 天。这时候挡人，等于缓冲期不存在。
  */
  check(
    "知情期内 → 不挡（剩 30 天）",
    shouldBlockOnBinding({
      kind: "grace",
      deadline: new Date(now + 30 * DAY),
      daysLeft: 30,
    }) === false,
  );
  check(
    "知情期内剩最后一天 → 仍然不挡（到期的判据是时刻，不是天数）",
    shouldBlockOnBinding({
      kind: "grace",
      deadline: new Date(now + DAY - 1000),
      daysLeft: 1,
    }) === false,
  );

  check(
    "已过期 → 挡",
    shouldBlockOnBinding({
      kind: "expired",
      deadline: new Date(now - 1000),
    }) === true,
  );

  /* ---- B. 发起绑定的地址 ---------------------------------------------- */

  section("B. 发起绑定的地址");

  check(
    "地址是以 / 开头的站内路径（站外地址会让 window.location.assign 跳走）",
    FEDERATION_LOGIN_PATH.startsWith("/") &&
      !FEDERATION_LOGIN_PATH.startsWith("//"),
    FEDERATION_LOGIN_PATH,
  );

  /*
    真正值钱的一条：这个字符串**指向一个真的文件**。
    它一旦与目录名脱节（有人挪了 route.ts、或者改名），按钮点下去就是 404 ——
    而界面上完全看不出来。源码里再写一遍字面量是没办法的事：要在磁盘上找它，
    就得知道它叫什么。
  */
  const routeFile = `${ROOT}src/app${FEDERATION_LOGIN_PATH}/route.ts`;
  check(
    `${FEDERATION_LOGIN_PATH}/route.ts 真的在磁盘上`,
    existsSync(routeFile),
    routeFile,
  );

  check(
    "探针自己也别抄错：常量确实是那个地址",
    FEDERATION_LOGIN_PATH === "/api/identity/federation/login",
    FEDERATION_LOGIN_PATH,
  );

  /* ---- C. 弹窗是不可关闭的 -------------------------------------------- */

  section("C. 弹窗是不可关闭的");

  check("文案不是空的", BINDING_PROMPT_COPY.length > 0);
  check(
    "文案就是站主给的那一句（一字不改）",
    BINDING_PROMPT_COPY ===
      "本站已开启统一身份中心，为确保账号安全，请将你的账号绑定到统一身份中心",
    BINDING_PROMPT_COPY,
  );

  /*
    ⚠️ 这一条是**读源码**，不是跑代码 —— 因为没有别的办法。

    `dismissable` 缺省是 `true`，所以「忘了传」与「传了 true」在运行时是同一个
    结果：弹窗照常能被 Esc 关掉，而站主要的那条需求**静默失效**。类型系统帮不上
    忙（它是个可选布尔），所以只能在这里钉住这个字面量。
  */
  const componentSource = stripComments(
    readSource("src/components/identity/binding-prompt.tsx"),
  );

  check(
    "组件确实传了 `dismissable: false`",
    /dismissable:\s*false/.test(componentSource),
  );
  check(
    "没有哪一处又把它打开（`dismissable: true`）",
    !/dismissable:\s*true/.test(componentSource),
  );
  check(
    "「取消」走的是 onSecondary（`dismissable: false` 会把默认取消按钮撤掉）",
    /onSecondary:/.test(componentSource),
  );

  /*
    去绑定的那一条**必须整页跳**：那个地址是一个 route handler，它自己再 302 到站外，
    而 `router.push` 会去取一份 RSC 载荷 —— 那个端点给不出来。
    反过来，站内的目的地**不该**用 `window.location.assign`（会白重载一次整页，
    而且 Next 自己的 lint 规则也会拦）。
  */
  check(
    "去绑定那一条走整页跳转",
    /window\.location\.assign\(\s*FEDERATION_LOGIN_PATH\s*\)/.test(componentSource),
  );
  check(
    "没有拿 window.location.assign 跳站内的字面量地址",
    !/window\.location\.assign\(\s*["'`]/.test(componentSource),
  );

  /*
    「只在他登录后弹一次」靠的是把 `space_fresh_login` 那枚一次性 Cookie 销掉。

    ⚠️ **销必须在弹之前**：反过来的话有一个说不清的窗口 —— 刷新正好落在两次渲染
    之间时，弹窗会再弹一次。所以这里比的是两个调用在源码里的**先后**，不是「有没有」。
  */
  const consumeAt = componentSource.indexOf("consumeFreshLoginAction()");
  const openAt = componentSource.indexOf("modal.open(");
  check("组件调了 consumeFreshLoginAction", consumeAt >= 0);
  check(
    "销那枚信号发生在弹之前（不是弹完再销）",
    consumeAt >= 0 && openAt >= 0 && consumeAt < openAt,
    `consume=${consumeAt} open=${openAt}`,
  );

  /* ---- D. 挂在哪两个布局里 -------------------------------------------- */

  section("D. 挂载点");

  const gateSource = stripComments(
    readSource("src/components/identity/binding-gate.tsx"),
  );
  check(
    "服务端那一半确实先问「是不是刚登录」",
    /hasFreshLogin\(\)/.test(gateSource),
  );

  /*
    ⚠️ 两条都要挂。只挂前台的话，一个到期未绑定的用户从后台正常进出、而前台拦着 ——
    那比完全不拦更让人费解（`spec.md`「四」专门提醒过这个范围差别）。
  */
  check(
    "src/app/dashboard/layout.tsx 里挂了 <BindingGate />",
    /<BindingGate\s*\/>/.test(stripComments(readSource("src/app/dashboard/layout.tsx"))),
  );

  /*
    ── 前台这一条钉的是**链路**，不是某个文件的路径 ────────────────────────
    原先这里写的是「`src/app/(site)/layout.tsx` 里有 `<BindingGate />`」。
    那在写下时是真的，但它**钉的是一个会搬的位置** —— 2026-09-15 的
    `fb689c6`（搜索页改成搜索引擎的形态）把绑定弹窗从 `(site)/layout.tsx`
    挪进了 `SiteShell`，为的是让**搜索页那一组也拿到它**（`(search)` 用的是
    `SiteShell chrome={false}`，它此前绕过了这道关）。

    于是断言红了，而**代码是对的** —— 红的是「位置变了」这件事，
    不是「没挂上」。放宽成「随便哪个文件里有就行」是错的解法：那等于不再
    检查这条链路。钉成链路才对，而且比原来更严 —— 现在三处缺一不可：

      两个前台布局 -> 都渲染 SiteShell -> SiteShell 渲染 BindingGate

    ⚠️ 少任何一环，前台就整片没有绑定弹窗，而**页面照常渲染、不报任何错**。
    这正是这个探针存在的理由。
  */
  const shellSource = stripComments(readSource("src/components/site-shell.tsx"));

  check(
    "src/components/site-shell.tsx 里挂了 <BindingGate />（前台两个组共用它）",
    /<BindingGate\s*\/>/.test(shellSource),
  );

  for (const layout of ["src/app/(site)/layout.tsx", "src/app/(search)/layout.tsx"]) {
    check(
      `${layout} 渲染了 <SiteShell（否则上面那一环接不上）`,
      /<SiteShell[\s>]/.test(stripComments(readSource(layout))),
    );
  }

  /*
    ⚠️ 而**根布局不该挂**。它刻意不碰 `cookies()`（注释里写着是为了保住「页面照旧
    可以静态生成」），而这个组件要读 Cookie。

    📌 **断言只写到「没挂」为止，不写它的后果。** 我第一版的标签是「挂了会让全站
    失去静态生成」—— 那一句**没验过**：实测下来全站每个路由今天本来就都是 `ƒ`，
    一个静态页都没有，所以那个后果**从构建输出上观察不到**。没有实测支撑的结论不该
    写成断言标签。这里钉的是「有没有挂」，那是确凿的。
  */
  check(
    "根布局**没有**挂（那里刻意不读 Cookie）",
    !/<BindingGate\s*\/>/.test(stripComments(readSource("src/app/layout.tsx"))),
  );

  /* ---- 摘要 ----------------------------------------------------------- */

  console.log(
    failures.length === 0
      ? `\n全部通过（${passed} 条）\n`
      : `\n${passed} 条通过，${failures.length} 条失败：\n${failures.map((f) => `  ✗ ${f}`).join("\n")}\n`,
  );

  process.exit(failures.length === 0 ? 0 : 1);
}

/**
 * 去掉注释与字符串里的干扰，只留**真的代码**。
 *
 * ⚠️ 不剥的话，这些断言会被注释绊倒 —— 而且**两个方向都会**：
 * 我在注释里写过「不是 `router.push`」，于是「不含 router.push」那条当场变红；
 * 也写过「`dismissable: false` 会把取消撤掉」，于是「传了 false」那条**假绿**。
 *
 * 同一个坑 `check-identity-boundary.ts` 踩过一次，它的文件头记着根因：
 * 「第一版对未经注释剥离的原始字符串跑正则」。这里用同一个办法。
 */
function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/(^|[^:])\/\/[^\n]*/g, "$1 ");
}

/** 读一个仓库内文件的源码。`existsSync` 先挡一道，免得报错读起来像别的问题。 */
function readSource(relativePath: string): string {
  const full = `${ROOT}${relativePath}`;
  if (!existsSync(full)) {
    failures.push(`读不到 ${relativePath}`);
    console.log(`  ✗ 读不到 ${relativePath}`);
    return "";
  }

  return readFileSync(full, "utf8");
}

main();
