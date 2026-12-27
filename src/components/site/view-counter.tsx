"use client";

import { EyeIcon } from "lucide-react";
import * as React from "react";

import { recordArticleViewAction } from "@/lib/actions/views";

/**
 * 文章页的观看计数。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么计数发生在浏览器里，而不是服务端渲染时
 * ══════════════════════════════════════════════════════════════════════════
 * 「打开一次算一次观看」看着像是渲染时 +1 就能解决的事，但它会数错，而且错得很安静：
 *
 *   - 文章页的详情数据由 `get(ARTICLE, slug)` 取；它在 `generateMetadata` 与页面体
 *     里各调一次（外面包了 `cache()`，只查一次库），但那仍然是**一次渲染**。
 *   - `/posts` 与首页列表里的 `<Link>` 是普通链接，Next 默认会**预取**视口内的路由。
 *     于是有人只是打开列表页，服务端就已经把每一篇文章渲染了一遍。
 *
 * 这两件事都会在没有任何读者的情况下让计数上涨。挂在浏览器上就不会：只有真的有人
 * 在浏览器里把它渲染出来了，才会有这一次请求。
 *
 * ── 显示的数字怎么来的 ──────────────────────────────────────────────────
 * `initial` 是服务端渲染时读到的值，也是首屏 HTML 里的值 —— 水合时两边一致，不会有
 * 水合不匹配。挂载之后发一次请求，拿服务端返回的**自增后**总数回写，于是读者看到自己
 * 这一次被算进去了。
 *
 * 服务端返回总数而不是让前端自己 +1：并发时两个读者各自 +1 会得到同样的数字，
 * 而总数只有一个正确答案。
 */
export function ViewCounter({
  slug,
  initial,
}: {
  slug: string;
  initial: number;
}) {
  const [views, setViews] = React.useState(initial);

  /*
    记的是「已经为哪个 slug 发过」，而不是一个布尔值。

    布尔值会漏掉一种情况：从这个组件被复用的那一刻起，客户端导航到另一篇文章时
    `slug` 变了、而 ref 还保留着 —— 新文章一次都不会被计数。

    它同时解决开发模式下 React 严格模式的重复执行（effect 跑 setup → cleanup →
    setup 两遍），因为两遍的 slug 相同，第二遍直接返回。
  */
  const sentFor = React.useRef<string | null>(null);

  React.useEffect(() => {
    if (sentFor.current === slug) return;
    sentFor.current = slug;

    void recordArticleViewAction(slug).then((result) => {
      if (result.ok) setViews(result.data.views);
      /*
        失败时安静保留服务端渲染的那个数字。访客看文章这件事不该因为一个计数没记上
        而被打断 —— 不弹 toast，也不把界面上已有的数字抹掉。
      */
    });
  }, [slug]);

  return (
    <span className="inline-flex items-center gap-1">
      <EyeIcon className="size-3.5" aria-hidden />
      {views}
    </span>
  );
}
