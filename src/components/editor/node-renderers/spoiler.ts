import { SpoilerNode } from "@haklex/rich-headless";

/**
 * 剧透（数据删除）：一块黑条，点一下揭示，再点一下盖回去。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 它是这批节点里**唯一一个走不了 `decorate` 的**
 * ══════════════════════════════════════════════════════════════════════════
 * 表格里其余渲染件都是 `DecoratorNode` —— 它们的 DOM 是一个占位元素，内容由 React
 * 画在占位里，所以覆盖 `decorate` 就够了。
 *
 * `spoiler` 是 **`ElementNode`**（实测 `isDecorator() === false`）：它的文字是
 * **真的子节点**，DOM 由 Lexical 自己按 `createDOM()` 造。所以这里改的是
 * `createDOM` 而不是 `decorate` —— 换错了方法它一声不响，只是永远不生效。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 揭示状态存在 DOM 上，不进节点
 * ══════════════════════════════════════════════════════════════════════════
 * 「有没有被点开」是**读者此刻的状态**，不是内容。写进节点的话它会被序列化、存进
 * 数据库、跟着文档一起复制 —— 于是「我点开看了一眼」变成了一次对文章的修改。
 *
 * 所以它挂在元素的属性上（`data-spoiler`）。这样做的前提是 **Lexical 不会重建
 * 这个元素**：`updateDOM` 返回 false 表示「这个 DOM 还能用，别动它」，节点对象
 * 换了（撤销、重做）也仍然按 key 复用同一个元素。所以属性活得下来。
 *
 * 代价要说清楚：**它活得下来，但不保证永远**。元素万一被重建（换主题导致的整树
 * 重挂载之类），那一条会退回盖着的样子。这个代价可以接受 —— 它本来就是一次性的
 * 阅读状态，退回盖着是安全的那个方向。
 */

const HIDDEN = "hidden";
const SHOWN = "shown";

/** 元素当前的揭示状态。 */
function isShown(element: Element): boolean {
  return element.getAttribute("data-spoiler") === SHOWN;
}

export function installSpoilerRenderer(): void {
  (
    SpoilerNode.prototype as unknown as {
      createDOM: (config: unknown) => HTMLElement;
    }
  ).createDOM = function (): HTMLElement {
    const element = document.createElement("span");

    element.setAttribute("data-spoiler", HIDDEN);
    /*
      编辑态标记。`content.css` 里 `[data-spoiler]` 一格是给读者看的：底色与字色同值，
      内容被盖住。作者不能照同一个样子 —— 看不见刚打的字，「点了剧透按钮没反应」与
      「点了但字被盖住了」在屏幕上就是同一幅画面。

      本方法只有编辑器走。前台的正文由 `rich-content/core.tsx` 自己渲染，不经过
      Lexical 的 DOM，所以该属性只会落在编辑器一份上，正好当判据用。
    */
    element.setAttribute("data-spoiler-editing", "");
    /*
      ⚠️ 它是一条**行内**元素（实测 `isInline() === true`），所以它会躺在正文
      中间。`title` 是作者之外的人唯一能知道「这块能点」的地方 —— 没有它，读者
      看到的只是一块黑条，不知道那是什么意思。
    */
    element.setAttribute("title", "点击揭示或隐藏");

    element.addEventListener("click", () => {
      /*
        ⚠️ 拖选文字时要放行。

        按住鼠标从黑条上划过去也会触发 click，而那一下是「我要选这段」，
        不是「我要揭示」。判据用选区是否折叠 —— 划完之后选区是非折叠的。
      */
      const selection = window.getSelection();

      if (selection && !selection.isCollapsed) return;

      element.setAttribute("data-spoiler", isShown(element) ? HIDDEN : SHOWN);
    });

    return element;
  };

  /*
    退格键要能删掉整个剧透。

    Lexical 在光标位于一个元素节点开头、按下退格时调 `collapseAtStart()`：返回真
    表示「归本节点处理」，框架不再往下找。`ElementNode` 上的默认实现返回假，于是
    框架继续往上找 —— 上面的段落还在，按键就被段落吃掉了。

    症状正是「内容逐字删光之后，该格还在，而且再也删不掉」：剧透已经空了，但没有
    任何一条路径会让节点自己消失。

    覆写之后，在剧透开头按一次退格即可把整个节点摘掉。用的是上游在 `ElementNode`
    上写的同一个名字与同一个签名，所以框架调得到。
  */
  (
    SpoilerNode.prototype as unknown as {
      collapseAtStart: () => boolean;
    }
  ).collapseAtStart = function (this: { remove: () => void }): boolean {
    this.remove();

    return true;
  };
}
