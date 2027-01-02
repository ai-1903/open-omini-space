import { customAssetManifest } from "@/lib/services/custom-assets";
import type { ReactNode } from "react";

import { SiteShell } from "@/components/site-shell";

/*
  搜索页专属的两条动效。引在这一层，所以它只在这个路由组里生效 ——
  理由写在那个文件的开头（为什么不放进公共的 `src/styles/motion.css`）。
*/
import "./search-motion.css";

/**
 * 搜索的路由组。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它存在的唯一理由是页头页脚
 * ══════════════════════════════════════════════════════════════════════════
 * `/search` 要的是搜索引擎那种形态：首页上没有导航栏，结果页上的头部是「站点图标 +
 * 缩小的搜索框」而不是常规页头。而**布局是唯一能决定「这个子树有没有常规外壳」的地方**
 * —— 页面自己拿不掉父布局已经渲染出来的东西。
 *
 * 路由组带圆括号，在 URL 上不占任何一段：地址仍然是 `/search`。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 它不代表搜索页绕开了那些关卡
 * ══════════════════════════════════════════════════════════════════════════
 * 蝴蝶锁、维护模式、绑定缓冲、实时通知都在 `SiteShell` 里，与 `(site)` 那一组是同一份
 * 代码。`chrome` 这一个开关管的**只有页头页脚那两个组件** —— 维护模式下搜索页照旧被
 * 拦住，锁定的时候照旧 401。
 *
 * 这也是为什么两组共用 `SiteShell` 而不是各写一份布局：那几道关卡的顺序与理由都很长，
 * 抄第二份就意味着某天只改了一处。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  页脚呢
 * ══════════════════════════════════════════════════════════════════════════
 * 管理员要的是「首页两样都没有、结果页保留页脚」。这个区别**由页面自己决定** ——
 * 结果页在它自己的 `<main>` 之后渲染一个 `<SiteFooter />`（见 `search/page.tsx`）。
 *
 * 放在这里做不到：布局读不到 `?q`，而「有没有在搜索」正是那个查询串决定的。
 */
export default async function SearchLayout({
  children,
}: {
  children: ReactNode;
}) {
  const assets = await customAssetManifest();
  return (
    <>
      <SiteShell chrome={false}>{children}</SiteShell>
      {assets.css && <link rel="stylesheet" href={`/api/custom-assets/css?v=${assets.version}`} />}
      {assets.js && <script defer src={`/api/custom-assets/js?v=${assets.version}`} />}
    </>
  );
}
