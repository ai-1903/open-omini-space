import Link from "next/link";

/**
 * 「继续加载」。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么是**链接**，不是滚到底自动加载，也不是 XHR 追加
 * ══════════════════════════════════════════════════════════════════════════
 *
 * **不做滚到底自动加载。** 列表的下面就是页脚，而「滚到底」这个动作与「我要读更多」
 * 并不是一回事 —— 读者可能只是想看看这页还有没有别的东西。自动加载会在他不打算继续
 * 的时候把页面变长，而变长之后滚动位置还会跳一下。一个明确的按钮把这件事交回给他。
 *
 * **不做客户端 XHR 追加。** 看上去那是最「AJAX」的做法，但它要求卡片在浏览器里渲染，
 * 而瞬息与文章卡片的正文走的是 `react-markdown` + `rehype-sanitize` —— 那条管线现在
 * 只在服务端跑，这正是评论那边写明的取舍（「访客的浏览器不解析 Markdown，标记语言也
 * 不进入客户端的 bundle」）。为了省一次服务端往返把几十 KB 的解析器塞进每个读者的
 * 包里，是拿所有人的流量换一次点击的延迟。
 *
 * 所以这里是**把窗口撑大**：窗口大小在地址栏里（`?limit=N`），点一次长一段，服务端
 * 多渲染几条，前面已经显示的那些不动 —— 读者看到的就是「又接上来一段」。
 * `scroll={false}` 是关键：不加它，Next 的软导航会把页面滚回顶部，而新内容在屏幕外
 * 几千像素处，那才是真正的「不像 AJAX」。
 *
 * ── `remaining` 由调用方数出来，不靠「这一页满没满」 ─────────────────────
 * 用「这一页正好装满」去猜还有没有下一页，在总数恰好是段大小整数倍时会多画一个空按钮。
 * 所以服务层那两个 `...Page()` 函数都带总数 —— 见它们各自的说明。
 */
export function LoadMoreLink({
  href,
  remaining,
  label,
}: {
  href: string;
  /** 还剩多少条。**小于等于 0 时整个组件不渲染。** */
  remaining: number;
  /** 「还有 12 ___」里的那个量词。 */
  label: string;
}) {
  if (remaining <= 0) return null;

  return (
    <div className="mt-10 flex justify-center">
      <Link
        href={href}
        scroll={false}
        className="rounded-full border border-border px-5 py-2 text-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
      >
        继续加载（还有 {remaining} {label}）
      </Link>
    </div>
  );
}
