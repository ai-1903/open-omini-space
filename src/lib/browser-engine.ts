/**
 * 渲染引擎的粗判，只用来给少数几处样式分流。
 *
 * 为什么需要：@supports 分不开 Chrome 与 Safari。
 * 菜单栏一层随滚动变化的底色，在 Chrome 上出过一次「算得对、画不对」的故障：
 * 元素被合成之后停在旧颜色上，回到顶部也不再变回来，而 `getComputedStyle` 报的
 * 值一直正确。同一条规则在 Safari 上正常。
 *
 * 滚动时间线（`animation-timeline: scroll()`）是该层里唯一由合成器驱动的机制，
 * 两个浏览器都支持，所以 `@supports` 无从分辨，必须按引擎分流：WebKit 保留滚动
 * 时间线，其余引擎改由滚动阈值加 CSS 过渡完成同一件事。
 *
 * 代价是两条路径并存。改该层的观感时，`globals.css` 里按 `[data-engine]` 分的
 * 两支都要看。
 *
 * 判据为什么是 UA：
 * 服务端渲染时要先定下来，写进 `<html>` 的属性，CSS 才好在首帧就选中正确的分支；
 * 放到客户端去测会有一帧用错分支。服务端能拿到的只有请求头。
 *
 * 只区分 WebKit 与其余引擎，不在 Blink 与 Gecko 之间再分 —— 两者在该处走同一
 * 条路径，多分一档只是多一个会过期的名字。
 */

export type BrowserEngine = "webkit" | "other";

/**
 * 按 User-Agent 粗判引擎。
 *
 * 顺序不能改。Chrome 的 UA 里同时含有 `Chrome/` 与 `Safari/`，先判 `Safari/`
 * 会把所有 Chromium 系浏览器都认成 WebKit，是此类判断最常踩的一次。
 *
 * iOS 与 iPadOS 上，任何浏览器都用系统给的 WebKit，Chrome 也不例外。所以该两类
 * 设备先拦下来，不看后面写了什么。
 *
 * 认不出来时归 `other`，也就是走不依赖合成器的一支。判错的方向偏向更稳的一边。
 */

export function browserEngine(userAgent: string | null): BrowserEngine {
  if (!userAgent) return "other";

  if (/iPad|iPhone|iPod/.test(userAgent)) return "webkit";
  if (/Firefox\//.test(userAgent)) return "other";
  if (/Chrome\/|Chromium\/|Edg\//.test(userAgent)) return "other";
  if (/Safari\//.test(userAgent)) return "webkit";

  return "other";
}
