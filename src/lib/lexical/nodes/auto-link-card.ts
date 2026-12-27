import {
  $applyNodeReplacement,
  DecoratorNode,
  type LexicalNode,
  type NodeKey,
  type SerializedLexicalNode,
  type Spread,
} from "lexical";

/**
 * 一个**孤零零的地址**在前台变成的那张卡片。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它为什么必须是一个**节点**，而不是别的什么
 * ══════════════════════════════════════════════════════════════════════════
 * 先前这条路走的是「渲染完之后扫 DOM、把卡片插到那一行后面」。那是错的**层**：
 * 正文的 DOM 归 Lexical 管，往里面插它不认识的兄弟节点，它会当多余的子元素清掉 ——
 * 于是卡片根本不出现，而且不报任何错。
 *
 * 卡片要长在正文的某个位置上，那就得让**正文自己**知道那儿有一张卡片。也就是一个
 * 节点。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它与 `link-card` 是**两个**节点，不是同一个
 * ══════════════════════════════════════════════════════════════════════════
 * 上游那个 `link-card` 装的是**已经取好的**字段：标题、说明、图标、封面、点赞数。
 * 那是作者在编辑器里显式插进去的，插的那一刻数据就写进节点了，渲染它不发任何请求。
 *
 * 这一个恰好相反 —— 它只有一个地址，**数据要去外站取**。取到之前是一块骨架，
 * 取不到就退回那一行链接。
 *
 * 合成一个节点的话，渲染件每次都要先问「这份数据是全的还是要我去取」，而那个问题的
 * 答案**在节点类型上已经写着了**。让它去问，就是让一个已经知道答案的东西再猜一次。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 它只在**前台**存在，不进数据库
 * ══════════════════════════════════════════════════════════════════════════
 * 它由 `ContentBody` 里一个**节点变换**在载入时造出来：读到一段只含一个地址的段落，
 * 就把那个段落换成它。作者的文档里存的仍然是那一行地址 —— 数据库里从来没有过
 * `auto-link-card`。
 *
 * 编辑器里**不注册**那个变换：那边的地址要保持是可以改的文本，作者想放卡片应该在
 * 工具栏上显式插一张（那一步产出的才是带数据的 `link-card`）。
 */

/** 这个节点带的东西。只有一个地址 —— 其余的去外站取。 */
export type AutoLinkCardPayload = {
  url: string;
};

export type SerializedAutoLinkCardNode = Spread<
  AutoLinkCardPayload & { type: "auto-link-card"; version: 1 },
  SerializedLexicalNode
>;

export class AutoLinkCardNode extends DecoratorNode<null> {
  __url: string;

  constructor(url: string, key?: NodeKey) {
    super(key);
    this.__url = url;
  }

  static getType(): string {
    return "auto-link-card";
  }

  /** 与构造函数收同样的东西，key 必须原样带过去（撤销之后要对得上号）。 */
  static clone(node: AutoLinkCardNode): AutoLinkCardNode {
    return new AutoLinkCardNode(node.__url, node.__key);
  }

  static importJSON(json: SerializedAutoLinkCardNode): AutoLinkCardNode {
    return $createAutoLinkCardNode(json.url);
  }

  /*
    ⚠️ 字段**平铺**出去，不包一层。

    `node-renderers/index.tsx` 把 `decorate()` 统一接成 `<View {...exportJSON()} />`，
    也就是把导出形状直接摊成 props。包一层的话渲染件拿到的 props 会与其它节点不一样，
    而它自己看不出来哪里不对 —— 只会显示成一张空卡片。
  */
  exportJSON(): SerializedAutoLinkCardNode {
    return {
      type: "auto-link-card",
      version: 1,
      url: this.__url,
    };
  }

  createDOM(): HTMLElement {
    // 空容器，内容由 `decorate()` 画进去 —— 与这个项目里另外几个装饰节点同一套。
    return document.createElement("div");
  }

  updateDOM(): false {
    /*
      ⚠️ 一律 false：这个 DOM 还能用。

      卡片的内容全在 React 那边。返回 true 会让元素每次都被拆掉重建，而它的 React
      子树跟着卸载重挂 —— 每次重挂都会**重新请求一次外站**。
    */
    return false;
  }

  isInline(): boolean {
    return false;
  }

  /** 地址要能被搜到 —— 它就是这一块贡献的全部文字。 */
  getTextContent(): string {
    return this.__url;
  }

  decorate(): null {
    /*
      ⚠️ 返回 null 是有意的。

      渲染件由 `components/editor/node-renderers/` 在模块加载时改原型装上去（那张
      RENDERERS 表）。在这里直接画 React 会把渲染逻辑拉进 `lib/` —— 而这一层的其余
      部分是服务端也要用的（投影、搜索索引）。
    */
    return null;
  }
}

/**
 * 造一个孤行链接卡片。
 *
 * ⚠️ 走 `$applyNodeReplacement` 而不是 `new` —— 直接 `new` 出来的实例没经过注册表，
 * Lexical 会在插入时判「这个节点与注册的那个不是同一个类」并抛错。
 *
 * ⚠️ 只能在 `editor.update()` / `editor.read()` 里调用。
 */
export function $createAutoLinkCardNode(url: string): AutoLinkCardNode {
  return $applyNodeReplacement(new AutoLinkCardNode(url));
}

export function $isAutoLinkCardNode(
  node: LexicalNode | null | undefined,
): node is AutoLinkCardNode {
  return node instanceof AutoLinkCardNode;
}
