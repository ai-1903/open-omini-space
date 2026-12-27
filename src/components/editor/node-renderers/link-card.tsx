"use client";

import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext";
import { OutboundAnchor } from "@/components/site/outbound-anchor";
import {
  EyeIcon,
  LinkIcon,
  MessageSquareIcon,
  ThumbsUpIcon,
} from "lucide-react";
import * as React from "react";

import { cn } from "@/lib/utils";

/**
 * 链接卡片 / 关联文章。
 *
 * 节点的字段是
 * `{ url, source, id, title, description, favicon, image }`（实测自
 * `@haklex/rich-headless` 的 `headlessDecorator("link-card", …)`）。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它与 `components/site/link-card.tsx` 是**两件事**，不要合并
 * ══════════════════════════════════════════════════════════════════════════
 * 那个组件服务的是一条**孤零零写在那里的地址**：正文里没有任何卡片，组件拿到地址
 * 之后自己去外站取标题和图标。它取不到是正常的，退化成一行链接。
 *
 * 这一个恰好相反 —— 表格里的字段**就是卡片本身**。`title` / `description` /
 * `favicon` / `image` 都是插入卡片那一刻就写进节点的，渲染它不需要发任何请求。
 *
 * 合成一个组件的后果是每次渲染都要先问「这份数据是全的还是要去取」—— 而那个问题
 * 的答案在节点类型上已经写着了。
 *
 * ⚠️ 于是这里**没有加载态**，只有「字段还没填」这一种空态。它在编辑时很常见
 * （刚插入、还没选文章），在前台则说明有人手工造了一个空节点。
 */

/** 只认真正的数字。不是数字一律当「这项没有」。 */
function asCount(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/**
 * 大数字压缩。
 *
 * 卡片上那一段是小字，`12345` 会比旁边的标题还长。压成 `1.2 万` 之后它仍然是
 * 「很多」这个意思，而占的位置固定。
 */
function formatCount(value: number): string {
  if (value < 1000) return String(value);
  if (value < 10000) return `${(value / 1000).toFixed(1)} 千`;

  return `${(value / 10000).toFixed(1)} 万`;
}


/** 显示用的主机名。`www.` 去掉 —— 它不携带信息，只是让那一行变长。 */
function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

export function LinkCardView({
  url,
  title,
  description,
  favicon,
  image,
  cover: rawCover,
  views,
  likes,
  comments,
}: {
  url: unknown;
  title: unknown;
  description: unknown;
  favicon: unknown;
  image: unknown;
  /** 站内内容的大图封面。有它就优先用它，没有才退回 `image`。 */
  cover: unknown;
  views: unknown;
  likes: unknown;
  comments: unknown;
}) {
  const [editor] = useLexicalComposerContext();
  const editable = editor.isEditable();

  const href = typeof url === "string" ? url : "";
  const heading = typeof title === "string" && title !== "" ? title : null;
  const summary =
    typeof description === "string" && description !== "" ? description : null;
  const icon = typeof favicon === "string" && favicon !== "" ? favicon : null;
  /*
    封面优先用站内内容那张大图（`cover`），没有才退回 `image`。

    两者不是同一件事：`image` 是外站抓来的 og:image，形状随站点各异；
    `cover` 是本站内容的封面，比例和尺寸都可控。站内卡片有它就用它。
  */
  const cover =
    (typeof rawCover === "string" && rawCover !== "" ? rawCover : null) ??
    (typeof image === "string" && image !== "" ? image : null);

  /*
    ⚠️ 计数只在**是数字**时才显示。

    上游字段可能缺失（瞬息有、文章没有点赞数），插进来时也可能拿到 `null`。
    显示成 `0` 是错的 —— 那是在说「这篇没人看过」，而真相是「这个数我们不知道」。
  */
  const stats = [
    { key: "views", icon: EyeIcon, value: asCount(views) },
    { key: "likes", icon: ThumbsUpIcon, value: asCount(likes) },
    { key: "comments", icon: MessageSquareIcon, value: asCount(comments) },
  ].filter((item) => item.value !== null);

  /*
    ⚠️ 标题与地址都空 → 这不是一个卡片。

    给一个明确的空态，而不是渲染一张只有边框的空卡：空卡在编辑器里辨识不出是
    「一块还没填的卡片」还是「渲染坏了」，作者不知道该往里填什么。
  */
  if (!heading && href === "") {
    return (
      <span className="mx-auto my-4 flex w-full max-w-[30rem] items-center gap-2 rounded-lg border border-dashed border-border px-3.5 py-2.5 text-sm text-muted-foreground">
        <LinkIcon className="size-4 shrink-0" aria-hidden />
        空链接卡片
      </span>
    );
  }

  /*
    卡片居中，且最宽 480px（mx-auto w-full max-w-[30rem]）。

    宽度取值与前台孤行地址渲染出的链接卡片一致，理由写在 site/link-card.tsx 的
    说明里。两种卡片会在同一篇正文里并排出现，一个宽一个窄看着像两种东西。

    写在共用的 shell 常量上，而不是只写在只读分支：shell 由可编辑与只读两支
    共用，编辑器预览因此一起变，作者排出来的样子与读者看到的才是同一个。
  */
  const shell = cn(
    "link-card-shell mx-auto my-4 flex w-full max-w-[30rem] overflow-hidden rounded-lg border border-border bg-card",
    "transition-colors hover:border-foreground/30",
  );

  const inner = (
    <>
      {cover ? (
        /*
          ⚠️ 用 `img` 而不是 `next/image`。

          封面地址是**插入卡片那一刻写进节点**的外站地址，`next/image` 需要把它
          逐个登记进 `remotePatterns`，而那是任意域名 —— 登记不了。何况这个组件
          要同时活在编辑器和前台，`next/image` 在编辑器里还会因为缺少尺寸信息而告警。
        */
        /*
          封面固定 4:3，不按原图比例。

          按原图比例（原先写的是 `h-auto`）时，一列卡片的高度由各自的图决定：
          竖图撑成一长条、横图压成一条缝，并排看过去参差不齐。卡片属于列表，
          外边齐整比让每张图保持本色更要紧。

          尺寸写 `aspect-[4/3] w-32`：由宽度与比例算出高度，`object-cover` 负责裁切。
        */
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={cover}
          alt=""
          className="hidden aspect-[4/3] w-32 shrink-0 object-cover sm:block"
          loading="lazy"
        />
      ) : null}

      {/*
        ⚠️ 文字那一列是**纵向 flex**，为的是把下面那行计数推到卡片右下角。

        不这么做的话它就跟在说明文字后面，也就是「停在哪算哪」—— 说明有一行时它偏
        上、有两行时它偏下，几张卡片并排看过去，那几个数在对不齐的位置上。
        作者要的是「右下角」这个**固定**的位置。
      */}
      <span className="flex min-w-0 flex-1 flex-col px-3.5 py-2.5">
        <span className="flex items-center gap-1.5">
          {icon ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={icon} alt="" className="size-3.5 shrink-0" loading="lazy" />
          ) : (
            <LinkIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
          )}

          {/* 地址那一行是小字：它是「这张卡指向哪儿」，不是标题。 */}
          <span className="truncate text-xs text-muted-foreground">
            {hostOf(href)}
          </span>
        </span>

        <span className="mt-1 block truncate text-sm font-medium">
          {heading ?? href}
        </span>

        {summary ? (
          <span className="mt-0.5 line-clamp-2 block text-xs leading-relaxed text-muted-foreground">
            {summary}
          </span>
        ) : null}

        {stats.length > 0 ? (
          /*
            ⚠️ `mt-auto` 是「把剩下的空间都吃在我上面」—— 它才让这一行贴到底。
            `justify-end` 是横向靠右。两条各管一个方向，少一条都不是右下角。
          */
          <span className="mt-auto flex items-center justify-end gap-3 pt-1.5 text-[11px] text-muted-foreground/70">
            {stats.map((item) => (
              <span key={item.key} className="inline-flex items-center gap-1">
                <item.icon className="size-3 shrink-0" aria-hidden />
                {formatCount(item.value!)}
              </span>
            ))}
          </span>
        ) : null}
      </span>
    </>
  );

  /*
    ══════════════════════════════════════════════════════════════════════════
    ⚠️ 后台只渲染，不可点击跳转
    ══════════════════════════════════════════════════════════════════════════
    编辑器里这张卡片不是给读者看的，是给**作者**看的 —— 他在排版，想确认的是
    「这一块长什么样、指向哪儿」。点它会离开编辑器（站内换页丢光标，站外干脆
    把人带走），而那不是他想做的事。

    所以后台返回一个 `<div>`：没有 `href`、没有新窗口、也不吃指针事件。它仍然
    看得出是一张卡片，也仍然看得出指向哪儿（上面那行 host 与标题都在）。

    ── 前台为什么不同 ────────────────────────────────────────────────────
    那一侧的卡片就是**内容本身**：读者要顺着它走。所以那里包 `<a>`，而且站内站外
    待遇不同 —— 站内不新开窗口（关联文章是「接着读」），站外新开（读者可能还想
    回到这一篇）。

    📌 分岔点是 `editable`，与这个文件里另外几处同一个判据。
  */
  if (!editable) {
    /*
      走 OutboundAnchor，与正文、评论、孤行链接卡片同一条规则。

      此处原先自行判定站内站外、自行附加 target 与 rel，于是文章卡片成为全项目末尾
      一处绕过外链检测的位置：站主写入黑名单的域名，从该卡片点出去照旧直达，而页面
      上看不出任何异常。

      OutboundAnchor 对站内地址的处理与本处原先一致（不新开窗口），因此替换之后编辑
      之外的观感没有变化，多出来的只有检测本身。
    */
    return (
      <OutboundAnchor href={href} className={shell}>
        {inner}
      </OutboundAnchor>
    );
  }

  return <div className={cn(shell, "cursor-default")}>{inner}</div>;
}
