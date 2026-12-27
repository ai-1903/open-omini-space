"use client";

import * as React from "react";

import {
  readCommentDraft,
  writeCommentDraft,
  type CommentDraft,
} from "@/lib/comment-draft";

/**
 * 把 localStorage 里的评论草稿接进 React。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么是 `useSyncExternalStore`，而不是「挂载后 setState」
 * ══════════════════════════════════════════════════════════════════════════
 * 那种写法（`useEffect(() => setX(readDraft()), [])`）有两个毛病，第二个是致命的：
 *
 *   1. 它被 React 的 lint 规则直接拦下（`set-state-in-effect`）—— 在 effect 里同步
 *      setState 会触发级联渲染，而这里本来没有必要渲染两次。
 *   2. 它只能解决「挂载」，解决不了**变更**。同一个人在另一个标签页里清掉了草稿、
 *      或者点了提交，当前这个页面不会知道。
 *
 * `useSyncExternalStore` 是 React 为「React 之外的数据源」准备的正规入口，正好对上
 * localStorage：它自带 `getServerSnapshot`，于是**服务端渲染那一次拿到的是「没有草稿」**，
 * 首屏 HTML 与客户端第一次渲染一致（不会水合不匹配），随后再切到真实值。本项目对
 * 侧边栏折叠与编辑器工具栏的持久化用的是同一套，见 `use-editor-toolbar.ts`。
 *
 * ── 为什么必须有那份缓存 ────────────────────────────────────────────────
 * `getSnapshot` 的返回值会被 React 用 `Object.is` 比对，**返回一个新对象就等于说
 * 「数据一直在变」**，那会让 React 无限重渲染。所以每一种键只解析一次、结果存在
 * `snapshots` 里，`getSnapshot` 反复调用返回的是同一个引用。写入与外部变更各自负责
 * 让对应那份缓存失效 —— 这是这个 hook 里唯一需要小心的地方。
 */

const CHANGE_EVENT = "comment-draft-change";

/** 键 → 已解析的草稿。`undefined` 表示「还没读过」，`null` 表示「读过，没有」。 */
const snapshots = new Map<string, CommentDraft | null>();

/** 已经订阅过的键。同一个人可能同时开着顶层表单与若干回复框，各自订阅同一个键不该重复监听。 */
const listeners = new Set<() => void>();

function cacheKey(articleId: string, parentId: string | null): string {
  return parentId ? `${articleId}:${parentId}` : articleId;
}

function subscribe(onChange: () => void) {
  listeners.add(onChange);

  /*
    `storage` 事件只在**其它**标签页触发，本页的写入要靠下面那个自定义事件 —— 少了它，
    同一页里两个共用同一个键的表单（比如顶层表单与它自己的回复框不会共用，但同一条评论
    被打开两次时是可能的）会有一边看不到变化。
  */
  function onStorage(event: StorageEvent) {
    if (event.key === null || event.key.startsWith("comment-draft:")) {
      snapshots.clear();
      onChange();
    }
  }

  function onLocalChange() {
    onChange();
  }

  window.addEventListener("storage", onStorage);
  window.addEventListener(CHANGE_EVENT, onLocalChange);

  return () => {
    listeners.delete(onChange);
    window.removeEventListener("storage", onStorage);
    window.removeEventListener(CHANGE_EVENT, onLocalChange);
  };
}

function readSnapshot(articleId: string, parentId: string | null): CommentDraft | null {
  const key = cacheKey(articleId, parentId);
  const cached = snapshots.get(key);

  if (cached !== undefined) return cached;

  const value = readCommentDraft(articleId, parentId);
  snapshots.set(key, value);

  return value;
}

/** 服务端没有 localStorage，所以服务端快照恒为「没有草稿」。 */
function serverSnapshot(): CommentDraft | null {
  return null;
}

export function useCommentDraft(
  articleId: string,
  parentId: string | null,
): {
  draft: CommentDraft | null;
  save: (draft: CommentDraft) => void;
} {
  const draft = React.useSyncExternalStore(
    subscribe,
    () => readSnapshot(articleId, parentId),
    serverSnapshot,
  );

  const save = React.useCallback(
    (value: CommentDraft) => {
      writeCommentDraft(articleId, parentId, value);

      /*
        写入之后必须让缓存失效并通知，否则 `getSnapshot` 会继续返回旧对象，界面看起来
        像是没保存 —— 而它已经写进去了。这里**不能**只 `onChange()`，因为快照本身还
        缓存着旧值。
      */
      snapshots.delete(cacheKey(articleId, parentId));
      for (const listener of listeners) listener();
    },
    [articleId, parentId],
  );

  return { draft, save };
}
