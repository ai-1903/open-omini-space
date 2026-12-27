import { $getState, $setState, createState, type LexicalNode } from "lexical";

/**
 * 几个扩展节点的**元素形状**。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么这些要单独一份
 * ══════════════════════════════════════════════════════════════════════════
 * `@haklex/rich-headless` 只给了 `gallery.images`、`chat.participants` /
 * `chat.messages` 三个**空数组**与它们的默认值，**没有给元素形状**。
 *
 * 所以形状是**我方定义的**。而定义它的地方必须只有一个：写节点的一方
 * （`create-nodes.ts`、将来的照片选择器与关联文章弹窗）与读节点的一方
 * （`node-renderers/*`）都要用它。
 *
 * ⚠️ 放在 `lib/lexical/` 而不是某个渲染件里：那样渲染件之间会互相 import，
 * 而其中一个迟早会带上 `"use client"` —— 于是「造一个节点」这件纯数据的事
 * 就把 React 拖进了服务端的模块图里。
 */

/**
 * 照片组里的一张图。
 *
 * ⚠️ 字段与 `media` 表**同名同义**（`url` / `alt` / `width` / `height` /
 * `thumbhash`），另外带上 `id`。
 *
 * 为什么要 `id`：这个节点是**引用**一张已上传的图，不是把图复制进来。
 * 将来做「点开后换一张」时，得能找回原来那一行。
 *
 * ⚠️ 为什么把 `width` / `height` / `thumbhash` **冗余存进节点**，而不是只存
 * `id` 让人去 join `media` 表：前台渲染这一块时不该为了排版再去查库。按比例排版、
 * 占位图先铺一层，这两件事都需要当场拿到尺寸 —— 而 `media` 那边删一张图不该让
 * 一篇文章渲染不出来。
 */
export type GalleryImage = {
  id?: string;
  url: string;
  alt?: string;
  width?: number;
  height?: number;
  thumbhash?: string;
};

/** 对话框里的一个人。 */
export type ChatParticipant = {
  id: string;
  name: string;
  avatar?: string;
};

/** 对话框里的一条发言。`sender` 指向某个 `ChatParticipant.id`。 */
export type ChatMessage = {
  id: string;
  sender: string;
  content: string;
};

/**
 * 链接卡片 / 关联文章。
 *
 * 节点的字段是
 * `{ url, source, id, title, description, favicon, image }`（实测自
 * `@haklex/rich-headless` 的 `headlessDecorator("link-card", …)`）。
 *
 * ⚠️ 下面这些是**在它之上**我们自己用的（`createLinkCard` 会一并写进节点）：
 * `cover` 与三项计数。它们不在上游的字段表里，但节点的 JSON 是自由的 ——
 * 多出来的键会跟着一起存、一起读回来。
 *
 * ── 为什么把计数冗余存进节点 ────────────────────────────────────────────
 * 与照片组同一个理由：**前台渲染这一块时不该再去查库**。一篇文章里挂五张卡片，
 * 每张都回查一次文章表、评论表、点赞表，读者打开页面的代价就由这些查询决定。
 *
 * ⚠️ 代价是它会**过期**：卡片存的是插入那一刻的数字，文章后来多了两百次阅读，
 * 卡片上仍写着旧值。这个取舍是有意的 —— 卡片在那个位置起的是「指向」的作用，
 * 精确到当下的计数不是它要负责的事。真要实时数，那是另一个功能。
 */
export type LinkCardData = {
  url: string;
  /** `article` / `essay` / `moment`。站内的不新开窗口，站外的反过来。 */
  source?: string;
  /** 被引用内容的 id。将来做「卡片自动跟着标题更新」要用它。 */
  id?: string;
  title?: string;
  description?: string;
  favicon?: string;
  /** 卡片右侧的缩略图。 */
  image?: string;
  /** 大图封面。站内内容有它时优先用它。 */
  cover?: string;

  /** 阅读量。`null` / `undefined` 表示这一项没有，卡片上就不显示那一段。 */
  views?: number | null;
  /** 点赞数。目前只有瞬息有这个数，其余来源留空。 */
  likes?: number | null;
  /** 评论数。 */
  comments?: number | null;
};

/**
 * 链接节点上的卡片开关。
 *
 * 与 `LinkCardData` 是两件事：后者描述一张卡片装什么（作者显式插入的卡片块），
 * 本字段描述一条链接要不要在正文里渲染成卡片。作者写下的链接默认按卡片呈现。
 *
 * 字段落在节点的 NodeState 上，序列化成 JSON 的 `$` 键，关闭时形如
 * {"type":"link","url":"…","$":{"card":false}}。
 *
 * 不用继承 `LinkNode` 另加字段：链接的创建入口不止一处（`@lexical/link` 的
 * `$createLinkNode`、AutoLinkPlugin），注册同类型的子类会让类与注册表对不上，
 * 失败发生在插入时。理由与 `align-last.ts` 中段落一条同源。
 *
 * 缺键按开启处理。旧文档中无此键，而旧版把孤行地址渲染成卡片；缺键当成关闭，等于让
 * 存量文章全部丢失卡片。
 */
export const LINK_CARD_KEY = "card";

/**
 * 开关声明。
 *
 * `parse` 只认字面的 `false`：缺键、坏值以及后续版本写入的取值一律按开启。因此
 * `defaultValue`（`parse(undefined)` 的结果）就是 `true`，读的一方不必判空。
 */
export const linkCardState = createState(LINK_CARD_KEY, {
  parse: (value) => value !== false,
});

/**
 * 序列化后节点上的 `$` 对象。任何节点都可能带，不只是链接。
 *
 * 取 `unknown` 而非 `Record<string, unknown>`：该 JSON 是库中的历史数据，写死形状
 * 会让坏值在运行期变成 undefined 而不报错。
 *
 * 带索引签名是有意的：调用方传入的是序列化后的节点（`Record<string, unknown>`），
 * 只有可选字段的类型在 TypeScript 中属于弱类型，弱类型不接受该类实参。
 */
type NodeStateShape = { $?: unknown; [key: string]: unknown };

/** 一条链接要不要渲染成卡片。缺字段（旧文档）视为开启。 */
export function linkCardEnabledOf(node: NodeStateShape): boolean {
  const state = node.$;

  if (state === null || typeof state !== "object") return true;

  return (state as Record<string, unknown>)[LINK_CARD_KEY] !== false;
}

/** 写开关。只能在 `editor.update()` / `editor.read()` 中调用。 */
export function $setLinkCardEnabled(
  node: LexicalNode,
  enabled: boolean,
): LexicalNode {
  return $setState(node, linkCardState, enabled);
}

/** 读开关。只能在 `editor.update()` / `editor.read()` 中调用。 */
export function $isLinkCardEnabled(node: LexicalNode): boolean {
  return $getState(node, linkCardState);
}

/**
 * 下载卡片。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  字段来自哪
 * ══════════════════════════════════════════════════════════════════════════
 * 取自参考实现在 Markdown 里的短代码形态：
 *
 *   [download type="baidu" ico="…" title="…" url="…" key="…" passcode="…"
 *             size="1 MB" count="4.5" author="MT" limit="12"]描述[/download]
 *
 * 也就是说：**一个资源、一个下载地址、外加一串「怎么拿到它」的信息**。
 *
 * ⚠️ 它与 `file` 节点（附件）不是一件事，尽管名字接近：
 *
 *   `file`          文件**就在本站**，`src` 是一个能直接打开的地址。
 *                   读取量、水印、缩略图那套都适用。
 *   下载卡片        文件在**别处**（网盘、镜像站）。本站只放一张卡和一个跳转，
 *                   而「怎么拿到」可能还需要提取码、解压密码。
 *
 * 所以 `file` 节点的字段装不下它 —— 实测过，多出来的字段会被丢。
 *
 * ── 可空字段为什么这么多 ──────────────────────────────────────────────
 * 「提取码」在不用网盘的场景下不存在，「大小」常常没人填。这些字段一律可空，
 * 而**渲染那一侧负责决定没有时不显示哪一段** —— 这里不做默认值填充，因为
 * 空串与「没有这一项」在卡片上是两种画法（前者会画出一个空标签）。
 */
export type DownloadCardData = {
  /** 资源名。卡片正面唯一必填的一行字。 */
  title: string;
  /** 下载地址。 */
  url: string;
  /** 一段说明。卡片上以次要文字呈现。 */
  description?: string;
  /** 网盘名（`baidu`、`aliyun`…）。只作展示，不参与逻辑。 */
  netdisk?: string;
  /** 提取码。 */
  key?: string;
  /** 解压密码。 */
  passcode?: string;
  /** 文件大小。**是字符串**（`1.2 GB`）—— 它是给人看的一句话，不是可计算的量。 */
  size?: string;
  /** 来源或作者。 */
  author?: string;
  /** 下载次数。同样是字符串，理由与 `size` 相同。 */
  count?: string;
  /** 限制（例如「登录可见」「12+」）。 */
  limit?: string;
  /**
   * 卡片左边那个图标的地址。**留空就按下载地址的扩展名推**。
   *
   * ⚠️ 它与 `image`（外站抓来的 og:image）不是一回事，别混。
   *
   * 派生出来的那个图标已经够用（`.zip` 是压缩包、`.pdf` 是文档），所以这个字段
   * 只在**作者不满意**时才填：一个通用图标表达不了「这是我自己的课程设计源码」，
   * 而作者手上正好有一张封面图。
   */
  icon?: string;
  /** 稳定标识（用于单卡独立付费授权匹配，不随正文重排变化）。 */
  cardId?: string;
  /** 是否设为付费资源（在下载卡片设置弹窗中维护）。 */
  paid?: boolean;
  /** 付费资源是否随文章阅读权益一起解锁；关闭时按单卡独立定价结算。 */
  unlockWithArticle?: boolean;
  /** 付费资源单独定价（元，字符串形式，仅关闭「随文章解锁」时生效）。 */
  price?: string;
  /** 付费资源币种（默认 CNY）。 */
  currency?: string;
  /** 服务端下发标记：当前访客尚未解锁此独立付费下载卡片。 */
  locked?: boolean;
  /** 服务端下发标记：独立付费下载卡片对应的商品 ID。 */
  offerId?: string;
};
