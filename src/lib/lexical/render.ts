import "server-only";

import { sanitizeSerializedJSON } from "@haklex/rich-headless";
import { $generateHtmlFromNodes } from "@lexical/html";
import { createHeadlessEditor } from "@lexical/headless";
import { withDOM } from "@lexical/headless/dom";

import { CONTENT_NODES } from "./config";

/**
 * Lexical state → HTML。**服务端直出，不走 Markdown 投影。**
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它为什么存在 —— 投影是有损的，而且损失是静默的
 * ══════════════════════════════════════════════════════════════════════════
 * 正文存的是 Lexical state，而前台此前一律先投影成 Markdown 再渲染。那条路上，
 * 编辑器里排得出来的东西**过不去**。2026-09-19 拿首装那篇示例实测，逐条：
 *
 *   标签        `<tag></tag>`              正文没了
 *   下载卡片    一行裸文字                  链接与全部字段没了
 *   链接卡片    普通链接                    封面与摘要没了
 *   对话        `> **Unknown:** …`          说话人变成字面 Unknown
 *
 * 公式、剧透、提示区、标题列表表格那些过得去 —— 所以这不是「全都丢」，是**挑着丢**，
 * 而丢的那几种在页面上看不出少了什么，只是内容不再出现。
 *
 * 投影保留着，但它现在的定位是**对外形状**（导出、feed、插件、SEO 描述），
 * 不再是前台渲染的那条路。
 *
 * ── ⚠️ 三个实测撞出来的硬约束 ───────────────────────────────────────────
 *
 *   一、**整段都得在 `withDOM` 的回调里。** 建编辑器、写内容、生成 HTML 三件都
 *   要在里面。只把最后一步包起来会抛「Unable to find an active editor state」——
 *   那句错的措辞看起来像调用方写错了，实际是 `withDOM` 换掉的全局里没有那个编辑器。
 *
 *   二、`withDOM` 只挂了 `window` / `document` / `MutationObserver`，**漏了
 *   `NodeFilter`**，而 `createTreeWalker` 用的是裸的全局。不补就抛
 *   `NodeFilter is not defined`。
 *
 *   三、`@lexical/html` 必须与 `lexical` 同版本。差一个次版本就会拖进来第二份
 *   lexical，两份实例不共享活动编辑器，症状与第一条一模一样。
 *
 * ── 为什么这里不做净化 ──────────────────────────────────────────────────
 * 产出的是 `$generateHtmlFromNodes` 从**我们自己的节点集**上生成的东西，文本节点
 * 由 Lexical 转义，属性是各节点 `createDOM` / `exportDOM` 里写死的那些。也就是说
 * 这条路上不存在「用户塞进来的一段 HTML」—— 而那正是前台那条 rehype 白名单要防的。
 *
 * ⚠️ 但**结构上的白名单仍然要有**：`sanitizeLexicalJSON` 先跑一遍，把不在
 * `CONTENT_NODES` 里的节点类型拆掉。少了它，一段手写的 JSON 能带进任意节点类型。
 */
/**
 * 把 DOM 的构造器从 window 搬到 `globalThis` 上。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  这是这一步里最要紧的一处，而它治的是一整族病
 * ══════════════════════════════════════════════════════════════════════════
 * `withDOM` 只挂了 `window` / `document` / `MutationObserver` 三个。而 Lexical 与
 * 它的各个包在**好几处**写的是**裸的全局**，不是 `window.X`：
 *
 *   `@lexical/html`   isHTMLElement(element) || isDocumentFragment(element)
 *                     判定成立才把子节点 append 进去 —— 不成立时元素**是空的**，
 *                     再被当成「无可输出」整块丢掉
 *   同上              createTreeWalker 用裸的 `NodeFilter`
 *   `@lexical/table`  isHTMLTableElement()，用的是 `HTMLTableElement`
 *
 * 三处都栽在同一个坑上，而症状各不相同、都不报错：表格整块消失、`NodeFilter is
 * not defined`、导出成空元素。补这一处比一处一处去猜快得多。
 *
 * ⚠️ 只补**缺的**（`??=`），不覆盖已有的 —— 浏览器里这些本来就在，那时代码走的
 * 是另一条分支，不该被这里改掉。
 */
function exposeDomConstructors(window: unknown): void {
  const globals = globalThis as unknown as Record<string, unknown>;
  const source = window as unknown as Record<string, unknown>;

  /*
    名单按「Lexical 与它的包会裸着用到的」挑，不是把 window 整个搬过来 ——
    全搬会把 Node 自带的同名全局（如 `Text`、`Event`）盖掉，那是另一类故障。
  */
  const names: string[] = [
    "NodeFilter",
    "Node",
    "Element",
    "HTMLElement",
    "DocumentFragment",
    "Text",
    "Comment",
    "Document",
    "DOMTokenList",
    "getComputedStyle",
  ];

  /* HTML*Element 那一族（HTMLTableElement、HTMLDivElement……）按名字前缀捞。 */
  for (const name of Object.getOwnPropertyNames(source)) {
    if (/^HTML[A-Za-z]*Element$/.test(name)) names.push(name);
  }

  for (const name of names) {
    if (globals[name] === undefined && source[name] !== undefined) {
      globals[name] = source[name];
    }
  }
}

export function renderLexicalToHtml(json: string): string {
  /* 与投影那条路同一个入口：先按节点白名单拆掉不认识的类型。 */
  let sanitized: string;

  try {
    sanitized = sanitizeSerializedJSON(json, { nodes: CONTENT_NODES });
  } catch {
    return "";
  }

  try {
    return withDOM((window) => {
      exposeDomConstructors(window);

      const editor = createHeadlessEditor({
        nodes: CONTENT_NODES,
        onError: (error) => {
          throw error;
        },
      });

      editor.setEditorState(editor.parseEditorState(sanitized));

      return editor.read(() => $generateHtmlFromNodes(editor, null));
    });
  } catch {
    /*
      与 `lexicalToMarkdown` 同一条口径：投影坏掉应当表现为「这一段没渲染出来」，
      不是一个 500。调用方要区分就用 `projectOk`。
    */
    return "";
  }
}
