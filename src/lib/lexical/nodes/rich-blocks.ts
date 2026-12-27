import {
  $applyNodeReplacement,
  $createParagraphNode,
  $createTextNode,
  ElementNode,
  type DOMConversionMap,
  type DOMExportOutput,
  type LexicalNode,
  type NodeKey,
  type SerializedElementNode,
  type Spread,
} from "lexical";

/**
 * 提示区、横幅、标签 —— 三个**正文就是子节点**的块。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它们替换掉了上游那三个同名的 DecoratorNode
 * ══════════════════════════════════════════════════════════════════════════
 * `@haklex/rich-headless` 里有同名的三个节点，但它们的正文存在**节点字段**上
 * （`{"type":"alert-quote","alertType":"note","content":"一段文字"}`），而不是
 * 子节点。那是 `DecoratorNode` 的形态，而 DecoratorNode **不接收键盘输入** ——
 * 所以那三个块在编辑器里是不能就地打字的，改内容只能从外面的输入框写进去。
 *
 * 那正是问题：它们看上去像一块内容，用起来却像一个表单控件。而作者想要的是
 * 「光标进去、加粗几个字、再嵌一个公式」—— 也就是**它得是一个容器**。
 *
 * 所以这三个类从 `ElementNode` 重写：正文是真的子节点，能吃全部格式、能嵌任意
 * 模块、能嵌它们自己。语气（`tone`）是节点上的一个字段，由块旁边那个省略号
 * 按钮切换。
 *
 * ⚠️ **类型名与上游完全一样**（`alert-quote` / `banner` / `tag`）。
 *
 * 注册表里「同名的后注册者胜」是 Lexical 支持的用法，表格那边已经这么做过。
 * 沿用同名还有一层好处：库里那些老文档**不用改**就能读出来（见下面 `importJSON`
 * 对老形状的兼容）。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  渲染靠 `createDOM`，不靠 `decorate`
 * ══════════════════════════════════════════════════════════════════════════
 * 装饰节点的视觉是 React 画的（`node-renderers/` 那张表改原型挂 `decorate`）。
 * 而元素节点的内容是 Lexical 自己按 `createDOM` 造的那个元素往里塞子节点的 ——
 * 所以样式必须是**那个元素本身**的属性与类。
 *
 * 于是这里的做法与剧透（`node-renderers/spoiler.ts`）同一套：`createDOM` 造出
 * 带 `data-*` 的外壳，具体长什么样由 `styles/content.css` 接住。
 */

/** 六种语气。与 `node-renderers/tones.ts` 里那张表是同一组取值。 */
export const BLOCK_TONES = [
  "note",
  "success",
  "warning",
  "caution",
  "important",
  "neutral",
] as const;

export type BlockTone = (typeof BLOCK_TONES)[number];

export function isBlockTone(value: unknown): value is BlockTone {
  return (
    typeof value === "string" && (BLOCK_TONES as readonly string[]).includes(value)
  );
}

/** 语气写在 DOM 属性上，CSS 按它选颜色。 */
export const TONE_ATTR = "data-tone";

/**
 * 块类型写在 DOM 属性上。
 *
 * ⚠️ 光有语气是不够的 —— 三种块共用一个语气集合，而它们**长得完全不一样**：
 *
 *   提示区  一个圆角框，左侧一道色条
 *   横幅    一条通栏的公告，上下两条线、没有圆角
 *   标签    句子中间的一枚小药丸，没有框
 *
 * 只有 `data-tone` 的话，CSS 分不出这三个，只能给一个「彩色的框」—— 而那正是
 * 先前那版的毛病：作者看不出自己插的是哪一种。
 */
export const BLOCK_ATTR = "data-block";

/** 认不出的语气一律退回 `note` —— 库里可能有旧版本写下的取值。 */
function normaliseTone(value: unknown): BlockTone {
  return isBlockTone(value) ? value : "note";
}

/**
 * 这三个类的实例形状。
 *
 * ⚠️ 它必须显式写出来，不能靠 `InstanceType<typeof AlertQuoteNode>` 反推。
 *
 * 工厂的返回类型是「一个造 ElementNode 的类」—— 那是为了让 `class` 与 `const`
 * 两种写法都能过编译。代价是反推出来的实例只有 `ElementNode` 的那些成员，
 * `setTone` / `getTone` 看不见。所以这里把多出来的那两个方法单独声明一次，
 * 由下面几个取/设函数收口。
 */
export type RichBlockInstance = ElementNode & {
  getTone(): BlockTone;
  setTone(tone: BlockTone): void;
};

export type SerializedRichBlock = Spread<
  { tone: BlockTone; type: string; version: 1 },
  SerializedElementNode
>;

/* -------------------------------------------------------------------------- */
/* 三个类共用的部分                                                            */
/* -------------------------------------------------------------------------- */

/**
 * 三个块在使用上完全一样，差别只有三处：类型名、DOM 标签、行内还是块级。
 *
 * ⚠️ 参数化成一个工厂而不是抄三遍。
 *
 * 抄三遍的话，`importJSON` 里那段**老文档兼容**就会有三份 —— 而它正是最容易漏改
 * 的一处（加一种老形状时要改三个地方，漏掉一个的症状是「那一种老内容打开就是空
 * 的」，且只在打开老文章时才出现）。
 */
function defineRichBlock({
  type,
  tagName,
  inline,
}: {
  type: string;
  tagName: string;
  inline: boolean;
}): { new (tone?: BlockTone, key?: NodeKey): ElementNode } & typeof ElementNode {
  class RichBlock extends ElementNode {
    __tone: BlockTone;

    constructor(tone: BlockTone = "note", key?: NodeKey) {
      super(key);
      this.__tone = tone;
    }

    static getType(): string {
      return type;
    }

    static clone(node: RichBlock): RichBlock {
      return new RichBlock(node.__tone, node.__key);
    }

    /**
     * ⚠️ 这里同时兼容**两种**老形状。
     *
     * 上游那三个节点把正文存在字段里，所以库里已经躺着这样的文档：
     *
     *   { "type": "alert-quote", "alertType": "warning", "content": "一段文字" }
     *
     * 本类没有 `content` 字段，`super.importJSON(json)` 也只能还原子节点 —— 而
     * 老文档**没有子节点**。不处理的话那些块打开就是**空的**，正文没了，且不报错。
     *
     * 所以：把老字段里的那一段搬成唯一的一个文本子节点。这**就是**这次改动的
     * 数据迁移 —— 不做一趟改库的脚本，因为读的时候顺手转换更安全：转错了看得见，
     * 而跑一趟迁移脚本改错了是静默的。
     *
     * 📌 三种语气字段名各不同（`alertType` / `bannerType` / 标签没有语气），
     * 所以按各自的老字段名取。
     */
    static importJSON(json: SerializedRichBlock): RichBlock {
      const node = $applyNodeReplacement(
        new RichBlock(normaliseTone(json.tone ?? legacyToneOf(json, type))),
      );

      const legacy = legacyTextOf(json, type);

      /*
        ══════════════════════════════════════════════════════════════════
        ⚠️ 块级容器里必须是**段落**，不能直接放一个文本节点
        ══════════════════════════════════════════════════════════════════
        这一条先前是错的：这里直接 `append($createTextNode(...))`，而一个空的
        块级容器（更糟的是连子节点都没有）**光标进不去**。

        于是作者看到的是一个框，能选中、能删掉，但：
          · 打不了字
          · 按回车没有反应
          · 嵌不了公式、照片组、别的块

        也就是说它长得像一个容器，用起来不是。而 Lexical 对块级 ElementNode 的
        约定正是「子节点是段落」—— 段落才是光标能停、回车能分段的单位。

        ⚠️ **只在文档里本来没有子节点时才补**。

        Lexical 的 `$parseSerializedNodeImpl` 在调完 `importJSON` **之后**会自己把
        `json.children` 逐个解析并 append 进来。所以对一份有内容的旧文档，这里再补
        一个空段落的话，那个空段落会留在最前面 —— 而有内容的文档不该被凭空插一段。
      */
      const serializedChildren = (json as { children?: unknown }).children;
      const hasChildren =
        Array.isArray(serializedChildren) && serializedChildren.length > 0;

      if (!hasChildren) {
        if (inline) {
          /*
            标签是**行内**的，它收的本来就是文本 —— 给它套段落会把一行字撑开。
          */
          if (legacy !== "") node.append($createTextNode(legacy));

          return node;
        }

        const paragraph = $createParagraphNode();

        if (legacy !== "") paragraph.append($createTextNode(legacy));

        node.append(paragraph);
      }

      return node;
    }

    exportJSON(): SerializedRichBlock {
      return {
        ...super.exportJSON(),
        type,
        version: 1,
        tone: this.__tone,
      };
    }

    createDOM(): HTMLElement {
      const element = document.createElement(tagName);

      element.setAttribute(TONE_ATTR, this.__tone);
      // ⚠️ 块类型也要带出去 —— 三种块的样式完全不同，只凭语气分不出来。
      element.setAttribute(BLOCK_ATTR, type);

      return element;
    }

    /**
     * ⚠️ 语气变了要更新属性，返回值的含义与直觉相反。
     *
     * 返回 `false` 表示「这个元素还能用」，返回 `true` 表示「重建它」。这里语气
     * 只是一个属性，改属性就够 —— 返回 true 会让整个元素连同光标位置一起重建，
     * 表现为「切一次语气，光标从块里跳出去」。
     */
    updateDOM(prevNode: RichBlock, dom: HTMLElement): false {
      if (prevNode.__tone !== this.__tone) {
        dom.setAttribute(TONE_ATTR, this.__tone);
      }

      return false;
    }

    isInline(): boolean {
      return inline;
    }

    /** 语气。 */
    getTone(): BlockTone {
      return this.__tone;
    }

    /** 换一个语气。走 `getWritable()` —— 节点默认是冻结的。 */
    setTone(tone: BlockTone): void {
      const writable = this.getWritable();

      writable.__tone = tone;
    }

    /**
     * 造得出来就认得回来。
     *
     * ⚠️ 返回 `{}` 而不是 undefined 是有意的：`undefined` 表示「不认这个标签」，
     * 于是粘贴一份含该标签的 HTML 时会被当成普通元素拆开，样式全丢。
     */
    static importDOM(): DOMConversionMap | null {
      return {
        [tagName]: () => ({
          conversion: () => null,
          priority: 0,
        }),
      };
    }

    exportDOM(): DOMExportOutput {
      return { element: this.createDOM() };
    }
  }

  return RichBlock;
}

/* -------------------------------------------------------------------------- */
/* 老文档的字段                                                                */
/* -------------------------------------------------------------------------- */

/**
 * 上游那三个节点里，正文与语气各自叫什么。
 *
 * 📌 这是**唯一**一处需要知道老形状的地方，三个类共用。加老形状时改这里一处。
 */
function legacyToneOf(json: Record<string, unknown>, type: string): unknown {
  if (type === "alert-quote") return json.alertType;
  if (type === "banner") return json.bannerType;

  return undefined;
}

function legacyTextOf(json: Record<string, unknown>, type: string): string {
  const raw = type === "tag" ? json.text : json.content;

  return typeof raw === "string" ? raw.trim() : "";
}

/* -------------------------------------------------------------------------- */

/*
  ⚠️ 直接导出工厂的产物，**不要** `class X extends defineRichBlock({...}) {}`。

  继承出来的子类看着更顺眼，而运行期是错的：`importJSON` 里 `new` 的是工厂内部
  那个类，而注册表里登记的是子类 —— 于是每次读文档都会抛
  「Type xxx does not match registered node」而那个错误的措辞是「类型不匹配」，
  很容易让人以为是 type 字符串写错了，实际上两个的 `getType()` 一模一样。

  写成 `const` 而不是 `class` 之后，注册的与造出来的**就是同一个类**。
*/

export const AlertQuoteNode = defineRichBlock({
  type: "alert-quote",
  tagName: "div",
  inline: false,
});

export const BannerNode = defineRichBlock({
  type: "banner",
  tagName: "div",
  inline: false,
});

export const TagNode = defineRichBlock({
  type: "tag",
  tagName: "span",
  inline: true,
});

/*
  ⚠️ 三个 create 函数都走 `$applyNodeReplacement`。

  直接 `new` 出来的实例没有经过注册表，Lexical 会在插入时判「这个节点与注册的那个
  不是同一个类」并抛错 —— 表格与下载卡片那两处都踩过同一个坑。

  ⚠️ 只能在 `editor.update()` / `editor.read()` 里调用。
*/

/**
 * 给一个**块级**容器补上空段落；行内的原样返回。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 为什么必须有这一步 —— 「长得像容器，用起来不是」
 * ══════════════════════════════════════════════════════════════════════════
 * `$createAlertQuoteNode()` 造出来的节点**一个子节点都没有**。而 Lexical 里
 * 一个空的块级 ElementNode 是**光标进不去**的，于是工具栏插入之后作者看到的是：
 *
 *   一个提示框，能选中、能删掉，但打不了字、按回车没反应、嵌不进公式和别的块。
 *
 * 也就是说它长得像一个容器，用起来不是。而 Lexical 对块级容器的约定是
 * **子节点为段落** —— 段落才是光标能停、回车能分段的那个单位。
 *
 * ⚠️ 这个坑先前只修了一半，而那一半是看不出来的那半。
 *
 * `importJSON` 里补了段落（读旧文档那条路），但工具栏插入走的是 `$createXxxNode`,
 * 它**直接 `new`、根本不经过 `importJSON`** —— 于是最有存在感的那条路（新插入一个
 * 提示框）仍然是不能用的。两条路必须共用同一个保证，否则修完一条还剩一条。
 */
function withParagraph(node: RichBlockInstance): RichBlockInstance {
  if (!node.isInline() && node.getChildrenSize() === 0) {
    node.append($createParagraphNode());
  }

  return node;
}

export function $createAlertQuoteNode(tone: BlockTone = "note"): RichBlockInstance {
  return withParagraph(
    $applyNodeReplacement(new AlertQuoteNode(tone)) as RichBlockInstance,
  );
}

export function $createBannerNode(tone: BlockTone = "note"): RichBlockInstance {
  return withParagraph(
    $applyNodeReplacement(new BannerNode(tone)) as RichBlockInstance,
  );
}

export function $createTagNode(tone: BlockTone = "note"): RichBlockInstance {
  return withParagraph(
    $applyNodeReplacement(new TagNode(tone)) as RichBlockInstance,
  );
}

export function $isAlertQuoteNode(
  node: LexicalNode | null | undefined,
): boolean {
  return node instanceof AlertQuoteNode;
}

export function $isBannerNode(node: LexicalNode | null | undefined): boolean {
  return node instanceof BannerNode;
}

export function $isTagNode(node: LexicalNode | null | undefined): boolean {
  return node instanceof TagNode;
}

/** 这三个是不是「可调语气」的那一族。 */
export function isRichBlockType(
  type: string,
): type is "alert-quote" | "banner" | "tag" {
  return type === "alert-quote" || type === "banner" || type === "tag";
}

/**
 * 给任意节点设语气；不是这三个之一时**不写**并返回 `false`。
 *
 * ⚠️ 有了这个才不必在每个调用点写三个 `$isXxx` 的分支 —— 而那三个分支正是
 * 「加第四种语气块时忘了改某处」的来源。
 */
export function setToneOf(node: LexicalNode, tone: BlockTone): boolean {
  if (!isRichBlockNode(node)) return false;

  node.setTone(tone);

  return true;
}

/** 从任意节点上取语气；不是这三个之一时给 `null`。 */
export function toneOf(node: LexicalNode): BlockTone | null {
  return isRichBlockNode(node) ? node.getTone() : null;
}

/**
 * 这一个是不是那三种之一。
 *
 * ⚠️ 用一个函数收口，而不是在每个调用点写三个 `$isXxx` 并联。
 *
 * 那样写出来的判据会在两处各有一份，而「加第四种块时漏改其中一处」的表现是：
 * 省略号按钮浮得出来，而改语气时不生效 —— 两件事分别由那两份判据管。
 */
export function isRichBlockNode(node: LexicalNode | null | undefined): node is RichBlockInstance {
  return (
    $isAlertQuoteNode(node) || $isBannerNode(node) || $isTagNode(node)
  );
}
