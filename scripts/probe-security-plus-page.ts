/**
 * 「数据库需要更新」引导页：形态与接线（只读源码文本，不连库）。
 *
 * 用户 2026-10-15 把本页的形态说得很窄：一句「数据库需要更新」加一颗按钮，不要副标题、
 * 不要第二颗按钮、连取消与返回都不要。而「少即是正确」的要求，类型检查守不住：多写
 * 一段说明、多加一颗按钮，构建照过、页面照开。所以下面按五组判据钉住。
 *
 * 判据
 *   一、只有一颗按钮，无副标题
 *     1. 组件里 `<button` 只出现一次，无第二个交互控件（`<a` / `<Button`）
 *     2. `<h1` 只出现一次，文案是「数据库需要更新」
 *     3. JSX 文字与中文字符串只允许四句：标题、按钮两态、失败一句
 *   二、失败就地重按
 *     4. 失败分支先 `setProblem(...)` 再 `return`，`window.location.assign` 在失败句之后
 *     5. 按钮的 disabled 只看 pending（失败之后仍可按）
 *   三、成功整页跳转
 *     6. 用 `window.location.assign(`；组件里不出现 `useRouter` / `router.push`
 *   四、视觉与解锁页同族
 *     7. `bg-zinc-900` 加 `text-white` 加 `min-h-dvh` 加居中
 *   五、路由与注册
 *     8. 页面在 `src/app/butterlock/security-plus/page.tsx`；`site-routes.ts` 里注册为
 *        `private`，注释写明为什么不算秘密
 *   六、凭据守卫与接线
 *     9. 页面在服务端调 `hasMigrationGrant()`；无凭据时跳解锁页，而不是 `/dashboard`
 *    10. 组件静态导入动作（无动态导入、无形状守卫）
 *
 * 判红方式（照做一次即可）
 *   复制出第二颗按钮，1 必须红；
 *   在标题下面加一段说明文字，3 必须红；
 *   把 `window.location.assign` 换成 `router.push`，6 必须红；
 *   把服务端守卫整段删掉，9 必须红；
 *   把守卫里的目标改成 `/dashboard`，9 必须红。
 */
import { readFileSync } from "node:fs";

const PAGE_FILE = "src/app/butterlock/security-plus/page.tsx";
const GATE_FILE = "src/components/security/security-plus-gate.tsx";
const ROUTES_FILE = "src/lib/site-routes.ts";
const ROUTE = "/butterlock/security-plus";

/** 本页允许出现的全部静态文字。多一句就红：判据就是下面列出的几句。 */
const ALLOWED_COPY = [
  "数据库需要更新",
  "请稍候…",
  "开始更新",
  "更新未完成，请重试。",
];

let total = 0;
let bad = 0;

function check(label: string, pass: boolean, detail = "") {
  total += 1;
  if (!pass) bad += 1;
  console.log(`  ${pass ? "✓" : "✗"} ${label}${pass || detail === "" ? "" : `  ${detail}`}`);
}

function source(file: string): string {
  try {
    return readFileSync(file, "utf8");
  } catch (error) {
    console.error(`[前置条件不满足] 读不到 ${file}：${(error as Error).message}`);
    console.error("退出码 2（未执行）。");
    process.exit(2);
  }
}

/** 剥掉注释：注释里写一句同名的话不该撑住任何判据。 */
function withoutComments(value: string): string {
  return value.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
}

function count(value: string, needle: string): number {
  return value.split(needle).length - 1;
}

const page = source(PAGE_FILE);
const gate = withoutComments(source(GATE_FILE));
const routes = source(ROUTES_FILE);

/* 一、只有一颗按钮，无副标题 */

console.log("一、只有一颗按钮，无副标题");

check(`button 只出现一次（${count(gate, "<button")} 处）`, count(gate, "<button") === 1);
check("无第二个交互控件（无链接、无其他按钮组件）", !/<a\s|<Button\b/.test(gate));
check(`h1 只出现一次（${count(gate, "<h1")} 处）`, count(gate, "<h1") === 1);
check("标题文案是「数据库需要更新」", gate.includes("数据库需要更新"));

/*
  静态文字台账：JSX 文字节点加含中文的字符串字面量。副标题就是一段新的 JSX 文字，
  所以会让下面一条红 —— 「不要副标题」只有一种能自动判的形态。
*/
const jsxText = [...gate.matchAll(/>([^<>{}]*[\u4e00-\u9fff][^<>{}]*)</g)].map((match) =>
  match[1].trim(),
);
/*
  字符串一侧收紧两处，否则会把属性之间的整段 JSX 当成「一句文案」：开引号前面必须是
  = ( : , { > 或空白，且内容不含换行。宽松版会把 className 的收尾引号到下一个属性
  引号之间的一段算成第 5 句，判据于是误红。
*/
const stringCopy = [
  ...gate.matchAll(/(?<=[\s=(:,{>])"([^"\n]*[\u4e00-\u9fff][^"\n]*)"/g),
].map((match) => match[1]);
const copy = [...jsxText, ...stringCopy];
const extra = copy.filter((text) => !ALLOWED_COPY.includes(text));

check(
  `静态文字只允许以下四句（实际 ${copy.length} 句）`,
  extra.length === 0,
  extra.join(" / "),
);
check(
  "四句都出现（标题、按钮两态、失败一句）",
  ALLOWED_COPY.every((text) => copy.includes(text)),
  ALLOWED_COPY.filter((text) => !copy.includes(text)).join(" / "),
);

/* 二、失败就地重按 */

console.log("\n二、失败就地重按");

const failAt = gate.indexOf("更新未完成，请重试。");
const assignAt = gate.indexOf("window.location.assign(");

check("失败句在组件里", failAt >= 0);
check("成功跳转在失败分支之后", assignAt > failAt, `失败在 ${failAt}，跳转在 ${assignAt}`);
check(
  "失败分支在 setProblem 之后立即 return",
  /setProblem\([^)]*\);\s*return;/.test(gate.replace(/\s+/g, " ")),
);
check(
  "按钮 disabled 只看 pending",
  /disabled=\{pending\}/.test(gate) && !/disabled=\{[^}]*problem/.test(gate),
);

/* 三、成功整页跳转 */

console.log("\n三、成功整页跳转");

check("用 window.location.assign", assignAt >= 0);
check("无客户端路由跳转", !/useRouter|router\.(push|replace)/.test(gate));

/* 四、视觉与解锁页同族 */

console.log("\n四、视觉与解锁页同族");

check(
  "深灰底白字、满高居中",
  gate.includes("bg-zinc-900") &&
    gate.includes("text-white") &&
    gate.includes("min-h-dvh") &&
    gate.includes("items-center") &&
    gate.includes("justify-center"),
);

/* 五、路由与注册 */

console.log("\n五、路由与注册");

check("页面文件在契约给的地址下", page.includes("SecurityPlusGate"));

const routeEntry = new RegExp(`"${ROUTE.replace("/", "\\/")}":\\s*"private"`).test(routes);
check(`site-routes 注册为 private`, routeEntry);

const routeComment = routes.slice(
  Math.max(0, routes.indexOf(`"${ROUTE}"`) - 400),
  routes.indexOf(`"${ROUTE}"`),
);
check(
  "注册行上方写清了为什么不算秘密",
  routeComment.includes("不算秘密"),
  routeComment.replace(/\s+/g, " ").slice(-60),
);

/* 六、凭据守卫与接线 */

console.log("\n六、凭据守卫与接线");

const unlockRedirect = /redirect\(`\/dashboard\/butterflyLock\/\$\{await ensureUnlockPath\(\)\}`\)/;

check("页面在服务端判凭据（hasMigrationGrant）", page.includes("hasMigrationGrant()"));
check("无凭据时跳解锁页", unlockRedirect.test(page));

/*
  2026-10-17 事故后新增：授权按保护级别分岔，交互不变。

  标准保护下不存在解锁 —— 凭据永远发不出来。若页面照样把人送去解锁页，站主会看到
  「本站当前不是锁定状态，不需要解锁」，而更新页按钮永远无法触发。故断言：解锁页
  重定向受 `migrationRequiresUnlock()` 约束，标准保护分支退回管理员会话
  （`requireEditor`），未登录才回后台去登录。
*/
const modeAt = page.indexOf("migrationRequiresUnlock()");
const unlockAt = page.indexOf("/dashboard/butterflyLock/");
check("页面先问保护级别，再决定要不要解锁页", modeAt >= 0 && unlockAt > modeAt, `mode=${modeAt} unlock=${unlockAt}`);
check("标准保护下退回管理员会话（requireEditor）", page.includes('requireEditor("admin")'));
check(
  "跳 /dashboard 只出现在标准保护分支（未登录去登录，不打转）",
  modeAt >= 0 &&
    (page.match(/redirect\("\/dashboard"\)/g) ?? []).length === 1 &&
    page.indexOf('redirect("/dashboard")') > page.indexOf('requireEditor("admin")'),
  (page.match(/redirect\([^)]*\)/g) ?? []).join(" / "),
);
check(
  "组件静态导入动作（无动态导入、无形状守卫）",
  gate.includes('import { migratePendingEncryptionAction } from "@/lib/actions/butterfly-lock";') &&
    !gate.includes("await import(") &&
    !gate.includes("MigrationAction"),
);

console.log(`\n共 ${total} 项断言，${bad} 项不过。\n`);

if (bad > 0) process.exitCode = 1;
