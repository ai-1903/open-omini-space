"use client";

import * as React from "react";

import { Loader2Icon } from "lucide-react";

import { LiveTextDetailModal } from "@/components/site/live-text-detail-modal";
import { Button } from "@/components/ui/button";
import { ModalPresence } from "@/components/ui/modal-presence";
import { loadMoreLiveTextsAction } from "@/lib/actions/live-text-view";
import { scatteredHues } from "@/lib/site-tint";
import { cn } from "@/lib/utils";

/**
 * 一言的瀑布流列表。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么是瀑布流，以及为什么用 CSS 多列而不是测高
 * ══════════════════════════════════════════════════════════════════════════
 * 一言长短不一，等高网格会在短的那些下面留一大片空白。瀑布流没有这个问题。
 *
 * ⚠️ 实现用 **CSS 多列**（`columns-*` + `break-inside-avoid`），不自己量高度排位置：
 * 多列是浏览器原生能力，没有 JS 测高、没有 `ResizeObserver`、没有首屏重排。
 * 代价是**排序按列自上而下**（先填满第一列），而不是横向一行一行 —— 对一个按时间
 * 倒序的一言流来说，这正好是想要的读法（沿着第一列自上而下就是最新的那一段）。
 *
 * ── 它是一个客户端组件 ──────────────────────────────────────────────────
 * 卡片点开要在原地浮出一个浮窗，这件事需要状态。卡片本身只有四个纯文本字段，
 * 渲染它们不需要服务端的 Markdown 管线，所以放在客户端没有代价。
 *
 * 📌 详情**点开才取**，而且由服务端渲染好交回来（见 `lib/actions/live-text-view.ts`）。
 * 所以这里不 import 详情组件、不 import 那条 Markdown 管线。
 */

export type LiveTextCardData = {
  id: string;
  content: string;
  publishedAt: string | null;
  source: string | null;
  author: string | null;
};

/** ISO 字符串转成给人看的日期。解析不出来就不显示那一行。 */
function formatDate(value: string | null): string | null {
  if (!value) return null;

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;

  return new Intl.DateTimeFormat("zh-CN", {
    year: "numeric",
    month: "long",
    day: "numeric",
  }).format(date);
}

export function LiveTextGrid({
  initialItems,
  initialCursor,
  /** `apps.liveText.openDetail`。关掉时卡片不可点 —— 是「不出现」，不是「藏起来」。 */
  openDetail,
  hueSeed,
}: {
  initialItems: LiveTextCardData[];
  /** 契约给的不透明游标。`null` 表示首屏就是全部。 */
  initialCursor: string | null;
  openDetail: boolean;
  /** 这一串卡片从哪里开始取色。见 `scatteredHues`。 */
  hueSeed: number;
}) {
  /*
    已经显示的那些。

    首屏那一段由服务端渲染好交进来，之后每翻一页往这里追加 —— 前面已经显示的不动，
    读者看到的就是「又接上来一段」。
  */
  const [items, setItems] = React.useState(initialItems);

  /*
    逐卡的色相：每四到六张换一种。

    跟着 `items.length` 走，所以「加载更多」之后新接上来的那几张也会分到颜色，
    而不是全都用最后那一种。
  */
  const hues = React.useMemo(
    () => scatteredHues(items.length, hueSeed),
    [items.length, hueSeed],
  );
  const [cursor, setCursor] = React.useState(initialCursor);
  const [pending, setPending] = React.useState(false);
  const [failed, setFailed] = React.useState(false);

  /*
    打开的那一条，连同**触发它的那枚卡片的矩形**。
    矩形是用来算浮窗的起点缩放与变换原点的 —— 少它就只能从屏幕中间淡出来，
    而那正是这一版要避开的「不像从卡片长出来」。见浮窗那个文件。
  */
  const [opened, setOpened] = React.useState<{
    id: string;
    rect: DOMRect;
  } | null>(null);

  const close = React.useCallback(() => setOpened(null), []);

  /** 翻下一页。游标原样带回去，不解析。 */
  async function loadMore() {
    if (cursor === null || pending) return;

    setPending(true);
    setFailed(false);

    const result = await loadMoreLiveTextsAction(cursor);

    setItems((previous) => [...previous, ...result.items]);
    setCursor(result.nextCursor);
    setPending(false);
  }

  return (
    <>
      <ul className="columns-1 gap-4 [column-fill:balance] sm:columns-2 lg:columns-3">
        {items.map((item, index) => (
          // `break-inside-avoid` 别丢：没有它，一张卡片会被拦腰切到下一列去。
          <li key={item.id} className="mt-0 pb-4 [break-inside:avoid-column]">
            <LiveTextCard
              item={item}
              hue={hues[index] ?? 0}
              openable={openDetail}
              onOpen={(rect) => setOpened({ id: item.id, rect })}
            />
          </li>
        ))}
      </ul>

      {/*
        「加载更多」。

        ⚠️ 是**一个按钮**，不是滚到底自动加载 —— 理由与 `load-more-link.tsx` 那条
        逐字相同：列表下面就是页脚，而「滚到底」与「我要读更多」并不是一回事。
        自动加载会在人不打算继续的时候把页面变长，而变长之后滚动位置还会跳一下。

        `cursor` 为 `null` 时它是「到底了」而不是「还没加载」—— 那时整个不渲染。
      */}
      {cursor !== null ? (
        <div className="mt-8 flex flex-col items-center gap-2">
          <Button
            type="button"
            variant="outline"
            onClick={() => void loadMore()}
            disabled={pending}
          >
            {pending ? (
              <Loader2Icon
                aria-hidden
                className="animate-spin motion-reduce:animate-none"
              />
            ) : null}
            {pending ? "正在加载" : "加载更多"}
          </Button>

          {failed ? (
            <p className="text-xs text-caution">没能加载，稍后再试。</p>
          ) : null}
        </div>
      ) : null}

      {/*
        `ModalPresence` 托住退场 —— 少了它，关掉的那一刻节点就被摘掉，浮窗没有机会
        缩回卡片。两者是一对，见 `ui/modal-presence.tsx`。
      */}
      <ModalPresence>
        {opened ? (
          <LiveTextDetailModal
            key={opened.id}
            id={opened.id}
            rect={opened.rect}
            onClose={close}
          />
        ) : null}
      </ModalPresence>
    </>
  );
}

/**
 * 一枚一言卡片。
 *
 * 只读四个字段：正文、日期、出处、作者。**不用 `authorAvatarUrl`** —— 那是详情里的
 * 事，卡片上放头像会让一列卡片看起来比它们的内容重。
 *
 * ── 可点时是一个按钮，不可点时是一段文字 ────────────────────────────────
 * ⚠️ 不是「给 `<article>` 挂一个 `onClick`」。那东西键盘走不到、读屏也不会说它能按。
 * 浮窗打开这件事在语义上就是「按一个东西」—— 所以用 `<button>`；而 `openDetail`
 * 关掉时它**根本不是一个可点的东西**，只是一个显示块，连 hover 反馈都不该有。
 */
function LiveTextCard({
  item,
  hue,
  openable,
  onOpen,
}: {
  item: LiveTextCardData;
  /** 这一张的光影色相。见 `scatteredHues`。 */
  hue: number;
  openable: boolean;
  onOpen: (rect: DOMRect) => void;
}) {
  const date = formatDate(item.publishedAt);
  // 作者与出处都可能没有。两个都有时用 `·` 连接，只有一个时只显示那一个。
  const attribution = [item.author, item.source].filter(Boolean).join(" · ");
  const meta = [date, attribution].filter(Boolean).join(" · ");

  const body = (
    <div className="flex w-full flex-col gap-3 text-left">
      <p className="text-pretty whitespace-pre-wrap text-[0.875rem] leading-[1.65] font-normal tracking-[0.01em] text-foreground/90">
        {item.content}
      </p>
      {meta ? (
        <p className="text-xs leading-relaxed tracking-[0.03em] text-muted-foreground/80">
          {meta}
        </p>
      ) : null}
    </div>
  );

  // 就地写 `--tint-hue`，盖掉从 `<html>` 继承来的那一份 —— 于是同一页里
  // 几张卡片各是一种光色。
  const shellStyle = { "--tint-hue": hue } as React.CSSProperties;

  /*
    ── 卡片对指针不做任何回应 ────────────────────────────────────────────────
    没有上浮、没有阴影加重、没有边框变色。这一页是一整屏要读的短句，卡片各自在指针
    经过时抬一下，读起来就像地面在起伏。少即是多 —— 站主 2026-09-15 定的。

    📌 原先这里挂着 `hover:-translate-y-1 hover:shadow-md` 与为它准备的那条过渡。
    将来谁要加回位移动画，先记着：Tailwind v4 的 `translate-y-*` 编译成的是
    **`translate` 这个独立属性**，不是 `transform` —— 过渡属性里只写 `transform`
    的话位移照旧生效，但会**瞬间跳过去**，看起来像「没有动画」。
  */
  /*
    辉光类由 `tint-surface` 换为 `quote-glow`：一言卡片的散射不随主题变化（0.40），
    而 `tint-surface` 在非晨昏主题下规则不匹配。色相仍由下一行内联的
    `--tint-hue` 提供，一张卡一种光色。
  */
  const shell = cn(
    "quote-glow w-full rounded-2xl border border-border/60 bg-card/60 p-5 backdrop-blur-xs",
  );

  if (!openable) {
    return (
      <div className={shell} style={shellStyle}>
        {body}
      </div>
    );
  }

  return (
    <button
      type="button"
      onClick={(event) => onOpen(event.currentTarget.getBoundingClientRect())}
      style={shellStyle}
      className={cn(
        shell,
        "cursor-pointer",
        // 焦点环留着：指针不回应不等于键盘也不回应，它是可见焦点的唯一凭据。
        "focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
      )}
    >
      {body}
    </button>
  );
}
