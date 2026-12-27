import { SiteFooter } from "@/components/site-footer";
import { SiteHeader } from "@/components/site-header";
import { PageNotFound } from "@/components/site/page-not-found";

/**
 * 根层级的 404 —— 服务**不经过 `(site)` 路由组**的那些地址。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 这里必须自带页头页脚，而 `(site)/not-found.tsx` 里**不能**带。
 *     两个文件在这一点上正好相反，理由是同一句话：
 *     **404 的外壳由它所在位置的 layout 决定。**
 * ══════════════════════════════════════════════════════════════════════════
 *
 *   - 这个文件在 `app/` 下，最近的 layout 是 `app/layout.tsx`，而它只管 `<html>`
 *     与两个 Provider —— 页头页脚不在里面。所以要自己补，否则 `/dashboard/xxx`
 *     这种不存在的地址会渲染成一个没有页头的裸页面。
 *   - `(site)` 组内的 404 由 `(site)/layout.tsx` 罩着，那一层**已经**渲染过页头
 *     页脚了。在那里再补一次，屏幕上就会出现两套。
 *
 * ── 这里原来那段注释漏了一半（2026-09-12 修） ───────────────────────────
 * 上一版只有这一个文件，它自带页头页脚，注释论证「这是结构要求的，不是漏改」——
 * 理由是 `(site)` 之外的路由不经过 `(site)/layout.tsx`。
 *
 * 那个理由没错，但只覆盖了「未匹配的地址」。它漏掉了**「`(site)` 组内的页面自己调
 * `notFound()`」**——`/posts/<不存在或仍是草稿的 slug>`、`/trice/<id>`、
 * `/categories/<slug>` 都是这样：请求**会**经过 `(site)/layout.tsx`，于是页头页脚被
 * 渲染两次。而那恰好是访客最容易撞上的一种 404。
 *
 * 现在按位置分成两个文件，页面内容（`PageNotFound`）仍然只有一份。
 */
export default function NotFound() {
  return (
    <>
      <SiteHeader />
      <PageNotFound />
      <SiteFooter />
    </>
  );
}
