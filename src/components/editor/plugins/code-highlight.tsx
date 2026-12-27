"use client";

import {
  $isCodeHighlightNode,
  $isCodeNode,
  CodeHighlightNode,
  CodeNode,
  registerCodeHighlighting,
} from "@lexical/code";
import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext";
import {
  $createTextNode,
  $getNodeByKey,
  $getSelection,
  $isLineBreakNode,
  $isRangeSelection,
  $isTabNode,
  $isTextNode,
  $onUpdate,
  mergeRegister,
  TextNode,
  type LexicalEditor,
  type LexicalNode,
  type NodeKey,
} from "lexical";
import * as React from "react";

import {
  createLowlightLexicalTokenizer,
  type LowlightLexicalTokenizer,
} from "@/lib/code-highlight";

/**
 * 代码块语法高亮。
 *
 * registerCodeHighlighting 接受自定义分词器，同时保留缩进处理与行号 gutter。
 * 该函数内部按 Prism 语言表判断语言是否可用；未在 Prism 表中的语言会提前返回，
 * 因此补充一组节点变换，用同一 lowlight 分词器完成剩余语言的高亮。
 */

const TOKENIZER = createLowlightLexicalTokenizer();

type HighlightTransformState = {
  highlighting: Set<NodeKey>;
  scheduled: boolean;
};

function highlightNodesEqual(left: LexicalNode, right: LexicalNode): boolean {
  return (
    ($isCodeHighlightNode(left) &&
      $isCodeHighlightNode(right) &&
      left.getTextContent() === right.getTextContent() &&
      left.getHighlightType() === right.getHighlightType()) ||
    ($isTabNode(left) && $isTabNode(right)) ||
    ($isLineBreakNode(left) && $isLineBreakNode(right))
  );
}

function diffHighlightNodes(
  previousNodes: LexicalNode[],
  nextNodes: LexicalNode[],
): { from: number; to: number; replacement: LexicalNode[] } {
  let leadingMatch = 0;
  while (leadingMatch < previousNodes.length) {
    if (!highlightNodesEqual(previousNodes[leadingMatch], nextNodes[leadingMatch])) {
      break;
    }
    leadingMatch++;
  }

  const previousLength = previousNodes.length;
  const nextLength = nextNodes.length;
  const maxTrailingMatch = Math.min(previousLength, nextLength) - leadingMatch;

  let trailingMatch = 0;
  while (trailingMatch < maxTrailingMatch) {
    trailingMatch++;
    if (
      !highlightNodesEqual(
        previousNodes[previousLength - trailingMatch],
        nextNodes[nextLength - trailingMatch],
      )
    ) {
      trailingMatch--;
      break;
    }
  }

  return {
    from: leadingMatch,
    to: previousLength - trailingMatch,
    replacement: nextNodes.slice(leadingMatch, nextLength - trailingMatch),
  };
}

function updateAndRetainSelection(nodeKey: NodeKey, updateFn: () => boolean): void {
  const node = $getNodeByKey(nodeKey);
  if (!$isCodeNode(node) || !node.isAttached()) return;

  const selection = $getSelection();
  if (!$isRangeSelection(selection)) {
    updateFn();
    return;
  }

  const anchor = selection.anchor;
  const anchorOffset = anchor.offset;
  const isNewLineAnchor =
    anchor.type === "element" &&
    $isLineBreakNode(node.getChildAtIndex(anchor.offset - 1));

  let textOffset = 0;
  if (!isNewLineAnchor) {
    const anchorNode = anchor.getNode();
    textOffset =
      anchorOffset +
      anchorNode
        .getPreviousSiblings()
        .reduce(
          (offset, sibling) => offset + sibling.getTextContentSize(),
          0,
        );
  }

  const hasChanges = updateFn();
  if (!hasChanges) return;

  if (isNewLineAnchor) {
    anchor.getNode().select(anchorOffset, anchorOffset);
    return;
  }

  node.getChildren().some((child) => {
    if ($isTextNode(child) || $isLineBreakNode(child)) {
      const textSize = child.getTextContentSize();
      if ($isTextNode(child) && textSize >= textOffset) {
        child.select(textOffset, textOffset);
        return true;
      }
      textOffset -= textSize;
    }
    return false;
  });
}

function refreshCodeNode(
  tokenizer: LowlightLexicalTokenizer,
  state: HighlightTransformState,
  node: CodeNode,
): void {
  if (node.getLanguage() === undefined && tokenizer.defaultLanguage !== null) {
    node.setLanguage(tokenizer.defaultLanguage);
  }

  const nodeKey = node.getKey();
  if (state.highlighting.has(nodeKey)) return;

  state.highlighting.add(nodeKey);
  if (!state.scheduled) {
    state.scheduled = true;
    $onUpdate(() => {
      state.scheduled = false;
      state.highlighting.clear();
    });
  }

  const language = node.getLanguage() || tokenizer.defaultLanguage || undefined;

  updateAndRetainSelection(nodeKey, () => {
    const current = $getNodeByKey(nodeKey);
    if (!$isCodeNode(current) || !current.isAttached()) return false;

    const nextNodes = tokenizer.$tokenize(current, language);
    const { from, to, replacement } = diffHighlightNodes(
      current.getChildren(),
      nextNodes,
    );

    if (from !== to || replacement.length > 0) {
      current.splice(from, to - from, replacement);
      return true;
    }

    return false;
  });
}

function textNodeTransform(
  tokenizer: LowlightLexicalTokenizer,
  state: HighlightTransformState,
  node: TextNode,
): void {
  const parentNode = node.getParent();
  if ($isCodeNode(parentNode)) {
    refreshCodeNode(tokenizer, state, parentNode);
  } else if ($isCodeHighlightNode(node)) {
    node.replace($createTextNode(node.getTextContent()));
  }
}

function registerLowlightFallback(
  editor: LexicalEditor,
  tokenizer: LowlightLexicalTokenizer,
): () => void {
  const state: HighlightTransformState = {
    highlighting: new Set(),
    scheduled: false,
  };

  return mergeRegister(
    editor.registerNodeTransform(CodeNode, (node) =>
      refreshCodeNode(tokenizer, state, node),
    ),
    editor.registerNodeTransform(TextNode, (node) =>
      textNodeTransform(tokenizer, state, node),
    ),
    editor.registerNodeTransform(CodeHighlightNode, (node) =>
      textNodeTransform(tokenizer, state, node),
    ),
  );
}

export function CodeHighlightPlugin() {
  const [editor] = useLexicalComposerContext();

  React.useEffect(
    () =>
      mergeRegister(
        registerCodeHighlighting(editor, TOKENIZER),
        registerLowlightFallback(editor, TOKENIZER),
      ),
    [editor],
  );

  return null;
}
