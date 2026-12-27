/**
 * 链接卡片 —— 一块**独立**的东西，文章以后复用同一套。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  站主定的形态
 * ══════════════════════════════════════════════════════════════════════════
 *  · 卡片**不入库**，由正文里单独成行的地址推导（`extract.ts`）
 *  · 抓到站点标题、SEO 描述、站点图标、og:image（`fetch.ts`）
 *  · 结果缓存下来（`fetch.ts` 里那个带 TTL 的 Map）
 *  · **客户端按需取**，不进服务端渲染 —— 于是页面不必等一个外站
 *  · 解耦成独立模块，文章以后用同一套
 *
 * ── 为什么这个出口**不**导出 `fetch.ts` ─────────────────────────────────
 * `fetch.ts` 带 `import "server-only"`，它做的是「服务器去访问任意外站」。把这样一个
 * 函数从这个出口漏出去，就等于保证它迟早会被某个客户端组件 import 进来 —— 而 `server-only`
 * 会在那一刻报错，报错信息指向的却是这个 barrel 文件，不是那个真正写错的地方。
 *
 * 所以服务端用的人直接写 `@/lib/link-card/fetch`。多打一段路径，换来的是**错误发生在
 * 写错的那一行**。
 *
 * ── 这个出口导出的是「两边都能用」的那部分 ──────────────────────────────
 * 纯字符串处理（`extract`）与纯地址判断（`target`）。渲染那一侧要用前者的判定来决定
 * 「正文里哪几行要变成卡片」，而它同时跑在服务端与客户端 —— 判定只有一份，两边才不会
 * 对同一段正文给出不同答案。
 */

export {
  extractStandaloneUrls,
  hastTextOf,
  isolateStandaloneUrls,
  linkCardUrlFor,
  linkCardUrlOfHref,
  standaloneUrl,
  type ExtractedBody,
} from "@/lib/link-card/extract";
export { isFetchableTarget, isPublicAddress } from "@/lib/link-card/target";
export type { LinkCard } from "@/lib/link-card/types";
