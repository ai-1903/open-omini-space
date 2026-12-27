import { TableNode, type SerializedTableNode } from "@lexical/table";
import type { DOMExportOutput, LexicalEditor } from "lexical";

/**
 * 表格的两种样式。
 *
 * `modern` 是默认的多线表：每行下面一条细线。
 * `academic` 是三线表：只有顶线、表头下的一条粗线、底线，中间不画线 ——
 * 学术出版物里那种，为的是让数字自己站住，而不是让网格抢注意力。
 */
export type TableVariant = "modern" | "academic";

export const TABLE_VARIANTS: readonly TableVariant[] = ["modern", "academic"];

type SerializedContentTableNode = SerializedTableNode & {
  variant?: TableVariant;
};

/**
 * 带样式变体的表格节点。
 *
 * ── 为什么必须自己继承一个 ──────────────────────────────────────────────
 * 「每张表格各自记住自己是哪种样式」是这次的需求，而 `@lexical/table` 的节点上
 * 没有可以放这个选择的地方。放在组件 state 里不行：刷新就没了，而且同一篇文章
 * 里两张表格会共用一份状态。
 *
 * ── 为什么 `getType()` 与原版相同 ───────────────────────────────────────
 * 类型名是**存储格式的一部分**。改成 `content-table` 的话，已经存下来的文章里
 * 那些 `"type": "table"` 全都会变成「不认识的节点」，被消毒层拆掉 —— 表现是
 * 「以前的表格全没了」。
 *
 * 同名注册时 Lexical 用**最后注册**的那个类，这是它支持的用法（官方 playground
 * 也这样扩展官方节点）。代价是不认识我们的读者、或旧版本，会把 `variant` 这个
 * 额外字段忽略掉、退回多线表 —— 那是个安全的降级。
 *
 * ⚠️ **不要手写 `clone` / `importJSON`。** 那是扩展节点时的经典错法：
 * `super.importJSON()` 内部会 `new TableNode()`，而注册表里是 `ContentTableNode`，
 * Lexical 随即抛「Type table in node TableNode does not match registered node」。
 * 正确的接入点是 `afterCloneFrom` 与 `updateFromJSON` —— 基类负责实例化（它用的
 * 是 `this.constructor`，所以子类会被正确创建），子类只负责搬运自己的字段。
 * 官方 `TableNode` 自己就是这么写的，照着它写不会错。
 */
export class ContentTableNode extends TableNode {
  __variant: TableVariant = "modern";

  static getType(): string {
    return "table";
  }

  afterCloneFrom(prevNode: this): void {
    super.afterCloneFrom(prevNode);

    this.__variant = prevNode.__variant;
  }

  /**
   * 把变体写到 DOM 上，交给 CSS 去分辨两种样式。
   *
   * ⚠️ **不能靠 theme。** Lexical 的 theme 值只接受字符串 —— 它内部那个
   * `normalizeClassNames` 会把非字符串**静默忽略**。所以「同一个 `table`
   * 主题键，按节点属性给不同类名」这件事，theme 做不到。
   *
   * 挂在返回的元素上而不是里面的 `<table>` 上：表格开了滚动条时，`createDOM`
   * 返回的是外面那层 wrapper，里面的 `<table>` 得再找一次。挂在最外层，CSS
   * 用后代选择器同时覆盖两种情况。
   */
  createDOM(
    config: Parameters<TableNode["createDOM"]>[0],
    editor: Parameters<TableNode["createDOM"]>[1],
  ): HTMLElement {
    const dom = super.createDOM(config, editor);

    dom.dataset.variant = this.getVariant();

    return dom;
  }

  updateDOM(
    prevNode: this,
    dom: HTMLElement,
    config: Parameters<TableNode["updateDOM"]>[2],
  ): boolean {
    const needsRebuild = super.updateDOM(prevNode, dom, config);

    // 直接改属性，不必重建 DOM —— 所以返回值沿用父类的结果。
    if (prevNode.getVariant() !== this.getVariant()) {
      dom.dataset.variant = this.getVariant();
    }

    return needsRebuild;
  }

  /**
   * 导出成 HTML。**两处收口，都是实测撞出来的。**
   *
   * ══════════════════════════════════════════════════════════════════════════
   *  一、上游那个 `after` 钩子在无头环境里会把整张表丢掉
   * ══════════════════════════════════════════════════════════════════════════
   * `TableNode.exportDOM` 不直接给元素，它给一个 `after` 回调，里面拿
   * `isHTMLTableElement()` 判一下。那个判断是 `instanceof HTMLTableElement` 那
   * 一类，而**无头环境里 `HTMLTableElement` 不在 globalThis 上**（与 `NodeFilter`
   * 同一个成因：`withDOM` 只挂了 window / document / MutationObserver）。
   *
   * 判不成立时它 `return null`，于是 Lexical 判定这一块不该输出 ——
   * **整张表格消失，不抛、不报、不打日志。** 服务端直出时踩到的就是这个。
   *
   * 所以这里把上游的结果接住：它给了元素就用它的，它返回 `null` 就**退回原元素**。
   * 浏览器里两者等价（上游那条路照走），无头里则是唯一的救法。
   *
   * ══════════════════════════════════════════════════════════════════════════
   *  二、上游会往单元格里塞行内样式，那会盖掉我们自己的表格样式
   * ══════════════════════════════════════════════════════════════════════════
   * `TableCellNode.exportDOM` 写死了这些：
   *
   *     element.style.border = '1px solid black'
   *     element.style.width = `${…|| COLUMN_WIDTH}px`
   *     element.style.verticalAlign = …
   *     element.style.backgroundColor = '#f2f3f5'   // 表头
   *
   * 而 `styles/content.css` 里那两套表格（经典 / 学术三线表）是按 `data-variant`
   * 与类名写的。行内样式优先级高过它们，**结果是导出出来的表格长得和我们站上的
   * 表格不一样** —— 而这两套样式是既有功能，不该被导出这条路径改掉。
   *
   * 所以整棵子树上的 `style` 属性一律清掉，样式交回 `content.css`。
   * 只清 `style`，别的一概不碰：`colspan` / `rowspan` 是结构，必须留着。
   */
  exportDOM(editor: LexicalEditor): DOMExportOutput {
    const output = super.exportDOM(editor);
    const upstreamAfter = output.after;

    return {
      element: output.element,
      after: (generated) => {
        const upstream = upstreamAfter ? upstreamAfter(generated) : generated;

        /*
          ⚠️ **上游给得出东西时，一行都不碰。**

          那个分支就是浏览器里的剪贴板导出（复制表格），它本来就工作正常 ——
          在那里清样式等于把复制出来的表格剥掉描边，是一处**既有功能的退化**。

          只有上游返回空时才往下走，而那正是无头环境（服务端直出）里唯一可能
          的一支 —— 那种情况下不救就是整张表消失。
        */
        if (upstream) return upstream;

        /*
          鸭子类型，不写 `instanceof Element` —— 无头环境里那个构造器同样不在
          globalThis 上（与 `NodeFilter`、`HTMLTableElement` 同一个成因，
          这一整族问题在 headless 下各出现过一次）。
        */
        const maybeElement = generated as
          | { querySelectorAll?: (selector: string) => Iterable<{ removeAttribute(name: string): void }> }
          | null
          | undefined;

        if (typeof maybeElement?.querySelectorAll === "function") {
          for (const node of maybeElement.querySelectorAll("[style]")) {
            node.removeAttribute("style");
          }
        }

        return generated;
      },
    };
  }

  /**
   * 老数据里没有这个字段 —— 默认成多线表，那正是这些数据当初的样子。
   * 不给默认值的话 `getVariant()` 会返回 undefined，而样式函数拿到 undefined
   * 之后落在哪个分支取决于写法，是个不该存在的可能性。
   */
  getVariant(): TableVariant {
    return this.__variant ?? "modern";
  }

  setVariant(variant: TableVariant): this {
    const writable = this.getWritable();

    writable.__variant = variant;

    return writable;
  }

  exportJSON(): SerializedContentTableNode {
    return { ...super.exportJSON(), variant: this.getVariant() };
  }

  updateFromJSON(serializedNode: SerializedContentTableNode): this {
    return super
      .updateFromJSON(serializedNode)
      .setVariant(serializedNode.variant ?? "modern");
  }
}
