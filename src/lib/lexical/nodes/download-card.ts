import {
  $applyNodeReplacement,
  DecoratorNode,
  type LexicalNode,
  type NodeKey,
  type SerializedLexicalNode,
  type Spread,
} from "lexical";

import type { DownloadCardData } from "../node-shapes";

/**
 * 下载卡片节点。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它是本项目**唯一一个自己写的扩展节点**
 * ══════════════════════════════════════════════════════════════════════════
 * 其余扩展节点全部来自 `@haklex/rich-headless`（四十个，覆盖提示区、横幅、
 * 链接卡片、照片组那些）。下载卡片不在其中，而它也装不进现成的某一个 ——
 * 最接近的 `file` 节点字段是定死的，实测把 title / passcode / key 一起喂进去
 * 会被全部丢掉。
 *
 * ── 与 `ContentTableNode` 那条先例的差别 ───────────────────────────────
 * 表格那个是**继承官方节点**（`extends TableNode`），所以 `clone`、
 * `importJSON`、`createDOM` 那些都能复用父类的。
 *
 * 这里没有一个能继承的父类 —— 没有「下载卡片」这种通用节点 —— 所以要从
 * `DecoratorNode` 一路写全。多出来的部分是 `SerializedDownloadCardNode`
 * 那个类型和四个必须成对出现的方法（`getType` / `clone` / `importJSON` /
 * `exportJSON`），它们任何一对不配对都会在**读回旧文档时**才暴露。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 它必须进 `CONTENT_NODES`
 * ══════════════════════════════════════════════════════════════════════════
 * 投影层在反序列化前会过一遍 `sanitizeSerializedJSON(json, { nodes })` ——
 * **不在那张表里的节点类型会被就地拆掉**。
 *
 * 所以漏加这一处不会报错：保存时一切正常，读出来时那个块没了。症状是「前台少了
 * 一块」，而它发生在很远的地方（投影层），与「忘了注册」这个动作看起来毫无关系。
 */

export type SerializedDownloadCardNode = Spread<
  DownloadCardData & { type: "download-card"; version: 1 },
  SerializedLexicalNode
>;

export class DownloadCardNode extends DecoratorNode<null> {
  __card: DownloadCardData;

  constructor(card: DownloadCardData, key?: NodeKey) {
    super(key);
    this.__card = card;
  }

  static getType(): string {
    return "download-card";
  }

  /*
    ⚠️ `clone` 必须与构造函数收同样的东西。

    它是 Lexical 在复制、撤销、协同那几条路上造新实例的唯一入口。写成
    `new DownloadCardNode(node.__card, node.__key)` 而不是带默认值的形式 ——
    key 必须原样带过去，否则撤销之后节点会对不上号。
  */
  static clone(node: DownloadCardNode): DownloadCardNode {
    return new DownloadCardNode(node.__card, node.__key);
  }

  static importJSON(json: SerializedDownloadCardNode): DownloadCardNode {
    return $createDownloadCardNode(json);
  }

  /*
    ⚠️ 字段**平铺**出去，不包一层 `card`。

    这条是跟着既有那批节点走的：`node-renderers/index.tsx` 把 `decorate()` 统一
    接成 `<View {...this.exportJSON()} />`，也就是把导出形状**直接摊成 props**。
    包一层的话，那张表里的渲染件拿到的 props 会与其它节点不一样，而它自己是
    看不出来哪里不对的 —— 只会显示成一张空卡片。
  */
  exportJSON(): SerializedDownloadCardNode {
    return {
      type: "download-card",
      version: 1,
      ...this.__card,
    };
  }

  createDOM(): HTMLElement {
    /*
      一个空的容器。内容由 `decorate()` 画进去 —— 与那批 headless 节点同一套
      （它们的 `createDOM` 也是给一个占位元素）。
    */
    return document.createElement("div");
  }

  updateDOM(): false {
    /*
      ⚠️ 一律返回 false，也就是「这个 DOM 还能用，别重建」。

      卡片的内容全在 React 那边，DOM 本身没有任何需要跟着节点变的地方。返回
      true 会让每次编辑都把这个元素拆掉重建 —— 而它的 React 子树会跟着卸载、
      重挂，表现为「改一个字，卡片闪一下」。
    */
    return false;
  }

  isInline(): boolean {
    return false;
  }

  /*
    ⚠️ 这个方法是**主动实现**的，不靠纯文本投影那层的兜底。

    `lib/lexical/plain-text.ts` 对那些 `getTextContent()` 返回空串的装饰节点会
    去翻字段，所以不写这一条也能搜到。但那条兜底是按字段名瞎收的，会把
    `netdisk: "baidu"` 里的 `baidu` 也收进去 —— 而资源名、说明、来源这几样才是
    该被搜到的字。

    自己写一遍等于把「这一块该贡献哪些字」讲清楚，比让下游去猜准。
  */
  getTextContent(): string {
    const card = this.__card;

    return [card.title, card.description, card.author]
      .filter((part): part is string => typeof part === "string" && part.trim() !== "")
      .join(" ");
  }

  /**
   * 换掉这张卡的内容。
   *
   * ⚠️ 走 `getWritable()`，不直接改 `this.__card`。
   *
   * Lexical 里的节点默认是**冻结**的，直接写会静默无效 —— 不报错，只是改了也
   * 不生效。那是这一整套里最难看的一种失败：界面上看起来保存了，读回来还是旧的。
   *
   * ⚠️ 整份替换而不是逐字段合并。调用方给的那份是**完整**的表单结果，没填的
   * 字段它给空串；逐字段合并的话，作者把「提取码」清空之后旧值会留下来。
   */
  setCard(card: DownloadCardData): void {
    const writable = this.getWritable();

    writable.__card = card;
  }

  /** 只读地取出这张卡的内容。 */
  getCard(): DownloadCardData {
    return this.__card;
  }

  /*
    ⚠️ 返回 null 是有意的，不是没做完。

    渲染件由 `components/editor/node-renderers/` 在模块加载时**改原型**装上去
    （那张 RENDERERS 表），与其余四十个节点走同一条路。在这里直接画 React 会把
    渲染逻辑拉进 `lib/`，而那 一层的其余部分是服务端也要用的（投影、搜索索引）。
  */
  decorate(): null {
    return null;
  }
}

/**
 * 造一个下载卡片。
 *
 * ⚠️ 走 `$applyNodeReplacement` 而不是 `new`。
 *
 * 直接 `new` 出来的实例没有经过注册表，Lexical 会在插入时判「这个节点与注册的
 * 那个不是同一个类」并抛错。表格那边踩过同一个坑。
 *
 * ⚠️ 只能在 `editor.update()` / `editor.read()` 里调用。
 */
export function $createDownloadCardNode(
  card: DownloadCardData,
): DownloadCardNode {
  return $applyNodeReplacement(new DownloadCardNode(card));
}

/** 这个节点是不是下载卡片。 */
export function $isDownloadCardNode(
  node: LexicalNode | null | undefined,
): node is DownloadCardNode {
  return node instanceof DownloadCardNode;
}
