import { sanitizeSerializedJSON } from "@haklex/rich-headless";
import * as React from "react";

import { RichContent, type Node } from "@/components/rich-content";
import { CONTENT_NODES } from "@/lib/lexical/config";
import { cn } from "@/lib/utils";

/**
 * 前台正文。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它此前是「投影成 Markdown 再渲染」，后来是「只读的 LexicalComposer」
 * ══════════════════════════════════════════════════════════════════════════
 * 两条路各缺一半，而缺的那一半正好是对方的优点：
 *
 *   投影成 Markdown  服务端有内容（SEO、RSS 拿得到），但表达不了块级对齐、提示区、
 *                    公式、剧透、照片组 —— 作者设了，前台看不到
 *   只读 composer    保真，但服务端出一个空壳（Lexical 的 React 树是挂载之后才
 *                    渲染的，实测过），而且为了那一个布尔值要把编辑器运行时拖进前台
 *
 * 现在走 `RichContent`：把 Lexical state 递归成 React 元素的纯函数。服务端能出内容、
 * 浏览器里保留交互、每个块带 `data-node-index` 锚点（评论引用要用）、而前台不需要
 * 编辑器运行时。
 *
 * 它不再有那几个插件（ListPlugin、TablePlugin、CodeHighlightPlugin、AlignLastPlugin、
 * AutoLinkCardPlugin）。它们做的事一件没少，只是换了位置：列表与表格在 RichContent
 * 的分支里，代码高亮走 PrismTokenizer 现算，两端分散读节点状态里的 alignLast，
 * 自动链接卡在渲染时判一次。少掉的只有编辑器运行时，那是有意的。
 */
export function ContentBody({
  /** 序列化后的 Lexical state。 */
  document,
  className,
}: {
  document: string;
  className?: string;
}) {
  const state = React.useMemo(() => parse(document), [document]);

  if (state === null) return null;

  return (
    <div className={cn("relative text-base leading-7", className)}>
      <RichContent state={state} />
    </div>
  );
}

/**
 * 把存着的字符串变成一棵能渲染的树。
 *
 * ⚠️ 坏文档要降级，不能抛。这里是读者那一路 —— 它抛异常等于整篇文章 500。而正文
 * 可能坏的原因有好几种：迁移漏了一行、有人手工改过库、格式标记与内容对不上
 * （content_format 写着 lexical 而内容是 Markdown）。
 *
 * 两道：先过节点白名单（不认识的节点类型就地拆掉，那是「少一个块」而不是
 * 「少一篇文章」），不是 JSON 就当成一段纯文本。
 */
function parse(value: string): { children: Node[] } | null {
  if (value === "") return null;

  try {
    const sanitized = sanitizeSerializedJSON(value, { nodes: CONTENT_NODES });
    const root = (JSON.parse(sanitized) as { root?: { children?: unknown } } | null)?.root;

    if (root && Array.isArray(root.children)) return root as { children: Node[] };
  } catch {
    // 不是 JSON —— 落到下面按纯文本处理。
  }

  return {
    children: [
      {
        children: [
          {
            detail: 0,
            format: 0,
            mode: "normal",
            style: "",
            text: value,
            type: "text",
            version: 1,
          },
        ],
        direction: null,
        format: "",
        indent: 0,
        textFormat: 0,
        textStyle: "",
        type: "paragraph",
        version: 1,
      },
    ],
  };
}
