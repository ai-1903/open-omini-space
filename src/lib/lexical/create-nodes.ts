import {
  $getNodeByKey,
  $parseSerializedNode,
  type LexicalEditor,
  type LexicalNode,
  type SerializedLexicalNode,
} from "lexical";

import type {
  ChatMessage,
  ChatParticipant,
  DownloadCardData,
  GalleryImage,
  LinkCardData,
} from "./node-shapes";

/**
 * 造一个扩展节点。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 只能走序列化，不能 `new`
 * ══════════════════════════════════════════════════════════════════════════
 * 这些节点类来自 `@haklex/rich-headless`，它的 26 个装饰节点是
 * `headlessDecorator()` 批量造出来的 —— **没有导出 `$createBannerNode` 那样的
 * 工厂**，而且上游把类型信息也丢了（`index.d.ts` 只有 132 行）。
 *
 * 直接 `new BannerNode()` 会被 Lexical 拒：节点在构造时要向当前编辑器注册 key，
 * 而注册表认的是「类 + JSON 形状」，手工构造出来的实例与注册的那个对不上。
 * `$parseSerializedNode` 是那条正规的路：它按类型名查注册表、用那个类自己的
 * `importJSON` 造节点。
 *
 * ⚠️ **只能在 `editor.update()` / `editor.read()` 里调用。** 它内部要取
 * 「当前编辑器」—— 在外面调用会抛「没有活动的编辑器」。
 */

/** 序列化形状的公共部分。`version` 恒为 1（上游所有节点的版本）。 */
function nodeOf(type: string, fields: Record<string, unknown> = {}): LexicalNode {
  return $parseSerializedNode({
    type,
    version: 1,
    ...fields,
  } as SerializedLexicalNode);
}

/* -------------------------------------------------------------------------- */
/* 提示类                                                                      */
/* -------------------------------------------------------------------------- */

/** 提示区。`alertType` 与 `tones.ts` 里那六种语气一一对应。 */
export function createAlertQuote(alertType: string, content: string): LexicalNode {
  return nodeOf("alert-quote", { alertType, content });
}

/** 横幅。字段与提示区同形，差别只在呈现（见 `node-renderers/banner.tsx`）。 */
export function createBanner(bannerType: string, content: string): LexicalNode {
  return nodeOf("banner", { bannerType, content });
}

/* -------------------------------------------------------------------------- */
/* 行内                                                                        */
/* -------------------------------------------------------------------------- */

/** 标签。这批里唯一一个行内节点。 */
export function createTag(text: string): LexicalNode {
  return nodeOf("tag", { text });
}

/** 行内公式。 */
export function createKatexInline(equation: string): LexicalNode {
  return nodeOf("katex-inline", { equation });
}

/** 居中公式。 */
export function createKatexBlock(equation: string): LexicalNode {
  return nodeOf("katex-block", { equation });
}

/**
 * 剧透。**空的** —— 内容是它的子节点，由作者在编辑器里直接写。
 *
 * ⚠️ 它是这批里唯一一个 `ElementNode`，所以它是**能就地打字**的那一个：
 * 插入之后光标会落在里面，作者接着敲就是被盖住的内容。其余的装饰节点
 * （横幅、标签、公式）都只能通过表单改，因为它们的内容存在字段上而不是子节点里。
 */
export function createSpoiler(): LexicalNode {
  return nodeOf("spoiler");
}

/* -------------------------------------------------------------------------- */
/* 块                                                                          */
/* -------------------------------------------------------------------------- */

/** 照片组。元素形状见 `node-renderers/gallery.tsx` 的文件头。 */
export function createGallery(
  images: readonly GalleryImage[],
  layout = "row",
): LexicalNode {
  return nodeOf("gallery", { images: [...images], layout });
}

/** 文件附件。 */
export function createFile(file: {
  src: string;
  name: string;
  size?: number;
  mimeType?: string;
  ext?: string;
  display?: "block" | "inline";
}): LexicalNode {
  return nodeOf("file", file);
}

/**
 * 下载卡片。
 *
 * ⚠️ 它走的是与其余节点**同一条**构造路径（`nodeOf` → `$parseSerializedNode`），
 * 尽管 `DownloadCardNode` 是本项目自己写的类。那条路径按类型名查注册表、再用
 * 那个类自己的 `importJSON` 造节点 —— 自己写的类只要在 `CONTENT_NODES` 里，
 * 走这条一样是对的；而绕开它（直接 `new`）反而会因为「实例与注册的类对不上」被拒。
 */
export function createDownloadCard(card: DownloadCardData): LexicalNode {
  return nodeOf("download-card", card);
}

/**
 * 链接卡片 / 关联文章。
 *
 * ⚠️ 这里**不发任何请求**。站内文章那几项（标题、摘要、图标）由插入那一刻的调用方
 * 填好 —— 渲染它不该再问一次网络，理由见 `node-renderers/link-card.tsx` 的文件头。
 */
export function createLinkCard(card: LinkCardData): LexicalNode {
  /*
    封面走 image 字段，不另开名字。

    link-card 的 JSON 形状由上游的类决定，而 exportJSON 是该类自身的方法，仅写出
    其认识的字段。cover 与三项计数展开进序列化对象之后，会在 $parseSerializedNode
    重建时被丢弃；即便事后向可变副本补写 __cover，导出时同样不会带上。

    实测取证：探针 scripts/probe-link-card-cover.ts 造一个带 cover 的节点，
    exportJSON 仅吐出 type / version / url / source / id / title / description
    七项。该节点在结构上装不下额外字段。

    image 为上游所认，而渲染件本就是「cover 优先、没有才退回 image」，因此站内
    内容的封面写入 image 一样会显示，语义上也仅是「该卡片的图」。
  */
  return nodeOf("link-card", {
    ...card,
    image: card.cover ?? card.image,
  });
}

/** 对话框。`participants` 与 `messages` 的元素形状见 `node-renderers/chat.tsx`。 */
export function createChat(
  participants: readonly ChatParticipant[],
  messages: readonly ChatMessage[],
  variant = "user-agent",
): LexicalNode {
  return nodeOf("chat", {
    variant,
    participants: [...participants],
    messages: [...messages],
  });
}

/* -------------------------------------------------------------------------- */
/* 改一个已经存在的块                                                          */
/* -------------------------------------------------------------------------- */

/**
 * 把几个字段写回一个节点。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 字段名是**实测**出来的，不是照约定推的
 * ══════════════════════════════════════════════════════════════════════════
 * `@haklex/rich-headless` 的节点把字段存在 `__<名字>` 上（`__images`、`__layout`、
 * `__menu`……）。这套命名在**这一类**节点上成立 —— 实测过 `Object.keys()`：
 *
 *     gallery  __images  __layout  __aspect  __fit  __maxItemHeight
 *     chat     __variant __participants __messages
 *
 * 但本仓另有一处注释说「haklex 打包之后字段名是压缩过的，不可依赖」
 * （`nodes/download-card.ts`，那里指的是 banner 那几个）—— 两件事都对：**不同
 * 节点的字段命名不一定一致**。所以给一个新的块加写入之前，**先去实测一遍**，
 * 别照着这里抄。
 *
 * ── 为什么走 `getWritable()` ──────────────────────────────────────────
 * Lexical 里的节点默认是**冻结**的，直接写会静默无效：不报错，改了也不生效。
 *
 * ⚠️ 按 nodeKey 定位，**不依赖选区**。这正是「写入」与「插入」的根本差别：
 * 插入要靠选区（所以必须先把焦点要回编辑器），而写入只要那个节点还在，光标在
 * 哪儿都无所谓 —— 按钮抢走焦点也不影响。
 */
export function writeNodeFields(
  editor: LexicalEditor,
  key: string,
  type: string,
  fields: Record<string, unknown>,
): void {
  editor.update(
    () => {
      const node = $getNodeByKey(key);

      // 类型对不上说明这一块已经被换掉了（撤销、内容重载）—— 什么都不做。
      if (node === null || node.getType() !== type) return;

      const writable = node.getWritable() as unknown as Record<string, unknown>;

      for (const [name, value] of Object.entries(fields)) {
        writable[`__${name}`] = value;
      }
    },
    { discrete: true },
  );
}

/** 换掉一个相册块的图与版式。 */
export function writeGallery(
  editor: LexicalEditor,
  key: string,
  fields: { images?: readonly GalleryImage[]; layout?: string },
): void {
  writeNodeFields(editor, key, "gallery", {
    ...(fields.images === undefined ? {} : { images: [...fields.images] }),
    ...(fields.layout === undefined ? {} : { layout: fields.layout }),
  });
}

/** 换掉一个对话块的参与者与消息。 */
export function writeChat(
  editor: LexicalEditor,
  key: string,
  fields: {
    participants?: readonly ChatParticipant[];
    messages?: readonly ChatMessage[];
  },
): void {
  writeNodeFields(editor, key, "chat", {
    ...(fields.participants === undefined
      ? {}
      : { participants: [...fields.participants] }),
    ...(fields.messages === undefined ? {} : { messages: [...fields.messages] }),
  });
}
