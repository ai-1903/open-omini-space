import type { NavBehavior } from "./chrome";

/**
 * 滚动行为 → 类名。
 *
 * 与 `theme.ts` 是同一类东西：一份纯数据，把设置里的一个枚举值翻译成渲染层能用的
 * 字符串。放在这里而不是写在组件里，是因为**页头横跨服务端与客户端两半** —— 外层
 * 由 `site-nav-behavior.tsx`（客户端，`auto-hide` 要监听滚动方向）渲染，内层容器由
 * `site-header.tsx`（服务端）渲染。两边都要读这份映射，各写一份就会走散。
 */

/**
 * 页头粘住时距离视口顶部多远。
 *
 * 取值不是 `top-0`：未激活提示是一层固定覆盖层（`activation/fixed-banner-slot.tsx`），
 * 压在页头上面一层，并按实测高度公布 `--activation-banner-h`。页头读不到该变量时
 * 回落到 `0px`，与原来的 `top-0` 等价 —— 提示不显示时页头照旧贴顶。
 *
 * 提示本身不占文档流，页头的位置由外壳的 `padding-top` 让出来，两者的取值同源。
 *
 * 三条粘性行为共用一处定义，不要各写一遍：漏掉一处，表现是某一种页头行为下横幅把页头
 * 盖住，而该行为未必是日常在看的一种。
 */
const NAV_STICKY_TOP = "sticky top-[var(--activation-banner-h,0px)] z-50";

/**
 * 外层 `<header>`：它如何留在视口里，以及（非悬浮时）全宽的底色与分隔线。
 *
 * 底色与边框放在外层而不是内层容器上，是因为内层是 `max-w-5xl` 居中的 —— 把
 * `border-b` 挂在那里，分隔线会只在版心那么宽，两侧留出两截空白。
 *
 * 底色不写进本表。取值有两个，顶部一档、吸住一档，由滚动位置决定；定义写在
 * globals.css 的 token 与 [data-nav-surface] 两组规则里，元素上的属性由
 * SiteNavBehavior 给出。
 *
 * 深色下顶部取 transparent、吸住后取 `--card`（`oklch(0.205 0 0)`，比页底亮一档），
 * 参照是 `space.icerya.com` 的导航栏。浅色下两个取值都是纯白，读起来没有切换 ——
 * 颜色切换只在深色下发生。为什么不直接填 `--background`，写在 globals.css 的
 * token 定义处。
 *
 * 类名串里必须保留 `backdrop-blur-xl`：关闭毛玻璃一组回退规则按
 * `[class*="backdrop-blur"]` 子串匹配，改成裸 CSS 的 `backdrop-filter` 会让回退失效。
 */
export const NAV_SHELL_CLASSES: Record<NavBehavior, string> = {
  static: "relative z-50 border-b border-border/60 backdrop-blur-xl",
  sticky: `${NAV_STICKY_TOP} border-b border-border/60 backdrop-blur-xl`,
  // `transition-transform` 是给「下滑收起、上滑出现」的位移用的，由客户端组件加
  // `-translate-y-full` 触发。`motion-reduce` 下取消过渡，改成直接切换。
  "auto-hide": `${NAV_STICKY_TOP} border-b border-border/60 backdrop-blur-xl transition-transform duration-(--duration-slow) ease-standard motion-reduce:transition-none`,
  // 悬浮仍然用 sticky 而不是 fixed。fixed 会让页头脱离文档流，正文第一屏直接钻到
  // 它下面；sticky 保留原本占的高度，只是视觉上浮起来 ——「悬浮」要的是那个样子，
  // 不是那个定位方式。
  //
  // 它没有底色与边框：那两样归内层那张卡片，外层只负责在四周留出空隙。
  floating: `${NAV_STICKY_TOP} px-3 pt-3`,
};

/**
 * 内层容器：在悬浮时变成一张浮起来的卡片。
 *
 * 非悬浮的三种是空串 —— 它们的底色与边框全在外层，内层只负责版心与排布，那部分
 * 类名写在 `site-header.tsx` 里（它对所有行为都一样）。留空而不是省略键，是为了让
 * 这张表是完整的 `Record`：新增一种行为时忘记给内层类名会直接编译报错。
 */
export const NAV_INNER_CLASSES: Record<NavBehavior, string> = {
  static: "",
  sticky: "",
  "auto-hide": "",
  floating:
    "rounded-2xl border border-border/60 shadow-sm backdrop-blur-xl",
};

/**
 * 页头实际占掉的高度。
 *
 * 给全屏区块算「一屏还剩多少」用 —— 首页的全屏海报高度是 `100svh` 减掉这个值，否则
 * 它会连同页头一起超出视口，首屏底部那截永远看不到。
 *
 * 每种行为都要给值，包括不吸顶的 `static`：它虽然会随页面滚走，但**初始**仍然占着
 * 那块位置，首屏该减还是要减。
 *
 * 写死在表里而不是渲染后测量：页头的高度由类名完全决定（`h-14`，悬浮再加 `pt-3`），
 * 测量会引入一个「首帧算错、再渲染一次才对」的状态，而全屏海报正好在首屏 —— 那一帧
 * 的跳动最显眼。
 */
export const NAV_HEIGHTS: Record<NavBehavior, string> = {
  static: "3.5rem",
  sticky: "3.5rem",
  "auto-hide": "3.5rem",
  // 悬浮的 `px-3 pt-3` 里，上下各 0.75rem 的留白也是页头盒子的一部分。
  floating: "4.25rem",
};

/**
 * 二级导航栏的高度。
 *
 * 由文章页与随笔页在页面根节点上公布成 `--subnav-h`：开着是本值，关着是 `0px`。
 * 两个消费者都读该变量 —— 二级导航栏自己的高度，以及文章页右侧固定目录的定位偏移
 * （多算一条导航栏的高度会让目录压在正文上）。
 *
 * 与 `NAV_HEIGHTS` 同一个理由写死而不是测量：高度由类名完全决定（`h-14`）。
 *
 * 公布的位置在页面里，不在 `site-shell.tsx` 里。外壳是布局，客户端导航时 Next 复用
 * 布局的渲染结果，布局读到的路径会停在进入站点时的页面，由此算出的高度是上一页的
 * 答案（列表页算成 `0px`，二级导航栏会塌成两条边框）。页面每次都重新渲染，读到的
 * 路径必是当前页。
 */
export const SUBNAV_HEIGHT = "3.5rem";

/** 二级导航栏会出现在哪几类页面上。将来加页面在此处加。 */
export const SUB_NAV_PAGES = ["article", "essay"] as const;

export type SubNavPage = (typeof SUB_NAV_PAGES)[number];

/**
 * 路径对应哪一类页面。不是该两类详情页就返回 `null`。
 *
 * 只匹配详情页，不含 `/posts` 与 `/essays` 两个列表页 —— 列表页没有「当前篇目」，
 * 二级导航栏在列表页没有内容可放。
 *
 * 本函数必须留在没有 `server-only` 的模块里，因为调用方是客户端组件
 * `site-nav-behavior.tsx`。判据也在该处：一级菜单栏要不要钉成静态，取决于当前页面
 * 有没有二级导航栏，而客户端导航时只有浏览器一侧知道当前路径。
 */
export function subNavPageForPath(pathname: string): SubNavPage | null {
  if (/^\/posts\/[^/]+$/.test(pathname)) return "article";
  if (/^\/essays\/[^/]+$/.test(pathname)) return "essay";

  return null;
}
