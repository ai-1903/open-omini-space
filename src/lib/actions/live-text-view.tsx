"use server";

import { Markdown } from "@/components/markdown";
import type { LiveTextDetailView } from "@/lib/live-text/detail-view";
import { mediaUrl } from "@/lib/media/url";
import { mediaUrlForSite } from "@/lib/media/url.server";
import { getSiteConfig } from "@/lib/site-settings";
import {
  getLiveTextDetail,
  listPublishedLiveTexts,
  type LiveTextPage,
} from "@/lib/live-text/service";

/**
 * 一页的条数。
 *
 * ⚠️ **不导出。** `"use server"` 的文件里每一个导出都会被当成一个可被客户端调用的
 * 端点，所以 Next 要求它们**全部是 async 函数** —— 导出一个常量会让构建直接失败，
 * 而报错信息说的是「这个模块只能导出 async 函数」，与「我只是想共用一个数字」
 * 隔得很远。要共用就放到别处，或者像这里一样让它只在本文件里可见。
 */
const PAGE_SIZE = 12;

/**
 * 点开一条一言时，把它那一份详情取回来渲染成节点。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么是 Action 返回节点，而不是「取回来在浏览器里渲染」
 * ══════════════════════════════════════════════════════════════════════════
 * 详情里有 Markdown 段，而全站的 Markdown 走 `react-markdown` + `rehype-sanitize`，
 * 那条管线**只在服务端跑** —— 这是评论那边写明的取舍（「访客的浏览器不解析 Markdown，
 * 标记语言也不进入客户端的 bundle」）。为了一个点开的浮窗把几十 KB 的解析器塞进每个
 * 读者的包里，是拿所有人的流量换一次点击。
 *
 * 所以详情在服务端渲染完，这里把渲染好的**节点**（不是 HTML 字符串）交回去 ——
 * 客户端拿到直接摆进浮窗，没有 `innerHTML`，标记语言也没有进客户端。
 *
 * ── 为什么不用「列表把详情一并预渲染」 ──────────────────────────────────
 * 那样就不「点开才取」了：一页十几张卡片会把十几条详情（含对话与图）全带在首屏里，
 * 而绝大多数卡片永远不会被点开。契约把「卡片」与「详情」分成两个函数，正是这个用意。
 *
 * ── 为什么不用「被拦截的路由」 ──────────────────────────────────────────
 * 那也是 App Router 里做浮窗的常见做法，但一言页的地址是**站主可配的**
 * （槽位 `liveText.path.index`，默认 `/says`），而拦截路由要写死在 `src/app/` 下。
 * 两者会打架。
 *
 * ⚠️ 返回 `null` 表示「这条看不到」（没发布、或者被删了）—— 与契约里
 * `getLiveTextDetail()` 的判据一致。**不区分是哪一种**：那两种在访客那里是同一件事，
 * 而把差别透出去等于告诉他「这里有一条你看不到的东西」。
 */
export async function loadLiveTextDetailAction(
  id: string,
): Promise<LiveTextDetailView | null> {
  const detail = await getLiveTextDetail(id);
  if (detail === null) return null;

  /*
    只返回可序列化数据 + 服务端渲染好的 Markdown 节点。客户端弹窗直接 import
    正文组件渲染；服务端动作返回值中不出现组件引用 —— 客户端组件引用会进入
    Turbopack 的 RSC 序列化路径，而客户端清单缺少对应记录。
  */
  const siteConfig = await getSiteConfig();
  const [authorAvatarUrl, tailImageUrl] = await Promise.all([
    mediaUrlForSite(detail.authorAvatarUrl),
    mediaUrlForSite(detail.tailImageUrl),
  ]);

  const parts = await Promise.all(
    detail.parts.map(async (part) => {
      if (part.kind === "markdown") {
        return { kind: "markdown" as const, node: <Markdown content={part.content} /> };
      }

      return {
        kind: "chat" as const,
        messages: await Promise.all(
          part.messages.map(async (message) => ({
            ...message,
            avatarUrl: await mediaUrlForSite(message.avatarUrl),
            content:
              message.kind === "img"
                ? mediaUrl(message.content, siteConfig.url)
                : message.content,
          })),
        ),
      };
    }),
  );

  const payload: LiveTextDetailView = {
    content: detail.content,
    publishedAt: detail.publishedAt,
    source: detail.source,
    author: detail.author,
    authorAvatarUrl,
    tailImageUrl,
    parts,
  };

  return payload;
}

/**
 * 列表翻下一页。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么这一条**可以**在客户端追加，而文章列表那一条不行
 * ══════════════════════════════════════════════════════════════════════════
 * `components/site/load-more-link.tsx` 里写明了不做的两件事：滚到底自动加载、
 * 以及客户端 XHR 追加。第二条给的理由是**文章与瞬息的正文走 `react-markdown` +
 * `rehype-sanitize`，那条管线只在服务端跑** —— 为了省一次往返把解析器塞进读者的包，
 * 是拿所有人的流量换一次点击的延迟。
 *
 * ⚠️ **那条理由在这里不成立。** 一言的列表卡片只有四个纯文本字段（正文、日期、
 * 出处、作者），没有任何标记语言要解析，它本来就是一个客户端组件。所以这里追加的
 * 只是几段可序列化的数据，没有把解析器带进客户端。
 *
 * 📌 返回的类型与契约里那个 `LiveTextPage` 是同一个 —— 卡片那一条路径上不需要
 * 服务端渲染任何东西，数据原样过去就行。
 *
 * ── 仍然是「点一下加载下一页」，不是滚到底自动加载 ──────────────────────
 * 那一条是另一回事，理由是列表下面就是页脚，而「滚到底」与「我要读更多」并不是
 * 一回事。这里沿用同一个决定。
 *
 * ⚠️ **游标原样带回去，不解析、不自己拼。** 它的内部结构属于实现，改成另一种排序
 * 方式不该是一次破坏性变更。`null` 表示到底了。
 */
export async function loadMoreLiveTextsAction(
  cursor: string,
): Promise<LiveTextPage> {
  return listPublishedLiveTexts({ limit: PAGE_SIZE, cursor });
}
