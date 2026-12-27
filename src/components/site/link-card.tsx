"use client";

import { LinkIcon } from "lucide-react";
import { useEffect, useState } from "react";

import { OutboundAnchor } from "@/components/site/outbound-anchor";
import type { LinkCard as LinkCardData } from "@/lib/link-card";

/**
 * 一条正文里的地址，渲染成一张卡片。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么是**客户端**组件
 * ══════════════════════════════════════════════════════════════════════════
 * 卡片的数据要发请求去外站拿。放在服务端渲染的话，**页面打开的速度就由最慢的那个外站
 * 决定** —— 一条带三个地址的瞬息，只要其中一个域名不响应，整页就一直白着。而这块东西
 * 在页面上的分量是「一小块装饰」。
 *
 * 所以服务端输出的 HTML 里**没有卡片**，只有一行普通链接；浏览器打开之后，这个组件
 * 各自去取（`/api/link-card`，服务端那边有缓存），取到了就把它升级成卡片。
 *
 * ── 于是「取不到」不是一种错误，是一个正常状态 ────────────────────────────
 * 它退化的形态就是**作者写的那一行地址本身**（一个可点的外链）。这不是兜底，是有意的
 * 起点：地址那一行已经被从正文里摘出来了（`extractStandaloneUrls`），卡片渲染不出来
 * 而地址也不显示的话，作者写的东西就凭空消失了。而「外站拒绝了这次抓取」也不该让读者
 * 看不到那个地址。
 *
 * 顺带的好处：JavaScript 没跑起来时，页面上仍然有一个能点的地址。
 */

/** 外链的待遇与 `MomentBody` 里那一个逐字相同（新窗口 + `noopener noreferrer`，没有 `nofollow`）。 */
/** 显示用的主机名。`www.` 去掉 —— 它不携带信息，只是让那一行变长。 */
function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

/**
 * 这一条地址现在是什么。
 *
 * ⚠️ 三档，不是「卡片或链接」两档。
 *
 * `pending` 与 `link` 长得像，含义完全不同：前者是「还不知道」，后者是「知道
 * 了，但这张卡片画不出来」。混成一档的话，加载期间会先闪一行裸链接再换成卡片 ——
 * 而那一行链接在一秒之后就不见了，它只是一次**排版事故**，不是一个状态。
 */
type LinkCardState =
  | { kind: "pending" }
  | { kind: "card"; card: LinkCardData }
  /** 抓不到、或者抓到了但没有标题 —— 退回作者写的那一行地址。 */
  | { kind: "link" };

export function LinkCard({ url }: { url: string }) {
  const [state, setState] = useState<LinkCardState>({ kind: "pending" });
  const [iconFailed, setIconFailed] = useState(false);
  const [imageFailed, setImageFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    let alive = true;

    /*
      包一层异步函数再调 `setCard`，而不是在 effect 体里直接写 `.then(setCard)`。

      两者在这里都是安全的，但**同步**调用 `setState` 会被 `react-hooks/set-state-in-effect`
      拦下来（那正是冰糖在第 8 步踩过的规则）。把它写在异步那一段里，这条规则与这条代码
      要表达的意思正好一致：状态的变化来自一次网络往返，不是来自这次渲染。
    */
    const load = async () => {
      try {
        const response = await fetch(
          `/api/link-card?url=${encodeURIComponent(url)}`,
          { signal: controller.signal },
        );
        if (!response.ok) {
          if (alive) setState({ kind: "link" });
          return;
        }

        const payload = (await response.json()) as
          | { ok: true; data: LinkCardData }
          | { ok: false };

        if (!alive) return;

        /*
          没有标题就不升级成卡片。

          一张只有域名和图标、没有标题的卡片，比一行普通链接**更占地方而信息更少**。
          拿到标题才算真的抓到了这个页面在讲什么。
        */
        setState(
          payload.ok && payload.data.title !== ""
            ? { kind: "card", card: payload.data }
            : { kind: "link" },
        );
      } catch {
        // 超时、断网、组件已经卸载 —— 组件已卸载时不必再改状态。
        if (alive) setState({ kind: "link" });      }
    };

    void load();

    return () => {
      alive = false;
      controller.abort();
    };
  }, [url]);

  if (state.kind === "pending") return <LinkCardPlaceholder />;

  if (state.kind === "link") {    return (
      <p className="mt-3">
        <OutboundAnchor
          href={url}
          className="font-medium break-all underline decoration-foreground/30 underline-offset-2 transition-colors hover:decoration-foreground"
        >
          {url}
        </OutboundAnchor>
      </p>
    );
  }

  const card = state.card;  const host = hostOf(card.url);

  /*
    卡片居中，且最宽 480px（30rem）。

    正文栏在文章页是 920px。卡片是嵌在正文里的一块东西，不是正文本身：铺满整栏时
    读起来像一条横幅，读者会以为下方进了另一个版式。压到 480px 并居中之后，卡片
    与上下文的界线才由自身边框画出来。

    宽度取值与文章卡片一致（editor/node-renderers/link-card.tsx）。两种卡片会在
    同一篇正文里并排出现，一个宽一个窄看着像两种东西。

    占位件 LinkCardPlaceholder 也要写同一串类，理由见占位件的说明：占位件的尺寸
    是对着真卡片量的，只改一处的话，卡片取回来的瞬间整段正文会被推一下。
  */
  return (
    <p className="mt-3">
      <OutboundAnchor
        href={card.url}
        className="link-card-shell mx-auto flex w-full max-w-[30rem] gap-3 overflow-hidden rounded-xl border border-border/60 transition-colors hover:border-border hover:bg-muted/40"
      >
        <span className="min-w-0 flex-1 p-3">
          {/*
            站点名左侧的小图标：目标站的 favicon。

            ⚠️ 与文章卡片左侧那个图位**不是同一件东西**，两者常被混为一谈：

              本处（链接卡片）  站点图标，小尺寸，跟站点名同一行
              文章卡片          封面，固定 4:3 横版，占卡片左侧一整块

            抓不到 favicon 时退回一个通用图标，不留空 —— 留空会让站点名那一行左边
            缺一块，同一列卡片看过去对不齐。

            不加任何圆角。图标本身是圆的还是方的，由图标自己决定；给它补一个 2px 的
            圆角，在这个尺寸上足以让方形图标看着像被裁过。

            favicon 是任意域名下的资源，所以用 img 而不是 next/image：后者要求远端
            主机预先登记在 remotePatterns 里，而这里的主机是作者随手写的。
          */}
          <span className="flex min-w-0 items-center gap-1.5">
            {card.icon && !iconFailed ? (
              // eslint-disable-next-line @next/next/no-img-element -- 见上面的说明
              <img
                src={card.icon}
                alt=""
                className="size-3.5 shrink-0 object-contain"
                loading="lazy"
                decoding="async"
                // 不给外站知道读者从哪儿来。
                referrerPolicy="no-referrer"
                onError={() => setIconFailed(true)}
              />
            ) : (
              <LinkIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
            )}

            <span className="min-w-0 truncate text-xs text-muted-foreground">
              {card.siteName || host}
            </span>
          </span>

          <span className="mt-1 line-clamp-2 break-words font-medium text-foreground">
            {card.title}
          </span>

          {card.description ? (
            <span className="mt-1 line-clamp-2 break-words text-sm text-muted-foreground">
              {card.description}
            </span>
          ) : null}
        </span>

        {/*
          窄屏不显示封面：固定宽度的封面会把文字挤窄，拉伸到卡片高度之后又变成细长条。
          sm 以上显示，按 4:3 顶端对齐；加载失败时撤掉图片，避免留下破图。
        */}
        {card.image && !imageFailed ? (
          // 同样不走 next/image：远端主机名是任意的，而 `remotePatterns` 要预先登记。
          // eslint-disable-next-line @next/next/no-img-element -- 见上面的说明
          <img
            src={card.image}
            alt=""
            loading="lazy"
            decoding="async"
            referrerPolicy="no-referrer"
            onError={() => setImageFailed(true)}
            className="hidden aspect-[4/3] w-36 shrink-0 self-start object-cover sm:block"
          />
        ) : null}
      </OutboundAnchor>
    </p>
  );
}

/**
 * 一条正文里**全部**的卡片，按在正文里出现的顺序。
 *
 * 空数组时渲染 `null` 而不是一个空容器 —— 绝大多数瞬息正文里没有单独成行的地址，而一个
 * 空的 `<div>` 会参与外边距折叠，让每一张卡片上下都多出一丝看不见的空白。
 */
export function LinkCards({ urls }: { urls: readonly string[] }) {
  if (urls.length === 0) return null;

  return (
    <>
      {urls.map((url, index) => (
        // 下标进 key 是因为同一个地址可以在正文里出现两次 —— 那就是两条卡片。
        <LinkCard key={`${index}:${url}`} url={url} />
      ))}
    </>
  );
}

/**
 * 卡片还没到的那几百毫秒里铺的东西。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么不是「先渲染一行裸链接」
 * ══════════════════════════════════════════════════════════════════════════
 * 那是改造前的做法，而它有两个毛病：那一行链接**和卡片完全不是一个形状**，
 * 换过去的时候整段正文会被推着跳一下；而且一行又大又蓝的地址在一秒之后消失，
 * 读起来像页面自己出了个错又好了。
 *
 * ── 尺寸照着真卡片量 ────────────────────────────────────────────────────
 * 外面那个盒子的圆角、描边、内边距，里面那三行的字号与行距，都取自 `LinkCard`
 * 真实渲染时用的那一串。**形状对不上就白做了** —— 换过去的时候照样会跳，
 * 而跳一下比没有占位更难看。
 *
 * ⚠️ 右侧那张大图的位置**没有占**。卡片的图是可选的，而这时我们还不知道有没有 ——
 * 占一个空位的话，抓回来发现没有图就会塌下去。两害相权：不占位时，有图的卡片
 * 长高一点点；占位时，没图的卡片矮一点点。前者更常见，也更容易接受。
 *
 * ── 它不受「骨架屏」那个开关管 ──────────────────────────────────────────
 * 动画用的是 `.link-card-placeholder`，不是 `.animate-pulse` —— 那个开关按类名
 * 匹配，所以这一块天然不受它管。理由写在 `globals.css` 那一段里：这是**内容占位**，
 * 不是加载指示。
 */
function LinkCardPlaceholder() {
  return (
    <p className="mt-3" aria-hidden>
      <span className="mx-auto flex w-full max-w-[30rem] gap-3 overflow-hidden rounded-xl border border-border/60">
        <span className="min-w-0 flex-1 p-3">
          {/*
            ⚠️ 下面的间距与高度是**对着真卡片量的**，不是随手给的：

              站点那一行   `text-xs` 的行高 16px
              标题         `mt-1` + 默认字号的 24px 行高
              描述         `mt-1` + `text-sm` 的 20px 行高

            少算或多算几像素，换过去的那一刻整段正文就会被推一下 ——
            而「跳一下」正是这层占位要消灭的东西。
          */}

          {/* 站点行：一截站点名。真卡片没有图标位，占位也不设。 */}
          <span className="link-card-placeholder block h-4 w-24 rounded bg-muted-foreground/15" />

          {/* 标题。真卡片是 `line-clamp-2`，而它多数时候只有一行 —— 按一行占。 */}
          <span className="link-card-placeholder mt-1 block h-6 w-11/12 rounded bg-muted-foreground/15" />

          {/* 描述。两行 —— 它比标题更容易折。 */}
          <span className="link-card-placeholder mt-1 block h-5 w-full rounded bg-muted-foreground/15" />
          <span className="link-card-placeholder mt-1 block h-5 w-2/3 rounded bg-muted-foreground/15" />
        </span>
      </span>
    </p>
  );
}
