import { PageNotFound } from "@/components/site/page-not-found";

/**
 * 公开站点内部的 404。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  这个文件存在的全部理由：**页头页脚在这里只能渲染一次**
 * ══════════════════════════════════════════════════════════════════════════
 * 在它出现之前，`(site)` 组内的 `notFound()` 会冒泡到根 `app/not-found.tsx`，而那个
 * 文件自带页头页脚 —— 但请求**已经**经过了 `(site)/layout.tsx`，于是屏幕上出现两套。
 *
 * 会走到这里的地址有：
 *
 *   `/posts/<不存在或仍是草稿的 slug>`   ← 站主最早撞上的就是这一条
 *   `/trice/<不存在或未发布的 id>`
 *   `/categories/<不存在的 slug>`
 *
 * 所以下面的内容里**没有** `<SiteHeader />` 与 `<SiteFooter />` —— 它们是
 * `(site)/layout.tsx` 的职责，不是这个文件的。加回来就会重现那个 bug。
 *
 * 组外的 404（`/dashboard/xxx` 之类）仍然归根 `app/not-found.tsx`，那里必须自带外壳，
 * 因为 root layout 不提供。两处相反，判据是同一条：**外壳由所在位置的 layout 决定。**
 */
export default function SiteNotFound() {
  return <PageNotFound />;
}
