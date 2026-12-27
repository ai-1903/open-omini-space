"use client";

import * as React from "react";
import type { LexicalEditor } from "lexical";
import type { ReviewBlock } from "@/lib/lexical/review-nodes";

export type DigestField = "title" | "excerpt" | "feed" | "subtitle" | "slug";
type DigestContentKind = "article" | "essay" | "page";
type ReviewPanelStatus = "idle" | "loading" | "ready" | "error";
type ReviewGroupType = "supplement" | "remove" | "polish" | "typography";
type ReviewSuggestionOrigin = "semantic" | "typography";
type ReviewTextAnchor = { start: number; end: number };
type ReviewNodeSpan = { node_id: string; start: number; end: number };

export type DigestFeedValues = {
  title: string;
  content: string;
};

export type DigestFieldView = {
  status: "idle" | "loading" | "done" | "error";
  message: string;
  undoValue: string | null;
  undoFeed: DigestFeedValues | null;
};

export type DigestWriteResult =
  | { ok: true; previous?: DigestFeedValues }
  | { ok: false; message: string };

export type DigestController = {
  fields: readonly DigestField[];
  visible: (field: DigestField) => boolean;
  view: (field: DigestField) => DigestFieldView;
  run: (field: DigestField) => void;
  undo: (field: DigestField) => void;
};

export type ReviewSuggestion = {
  id: string;
  type: ReviewGroupType;
  target: string;
  replacement: string;
  reason: string;
  origin?: ReviewSuggestionOrigin;
  anchor?: ReviewTextAnchor | null;
  node?: ReviewNodeSpan | null;
  spans?: readonly ReviewNodeSpan[];
  rule?: string;
};

export type ReviewPanelView = {
  status: ReviewPanelStatus;
  message: string;
  next: string;
  suggestions: readonly ReviewSuggestion[];
  done: readonly string[];
  text: string;
  truncated: boolean;
  fullLength: number;
  semanticError: string;
};

export type ReviewController = {
  visible: boolean;
  view: ReviewPanelView;
  notice: string;
  located: string;
  locateMiss: string;
  run: () => void;
  locate: (id: string) => void;
  apply: (id: string) => void;
};

/** 空闲的字段状态，与 `DIGEST_IDLE_VIEW` 同值。 */
const IDLE_FIELD_VIEW: DigestFieldView = {
  status: "idle",
  message: "",
  undoValue: null,
  undoFeed: null,
};

/** 空闲的审核状态，与 `REVIEW_IDLE_VIEW` 同值。 */
const IDLE_REVIEW_VIEW: ReviewPanelView = {
  status: "idle",
  message: "",
  next: "",
  suggestions: [],
  done: [],
  text: "",
  truncated: false,
  fullLength: 0,
  semanticError: "",
};

export const DIGEST_EMPTY_RESULT_MESSAGE = "未生成内容";

export const DIGEST_SLUG_TAKEN_MESSAGE = "该地址已被占用，请另填。";

export const FEED_PANEL_COPY = {
  sectionTitle: "推流优化",
  titleLabel: "推流优化标题",
  summaryLabel: "推流优化摘要",
} as const;

/**
 * 推流写入的两个值与被覆盖的两个旧值。
 *
 * 纯函数，无 AI 依赖，与真实现同形：一次点击改两列、撤销改回两列。
 */
export function digestFeedWrite(input: {
  current: DigestFeedValues;
  value: string;
  feed: DigestFeedValues | null;
}): { next: DigestFeedValues; previous: DigestFeedValues } {
  return {
    next: {
      title: input.value,
      content: input.feed === null ? input.current.content : input.feed.content,
    },
    previous: { title: input.current.title, content: input.current.content },
  };
}

export function DigestFieldButton(_props: { field: DigestField; view: DigestFieldView; onRun: () => void }) {
  return null;
}

export function DigestFieldNotice(_props: { view: DigestFieldView; undoLabel: string; onUndo: () => void }) {
  return null;
}

export function ReviewPanel(_props: { controller: ReviewController }) {
  return null;
}

export function AiRewriteLayer(_props: { title: string | null }) {
  return null;
}

/** 无可用字段，也不订阅任何配置。 */
export function useDigest(
  input: {
  kind: DigestContentKind;
  readTitle: () => string;
  readFullText: () => string;
  readValue: (field: DigestField) => string;
  writeValue: (
    field: DigestField,
    value: string,
    feed: DigestFeedValues | null,
  ) => Promise<DigestWriteResult>;
},
): DigestController {
  void input;

  return React.useMemo(
    () => ({
      fields: [],
      visible: () => false,
      view: () => IDLE_FIELD_VIEW,
      run: () => {},
      undo: () => {},
    }),
    [],
  );
}

/** 审核区不显示，控制器保持空闲。 */
export function useReview(
  input: {
  readFullText: () => string;
  readReviewNodes?: () => readonly ReviewBlock[] | null;
  locateSuggestion: (suggestion: ReviewSuggestion) => boolean;
  applySuggestion: (suggestion: ReviewSuggestion) => boolean;
},
): ReviewController {
  void input;

  return React.useMemo(
    () => ({
      visible: false,
      view: IDLE_REVIEW_VIEW,
      notice: "",
      located: "",
      locateMiss: "",
      run: () => {},
      locate: () => {},
      apply: () => {},
    }),
    [],
  );
}

/** 不定位、不写回：正文没变过，也就无从提示「原文已变化」。 */
export function selectReviewTarget(_editor: LexicalEditor, _target: ReviewSuggestion | string): boolean {
  return false;
}

/** 同上，返回假值表示未写入。 */
export function applyReviewSuggestion(_editor: LexicalEditor, _suggestion: ReviewSuggestion): boolean {
  return false;
}

/** 按建议改纯文本正文。关闭时不改，返回空标记由调用方提示原文已变化。 */
export function reviewReplaceText(_text: string, _suggestion: ReviewSuggestion): string | null {
  return null;
}

/** 片段位置查询。关闭时无结果。 */
export function reviewTargetIndex(_text: string, _target: string): number | null {
  return null;
}

/** 纯文本正文的定位下标。关闭时无结果。 */
export function reviewLocateTextIndex(_text: string, _suggestion: ReviewSuggestion): number | null {
  return null;
}
