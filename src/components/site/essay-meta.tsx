import { BookmarkIcon, LockIcon } from "lucide-react";
import Link from "next/link";
import { Fragment, type ReactNode } from "react";

import type { EssaySummaryContract } from "@/lib/data/collections";
import { formatPostDate, type TimeContext } from "@/lib/time";

/**
 * 随笔的元数据行：日期、专题、天气、心情、书签。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  列表与详情共用一份
 * ══════════════════════════════════════════════════════════════════════════
 * 这四项是随笔区别于文章的地方 —— 文章那一侧的元数据行是作者与时间，随笔这一侧
 * 是「写这篇时的样子」。两处各写一份的话，改了顺序或分隔符只会变一处，而那种不一致
 * 看起来像渲染出错。
 *
 * ── 专题是链接，天气与心情不是 ──────────────────────────────────────────
 * 专题有地方可去（`/essays/topic/<slug>`），所以它是 `<Link>`；天气与心情没有，
 * 它们就只是文字。这个区别是**跟着有没有那个页面走的**，不是跟着「哪一项重要」——
 * 专题页做好之前，这里渲染的就是纯文字，理由写在当时的注释里：指向 404 的链接比
 * 不链接更坏，读者点下去得到的是一个坏页面，而那看起来像站坏了。
 *
 * ── 分隔符用一个真的 `·` 元素，不是 CSS ──────────────────────────────────
 * 用 `gap-x` 加伪元素画分隔符省一个元素，但那样分隔符进不了无障碍树 —— 读屏软件
 * 会把「2026 年 9 月 13 日晴多云」连成一串。所以每一项之间显式插一个 `aria-hidden`
 * 的点。
 */
export function EssayMeta({
  essay,
  time,
  now,
  className,
  variant = "inline",
  showTopic = true,
  showWeather = true,
  showMood = true,
  showBookmark = true,
}: {
  /** 列表与详情两种契约都满足这个形状 —— 元数据在两边是同一份。 */
  essay: Pick<
    EssaySummaryContract,
    "publishedAt" | "topic" | "weather" | "mood" | "bookmark" | "isPrivate"
  >;
  time: TimeContext;
  /** 一次请求里算好的「现在」，理由见 `(site)/posts/page.tsx`。 */
  now: Date;
  className?: string;
  /**
   * 摊平成一行，还是按邮件那一套分段。
   *
   * ── `inline`（默认）────────────────────────────────────────────────
   * 日期、专题、心情天气、旗标挤在一行，用 `·` 分隔。详情页用它 ——
   * 那里只有这一处元信息，一行读下来最省地方。
   *
   * ── `mail` ────────────────────────────────────────────────────────
   * 只留「标签 · 心情天气 · 锁」。日期与旗标**不在这里** —— 邮件列表里它们是
   * 另两处位置：时间靠右对齐在主题那一行的末端，旗标在最左边单独一栏。
   * 所以列表的每一行自己摆那两样，把中间这截交给这里。
   *
   * 📌 两者共用同一套「哪一项显示、专题怎么变链接」的判据。分成两个组件写的话，
   * 那套判据迟早只改到其中一处 —— 而症状是「详情页跟着设置走、列表页不跟」。
   */
  variant?: "inline" | "mail";
  /*
    这四样各自的显示开关（「文章和作品 → 随笔」那一节）。

    ⚠️ 默认都是 true —— 与它们出现之前的行为一致：心情与天气从前是「有值就渲染」，
    专题也一直显示着。默认关掉会让升级之后前台**悄悄**变样，而站主并没有改过设置。

    这与 registry 里那几个 `default: true` 是同一条判据：默认值要等于它所取代的
    那个行为，不是「更合理的那一个」。
  */
  showTopic?: boolean;
  showWeather?: boolean;
  showMood?: boolean;
  showBookmark?: boolean;
}) {
  /*
    用 `publishedAt`。公开页面上拿到的一定是已发布的 —— 那条 CHECK 保证已发布的行
    必有 `publishedAt`，所以这里不需要回退到一个「像发布时间的东西」。

    ⚠️ 契约里它是 ISO 字符串（见 `contract.ts` 的 `timestamp`），就地解析一次。
  */
  const publishedAt = essay.publishedAt ? new Date(essay.publishedAt) : null;
  const isMail = variant === "mail";

  /*
    ⚠️ 专题单独拿出来渲染，不混进下面那个 `parts`。

    它在数组里的话就是一个字符串，而字符串没法变成 `<Link>` —— 要么把数组的元素类型
    放宽成 `ReactNode`，要么每处判断一次「这一项是不是专题」。前者会让这个组件从
    「渲染一串文本」变成「渲染一串可能是任何东西的东西」，而它现在只做一件事。
  */
  const topic = showTopic ? essay.topic : null;
  const bookmark = showBookmark && essay.bookmark;

  /*
    先收齐所有要显示的项目，再统一插入分隔符。
    分隔符只跟在前一项后面，因此第一项永远不带悬挂的 `·`（O-06）。
  */
  const items: { key: string; node: ReactNode }[] = [];

  if (publishedAt && !isMail) {
    items.push({
      key: "date",
      node: (
        <time dateTime={essay.publishedAt ?? undefined}>
          {formatPostDate(publishedAt, time, now)}
        </time>
      ),
    });
  }

  if (topic !== null) {
    items.push({
      key: "topic",
      node: (
        <Link
          href={`/essays/topic/${topic.slug}`}
          className="transition-colors hover:text-foreground hover:underline"
        >
          {topic.name}
        </Link>
      ),
    });
  }

  if (showWeather && essay.weather) {
    items.push({ key: "weather", node: <span>{essay.weather}</span> });
  }

  if (showMood && essay.mood) {
    items.push({ key: "mood", node: <span>{essay.mood}</span> });
  }

  if (bookmark) {
    items.push({
      key: "bookmark",
      node: <BookmarkIcon className="size-3.5" aria-label="已加书签" />,
    });
  }

  if (essay.isPrivate) {
    items.push({
      key: "private",
      node: (
        <span className="flex items-center gap-x-1">
          <LockIcon className="size-3" aria-hidden />
          已加密
        </span>
      ),
    });
  }

  if (items.length === 0) return null;

  return (
    <div
      className={[
        "essay-meta flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground",
        className ?? "",
      ]
        .join(" ")
        .trim()}
    >
      {items.map((item, index) => (
        <Fragment key={item.key}>
          {index > 0 ? <span aria-hidden>·</span> : null}
          {item.node}
        </Fragment>
      ))}
    </div>
  );
}
