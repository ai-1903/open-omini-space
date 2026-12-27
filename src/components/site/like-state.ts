"use client";

import * as React from "react";

import type { LikeTarget } from "@/lib/services/likes";

/**
 * 点赞态的一份共享来源。
 *
 * 为什么需要：同一篇文章的点赞出现在两处 —— 二级导航栏右侧一格，以及标题下面一行。
 * 两处各是一个 LikeButton，各有各的 useState，点了其中一个另一个不动。并非样式问题，
 * 是两份状态。
 *
 * 形状：一个模块级的 Map，按 `kind:id` 分键，配一个订阅集合，用 useSyncExternalStore
 * 接进 React。项目里评论草稿与文章目录两处都是同一种写法。
 *
 * 服务端不读该状态：模块级状态在服务端是跨请求共享的，所以读取一律经
 * getServerSnapshot —— 后者在服务端与水合期走的是组件自身的初值，Map 一个字节都不读。
 * getSnapshot 只在客户端被调用。
 */

export type LikeState = {
  liked: boolean;
  count: number;
};

const states = new Map<string, LikeState>();
const listeners = new Set<() => void>();

function keyOf(target: LikeTarget): string {
  return `${target.kind}:${target.id}`;
}

/**
 * 写。一处点了赞，两处一起变。
 *
 * 计数一律用服务端回传的值，不在本地加减 —— 取消删的是「该来源的全部行」，减几只有
 * 服务端知道。见 LikeButton 里的说明。
 */
export function writeLikeState(target: LikeTarget, state: LikeState): void {
  states.set(keyOf(target), state);

  for (const listener of listeners) listener();
}

/**
 * 读。首次调用时把组件自身的初值种进 Map，此后两处读同一个对象。
 *
 * 返回的对象必须是同一个引用，否则 useSyncExternalStore 会一直判定「变了」而不停重渲。
 * 种进 Map 之后每次拿到的是存好的对象，天然满足。
 */
export function useLikeState(target: LikeTarget, initial: LikeState): LikeState {
  const key = keyOf(target);

  const fallback = React.useMemo(
    () => ({ liked: initial.liked, count: initial.count }),
    [initial.liked, initial.count],
  );

  const subscribe = React.useCallback((onChange: () => void) => {
    listeners.add(onChange);

    return () => {
      listeners.delete(onChange);
    };
  }, []);

  const getSnapshot = React.useCallback(() => {
    const current = states.get(key);
    if (current) return current;

    states.set(key, fallback);

    return fallback;
  }, [key, fallback]);

  return React.useSyncExternalStore(subscribe, getSnapshot, () => fallback);
}
