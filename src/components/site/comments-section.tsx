import { MessageSquareIcon } from "lucide-react";
import Link from "next/link";

import { CommentForm, type CommentFormContext } from "@/components/site/comment-form";
import { CommentItem } from "@/components/site/comment-item";
import { LinkPending } from "@/components/ui/link-pending";
import { ShiftList } from "@/components/ui/shift-list";
import type {
  CommentCopy,
  CommentNode,
  CommentPage,
} from "@/lib/services/comments";

/**
 * 评论区那一整块界面。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么把它从文章页抽出来
 * ══════════════════════════════════════════════════════════════════════════
 * 单条瞬息页也要有评论区，而两者的差别**只有三处**：读哪几条评论、用哪个验证入口、
 * 「加载更多」指向哪里。其余全部一样 —— 标题、悄悄话那一块、表单、空状态、分段加载。
 *
 * 把这一百多行抄一份的话，两份会在第一次改版式时走散，而那种走散的表现是「文章页的
 * 评论区是新的、瞬息页还是旧的」，看起来像那一个页面没人管，不像少了同步。
 *
 * 所以**界面在这里只有一份**，两个调用方各自负责取数与拼 props（`article-comments.tsx`
 * 与 `moment-comments.tsx`）—— 那才是它们真正不同的地方。
 *
 * ── 服务端组件，全部在服务端渲染 ────────────────────────────────────────
 * 只有表单与回复框是客户端组件（它们有状态）。评论列表本身不需要客户端状态，所以它在
 * 服务端渲染成 HTML 送出 —— 访客的浏览器不解析 Markdown，标记语言也不进入客户端的
 * bundle。
 */
export function CommentsSection({
  context,
  copy,
  enabled,
  canPost,
  whispers,
  page,
  visibleCount,
  moreHref,
}: {
  context: CommentFormContext;
  copy: CommentCopy;
  /** 评论功能的总开关。关掉时仍然显示已写下的那些。 */
  enabled: boolean;
  /** 现在这个人能不能发 —— 与 `enabled` 不是一回事，见调用方那段。 */
  canPost: boolean;
  whispers: CommentNode[];
  page: CommentPage;
  /** 标题上那个数字：**这个读者**能看到的条数（含回复）。 */
  visibleCount: number;
  /** 还有更多却没给地址时，不渲染那个按钮。 */
  moreHref: string | null;
}) {
  const remaining = Math.max(0, page.total - page.roots.length);

  return (
    /*
      评论区**至少占 88% 屏高**。

      ── 为什么一个内容的容器要保证最小高度 ──────────────────────────────────
      因为它在页面上是最后一块，而正文的长度与它无关。一篇短文下面只挂一条评论时，
      整块区域会缩成两行高，然后下面是一片空白 —— 读者看到的是「页面结束了」，而不是
      「这里还可以说话」。撑开之后，评论区成为页面结束前的一个**区域**，输入框落在视野
      内，而不是被挤在正文末尾的一个角落里。

      `dvh` 而不是 `vh`：移动端浏览器地址栏收起/展开时 `vh` 不变，于是 88vh 在地址栏
      展开的那一刻会超过可视高度，把输入框顶出去。`dvh` 跟着可视高度走。
    */
    /*
      锚点不写在本组件上，由各调用方加在外层 —— 理由写在 article-comments.tsx。

      判据一句话：锚点要落在总是渲染的一层。文章页与随笔页把评论区包在 Lazy 里，而
      Lazy 是「进入视口之前孩子根本不挂载」，所以锚点留在本组件上时，二级导航的评论
      入口在读者滚到之前拿到的是 null，点了没有任何反应。
    */
    <section className="mt-16 flex min-h-[88dvh] flex-col">
      <h2 className="flex items-center gap-2 text-lg font-semibold tracking-tight">
        <MessageSquareIcon className="size-4 text-muted-foreground" aria-hidden />
        {copy.title}
        {visibleCount > 0 ? (
          <span className="text-sm font-normal text-muted-foreground">
            {visibleCount}
          </span>
        ) : null}
      </h2>

      {/*
        悄悄话单独成区，不与公开讨论混排。

        这是刻意的：悄悄话是**另一条对话**，不是公开讨论里的一条回复。混在列表里会让人
        以为它和周围的公开评论是一回事，而它恰恰是「不能让别人看见」的那一类 —— 一旦
        排在一起，读者会顺着往下读，读到一半才发现这段不该给别人看。
      */}
      {whispers.length > 0 ? (
        <div className="mt-6 rounded-2xl border border-dashed border-border/70 bg-muted/20 p-4">
          <h3 className="text-sm font-medium">悄悄话</h3>
          <p className="mt-0.5 mb-3 text-xs text-muted-foreground">
            只有你与站长能看到这一段。
          </p>
          <ul className="space-y-4">
            {whispers.map((thread) => (
              <CommentItem key={thread.id} node={thread} context={context} />
            ))}
          </ul>
        </div>
      ) : null}

      <div className="mt-6">
        {!enabled ? (
          <p className="rounded-xl border border-border/60 bg-muted/30 px-4 py-3 text-sm text-muted-foreground">
            {copy.closedText}
          </p>
        ) : canPost ? (
          <CommentForm context={context} variant="top" />
        ) : (
          /*
            未登录 + 站点关掉了匿名评论。这里说清楚该怎么办，而不是渲染一个提交必然失败的
            表单 —— 那会让人写完之后才被拒绝。
          */
          <p className="rounded-xl border border-border/60 bg-muted/30 px-4 py-3 text-sm text-muted-foreground">
            本站已关闭匿名评论，请先登录后再发表。
          </p>
        )}
      </div>

      <div className="mt-8 flex flex-1 flex-col">
        {page.roots.length === 0 ? (
          /*
            一条评论都没有时，把提示放在这块区域的**正中**：一个大图标加一行居中的话。

            而不是「一行小字贴在左上角」—— 那是列表为空时的默认长相，它读起来像「这里本来
            有东西、只是没加载出来」。居中的大图标是一个明确的**空状态**：这块地方就是给
            说话的，现在还没人开口。

            `flex-1` 让这个容器吃掉上面那些内容（标题、悄悄话、表单）之外的全部剩余高度，
            所以「居中」是相对于**评论区剩下的那块空间**，而不是相对于整个页面。
          */
          <div className="flex flex-1 flex-col items-center justify-center gap-3 py-12 text-center">
            <MessageSquareIcon
              className="size-12 text-muted-foreground/35"
              strokeWidth={1.25}
              aria-hidden
            />
            <p className="text-sm text-muted-foreground">{copy.emptyText}</p>
          </div>
        ) : (
          /*
            用 ShiftList 而不是裸 `<ul>`：自己发一条评论之后，它下面那些条要**滑下去**，
            而不是瞬移。评论走的是服务端 action + revalidatePath，插入发生在 RSC 数据
            到达、重新渲染的那一帧 —— 这正是 FLIP 要处理的场景（见 ui/shift-list.tsx）。
          */
          <ShiftList
            className="space-y-6"
            items={page.roots.map((root) => ({
              key: root.id,
              node: <CommentItem node={root} context={context} />,
            }))}
          />
        )}
      </div>

      {/*
        分段加载：先只渲染前面一段（设置里那个数，出厂 10 条），其余的点「加载更多」。

        ── 为什么是链接而不是自动加载 ──────────────────────────────────────────
        自动加载（滚到底就取下一段）在这里是**错**的：评论区的下面就是页脚，而「滚到底」
        这个动作与「我要读更多评论」并不是一回事 —— 读者可能只是想看看这页还有没有别的
        东西。自动加载会让页面在他不想继续读的时候自己变长，而变长之后滚动位置还会跳。
        一个明确的按钮把这件事交回给读者。

        `scroll={false}`：不加它，Next 的软导航会把页面滚回顶部 —— 点「加载更多」之后
        读者会发现自己被扔回了文章开头，而新加载的评论在屏幕外几千像素处。这是这个按钮
        唯一真正需要交代给路由的一件小事。
      */}
      {remaining > 0 && moreHref ? (
        <div className="mt-8 flex justify-center">
          <Link
            href={moreHref}
            scroll={false}
            className="inline-flex items-center gap-1.5 rounded-full border border-border px-4 py-1.5 text-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            {/*
              软导航期间转圈。`scroll={false}` 保证了位置不跳，但代价是点下去之后
              屏幕**完全没有变化** —— 直到新内容出现才动。`LinkPending` 补上那段空白。
            */}
            <LinkPending />
            加载更多评论（还有 {remaining} 条）
          </Link>
        </div>
      ) : null}
    </section>
  );
}
