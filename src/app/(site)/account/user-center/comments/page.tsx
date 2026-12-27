import type { Metadata } from "next";

import { AccountSignInGate } from "@/components/account/account-sign-in-gate";
import {
  MyCommentsPanel,
  type MyCommentItem,
} from "@/components/account/my-comments-panel";
import { requireUser } from "@/lib/auth/guard";
import { listMyComments, type MyCommentRow } from "@/lib/services/comments";

/**
 * 评论管理 —— 用户中心里的一项，排在账户设置**上面**。
 *
 * ⚠️ 地址里没有 uid，与用户中心其余页同一条：**没有地方可以填别人的编号**，
 * 所以「只能看自己的」不靠一层鉴权去挡。
 *
 * 该页与账户主页的一块不是同一个函数，而且两边规则必须不同：
 * 本页走 listMyComments（本人全见，含被作者自己藏起来的条目，并且带一个放回去的入口）；
 * 账户主页的一块走 listPublicCommentsByUser（只出公开可读的）。
 *
 * 此处原先写着用的是同一个函数、差别只在本页多列几行。该说法是错的，而且是危险的一类
 * 错误：照该说法去合并两个函数，等于让公开主页读一份本人全见的取数，
 * 于是悄悄话和被作者藏起来的评论会一起露出去。判据是读的人是谁，不是形状差不多。
 */
export const metadata: Metadata = { title: "评论管理 · 用户中心" };

/**
 * 一条评论的出处，投影成显示内容与跳转地址。
 *
 * 写成 switch 而不是三元链。加随笔之前此处是
 * kind === "article" ? 文章 : 瞬息 的形式，而该写法在增加第三种目标时编译得过去：
 * 随笔会落进 else 并被当成瞬息，拼出一个 /trice/<随笔 id> 的地址。
 * 此类错误不报错、不抛异常，只是点下去是一个 404。
 */
function targetOf(
  target: NonNullable<MyCommentRow["target"]>,
): MyCommentItem["target"] {
  switch (target.kind) {
    case "article":
      return { label: target.title, href: `/posts/${target.slug}` };
    case "essay":
      return { label: target.title, href: `/essays/${target.slug}` };
    case "moment":
      /*
        瞬息没有 slug，所以地址要拿 id 拼：id 是唯一稳定的标识。
      */
      return { label: target.summary, href: `/trice/${target.id}` };
  }
}

export default async function MyCommentsPage() {
  const auth = await requireUser();

  if (!auth.ok) return <AccountSignInGate />;

  const rows = await listMyComments(auth.data.id);

  /*
    ⚠️ 投影在服务端做，不把 `MyCommentRow` 整个递给客户端。

    两处理由：一是 `createdAt` 是 `Date`，跨到客户端就是一个串，在这里转掉形状才
    诚实；二是那一份里带着 `articleId` / `momentId` 这类内部标识，而这一页只需要
    「显示成什么」与「点得去哪」。
  */
  const comments: MyCommentItem[] = rows.map((row) => ({
    id: row.id,
    content: row.content,
    hiddenByAuthor: row.hiddenByAuthor,
    createdAt: row.createdAt.toISOString(),
    target:
      row.target === null
        ? { label: "一处已被删除的内容", href: null }
        : targetOf(row.target),
  }));

  return (
    <div className="mx-auto w-full max-w-3xl space-y-6">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">评论管理</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          你发过的评论。可以逐条隐藏或恢复显示。
        </p>
      </header>

      <MyCommentsPanel comments={comments} />
    </div>
  );
}
