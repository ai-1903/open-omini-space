import { ArrowLeftIcon } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";

import { LikeButton } from "@/components/site/like-button";
import { likedByViewer } from "@/components/site/like-viewer";
import { MomentCard } from "@/components/site/moment-card";
import { MomentComments } from "@/components/site/moment-comments";
import { get } from "@/lib/data";
import { MOMENT } from "@/lib/data/collections";
import { withMomentRelations } from "@/lib/services/moments";
import { getProfile, getSiteConfig, getTimeContext } from "@/lib/site-settings";

/**
 * 一条瞬息的固定链接。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么需要这一页（列表已经显示全部内容了）
 * ══════════════════════════════════════════════════════════════════════════
 * 时间流把每条瞬息都完整渲染出来，看上去「点进去看到的还是同一段文字」。但这一页解决
 * 的是另一件事：**引用**。没有它，就没有任何地址能指向单独一条瞬息 —— 分享不了、回复
 * 时指不了、评论也无处可挂（`comments` 的排他弧将来要为它加一列，挂的就是这个 id）。
 *
 * ── 地址用的是 uuid，而不是一个好看的 slug ──────────────────────────────
 * 瞬息没有标题，也就没有一个自然的东西可以拿来做 slug（文章那边是标题）。要好看的
 * 地址就得给每条生成一个随机短码并存起来 —— 那是为了一串好看而永久多维护一列与一个
 * 唯一索引。uuid 难读，但它**已经存在**、已经唯一、而且不会与任何东西冲突。
 *
 * ── 草稿在这一页是 404 ──────────────────────────────────────────────────
 * 行级过滤现在写在 `lib/data/adapters.ts` 的 SQL 里（对外只看得见已发布的），页面
 * 走 `get(MOMENT, id)`。所以「不存在」与「是草稿」在这一页上**回应完全一样** ——
 * 这是刻意的：两者的回应要是能区分开，拿 id 去猜就能探出某条没发布的内容存不存在。
 */
export async function generateMetadata(
  props: PageProps<"/trice/[id]">,
): Promise<Metadata> {
  const { id } = await props.params;
  /*
    与页面体调的是同一个 `get(MOMENT, id)` —— 它外面包了 React 的 `cache()`，
    一次渲染里这两次调用只会查一次库（见 `lib/data/index.ts`）。
  */
  const moment = await get(MOMENT, id);

  if (!moment) return { title: "未找到这条瞬息" };

  /*
    正文压成一行当标题与描述 —— 瞬息没有标题，而 `<title>` 与分享预览都需要一段字。

    截断长度不同是有意的：`<title>` 在浏览器标签页与搜索结果里会被再截一次，给太长
    没有意义；描述给得多一些，因为摘要卡片能显示更多。两者都从同一段归一化过的文字
    上取，不会一个把换行当分隔、另一个不当。
  */
  const flat = moment.content.replace(/\s+/g, " ").trim();

  return {
    title: flat.length > 30 ? `${flat.slice(0, 30)}…` : flat,
    description: flat.length > 120 ? `${flat.slice(0, 120)}…` : flat,
  };
}

export default async function TriceMomentPage(
  props: PageProps<"/trice/[id]">,
) {
  await connection();

  const { id } = await props.params;

  /*
    评论的窗口大小，来自 `?comments=N`。与文章页同一套解析。

    非法值一律当作「没给」而不是报错：这个参数由「加载更多」那个链接拼出来，但它躺在
    地址栏里，任何人都能改。一个被改坏的值只该让页面退回默认窗口，不该给一个 404 ——
    那条评论本身存在与否才是这一页有没有 404 的理由。
  */
  const query = await props.searchParams;
  const rawLimit = query.comments;
  const commentLimit =
    typeof rawLimit === "string" && /^\d+$/.test(rawLimit)
      ? Number(rawLimit)
      : undefined;

  const [base, time, config, profile] = await Promise.all([
    get(MOMENT, id),
    getTimeContext(),
    getSiteConfig(),
    // 卡片顶部的头像、名字与 `@handle` —— 与列表页和首页那张名片是同一份数据。
    getProfile(),
  ]);

  if (!base) notFound();

  /*
    契约只描述瞬息**自己的列**；附件与评论数不是列，是关系，在这里补上 —— 见
    `services/moments.ts` 的 `SiteMoment`。行级过滤（草稿在这一页 404）已经在
    `adapters.ts` 的 SQL 里做过，`get` 拿不到就是不存在。
  */
  const [moment] = await withMomentRelations([base]);

  if (!moment) notFound();

  /*
    「这个访客赞过没有」是**请求级**的事实：同一条瞬息对不同的人答案不同，
    所以它不在这条内容的数据里，要另外问一次。
  */
  const liked = await likedByViewer({ kind: "moment", id: moment.id });

  return (
    <main className="mx-auto w-full max-w-3xl px-4 sm:px-6">
      <article className="pt-10 pb-16 sm:pt-14">
        <Link
          href="/trice"
          className="inline-flex items-center gap-1.5 text-xs text-muted-foreground underline-offset-4 transition-colors hover:text-foreground hover:underline"
        >
          <ArrowLeftIcon className="size-3" />
          {config.triceTitle}
        </Link>

        <div className="mt-7">
          {/*
            `showPermalink={false}`：这一页本身就是那条瞬息，再渲染一个指向自己的
            链接是一个死循环。时间照样显示，只是不可点。
          */}
          <MomentCard
            moment={moment}
            profile={profile}
            time={time}
            now={new Date()}
            showPermalink={false}
          />
        </div>
      </article>

      {/*
        评论区。

        ⚠️ 只在**单条页**上有，时间流上没有 —— 站主定的形态是「列表正常显示内容，
        点开才看详细评论与子楼」。所以列表上那个评论数是**一个数字加一个链接**，
        而不是一块展开的讨论。

        `momentId` 给的是已经确认可见的那一条（上面那个 `notFound()` 保证），所以这里
        不需要再验一次「这条瞬息存不存在」。
      */}
      {/*
        点赞。放在评论区**之前** —— 它是对这一条本身的动作，而评论是它下面的讨论。
      */}
      <div className="mt-6 text-[11px]">
        <LikeButton
          target={{ kind: "moment", id: moment.id }}
          initialLiked={liked}
          initialCount={moment.likeCount}
        />
      </div>

      <MomentComments momentId={moment.id} limit={commentLimit} />
    </main>
  );
}
