"use client";

import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext";
import {
  $isElementNode,
  ParagraphNode,
  type LexicalEditor,
} from "lexical";
import * as React from "react";

import {
  $createAutoLinkCardNode,
  $isAutoLinkCardNode,
} from "@/lib/lexical/nodes/auto-link-card";
import { linkCardUrlFor } from "@/lib/link-card";

/**
 * 把「整段只有一个地址」的段落换成一张链接卡片。
 *
 * 该变换当前由探针使用。前台正文走 `RichContent`，在渲染时按链接节点的开关判一次
 * 孤行链接；编辑器不装该变换，地址保持为可修改的文本。
 *
 * 编辑器里的地址要保持为可修改的文本：作者可能想补一句话、想挪走、或者删掉。
 * 载入时换成节点，作者就再也编辑不到该行地址。
 *
 * 前台不需要编辑，因此渲染时换掉；数据库里存的始终是该行地址，节点只在渲染的一瞬
 * 存在。
 *
 * 变换只覆盖段落文字就是地址的形状（旧文档与 Markdown 导入）；链接节点的卡片
 * 开关由前台判据读取，见 `components/rich-content/core.tsx` 的 `bareUrlOf`。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么是节点变换，而不是渲染完之后扫 DOM
 * ══════════════════════════════════════════════════════════════════════════
 * 正文的 DOM 归 Lexical 管。先前那条路在渲染完之后扫 DOM、把卡片插到那一行后面 ——
 * 插入的是 Lexical 不认识的兄弟节点，它会在下一次协调时当多余的子元素清掉。症状是
 * **卡片根本不出现，而控制台一声不响**。
 *
 * 要让卡片长在某个位置上，就得让正文自己知道那儿有一张卡片。而 Lexical 里「让正文
 * 知道」的唯一方式就是节点。
 *
 * 📌 位置因此天然是对的：变换把那个段落**就地**换成卡片，它前后那些段落一个都不动。
 */

/**
 * 装那条变换。
 *
 * ⚠️ **单独导出**，与组件分开。
 *
 * 这样探针可以直接在一个无头编辑器上装它、喂一份文档、看结果 —— 而不必渲染一个
 * React 组件。这条链路（变换 → 节点 → 渲染件）先前失败过两次，而两次的症状都是
 * 「卡片不出现，控制台干净」，靠读代码看不出来。
 *
 * 📌 与 `plugins/check-list.tsx` 的 `registerCheckList` 同一个做法。
 */
export function registerAutoLinkCard(editor: LexicalEditor): () => void {
  return editor.registerNodeTransform(ParagraphNode, (node) => {
    /*
      ⚠️ 先判「这个段落里是不是只有一个东西」。

      `standaloneUrl()` 看的是**整段文字**，所以「见 https://x 那里」这种句子
      天然不匹配（文字里还有别的字）。但有一种形状它挡不住：段落里挂着一个
      `<br>` 而文字恰好是地址 —— 那种情况下换掉也不丢东西，所以不额外判。

      这里真正要挡的是**元素子节点**：一个只含一张图片、文字恰好是空串的段落
      不该被卷进来（`standaloneUrl` 对空串返回 null，已经挡住了）。
    */
    const children = node.getChildren();

    if (children.length === 0) return;

    /*
      ⚠️ 已经换过的不再管。

      变换在**每次**节点变动后都会对每个 ParagraphNode 跑一遍。换出来的
      `AutoLinkCardNode` 不是 ParagraphNode，所以它自己不会被再跑一次 ——
      但如果不判这一条，将来有人把判据放宽（例如也认「段落里只有一个链接」），
      就可能出现「换出来又被换一次」的环。

      这一条是**廉价**的：一个 `instanceof`。
    */
    if (children.some((child) => $isAutoLinkCardNode(child))) return;

    /*
      ⚠️ 只认「整段文字恰好是一个地址」，与瞬息那条路**共用同一个函数**。

      两处各写一套的话必然漂移，而漂移的症状是：同样的写法在这边变卡片、在
      那边不变，作者会以为是自己写错了。
    */
    /*
      ⚠️ 判据是**共用**的那一个（`linkCardUrlFor`），不是 `standaloneUrl`。

      那一个只管形状；这一个多问一句「抓不抓得到」（内网地址不发请求）。瞬息那条路
      用的是同一个函数 —— 两处各判各的话，同样的写法会在这边变卡片、在那边不变。
    */
    const url = linkCardUrlFor(node.getTextContent());

    if (url === null) return;

    /*
      ⚠️ 段落里如果有**别的元素**，不换。

      `getTextContent()` 会把装饰节点的文字也拼进来（图片给空串、公式给它的
      源码），所以「文字恰好是地址」并不能保证「这一段只有一个地址」。
      真去数一遍子节点，比事后解释为什么少了一张图要省事。

      📌 判据是「除文本与行内元素外没有别的」—— 链接节点是行内的，那个要放行。
    */
    const hasForeignElement = children.some(
      (child) => $isElementNode(child) && !child.isInline(),
    );

    if (hasForeignElement) return;

    node.replace($createAutoLinkCardNode(url));
  });
}

export function AutoLinkCardPlugin() {
  const [editor] = useLexicalComposerContext();

  React.useEffect(() => registerAutoLinkCard(editor), [editor]);

  return null;
}
