"use client";

import * as React from "react";

/**
 * 幂等地加载一个第三方脚本。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么不能用 `<script src>` 直接写在 JSX 里
 * ══════════════════════════════════════════════════════════════════════════
 *   1. **同一页可能有多个表单。** 文章页上每条评论都有一个回复框，而每一个回复框都
 *      可能挂着验证控件。每个各插一个 `<script>` 的话，浏览器会加载同一份脚本好几次，
 *      而其中几家（reCAPTCHA、极验）**被加载两次会报错或者行为异常**。
 *   2. **得知道它加载完了没有。** 三家的 API 都是「脚本到了才能调」，而
 *      `<script>` 标签本身不告诉 React 什么时候可以渲染控件。
 *
 * 所以这里用一个**模块级的 Map** 记住「这个地址正在加载 / 已经好了」，多个组件共享
 * 同一个 Promise。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  水合：首屏一律是 `loading`
 * ══════════════════════════════════════════════════════════════════════════
 * 服务端没有 `window`、也不该去加载第三方脚本，所以它渲染的是 `loading` 那一支
 * （通常什么都不显示）。客户端第一次渲染也必须是 `loading` —— 否则水合不匹配。
 * 真正的加载发生在 `useEffect` 里，那已经在水合之后了。
 */

const cache = new Map<string, Promise<void>>();

function load(src: string): Promise<void> {
  const existing = cache.get(src);
  if (existing) return existing;

  const promise = new Promise<void>((resolve, reject) => {
    const element = document.createElement("script");
    element.src = src;
    element.async = true;
    element.defer = true;
    element.onload = () => resolve();
    element.onerror = () => reject(new Error(`脚本加载失败：${src}`));
    document.head.appendChild(element);
  });

  /*
    失败时**从缓存里删掉**。

    留着一个永远 reject 的 Promise，这个地址就再也不会被重试 —— 而「网断了一下」
    是暂时的。删掉之后下一次挂载会重新插一个 `<script>`，那正是想要的。

    （注意：已经在等这个 Promise 的那几个组件仍然会拿到失败。这里修的是**之后**的
    挂载，不是当次。）
  */
  promise.catch(() => cache.delete(src));

  cache.set(src, promise);
  return promise;
}

export type ScriptStatus = "loading" | "ready" | "error";

/**
 * 加载一个脚本，返回它现在处于哪一档。
 *
 * 卸载时**不**移除 `<script>` 标签：它可能还被同一页的另一个表单用着，而且移除之后
 * 再挂载会重新加载一遍。那个标签留着无害。
 */
export function useScript(src: string): ScriptStatus {
  // 首屏一律 `loading`，见文件头关于水合的那一段。
  const [status, setStatus] = React.useState<ScriptStatus>("loading");

  React.useEffect(() => {
    let alive = true;

    load(src).then(
      () => {
        if (alive) setStatus("ready");
      },
      () => {
        if (alive) setStatus("error");
      },
    );

    return () => {
      alive = false;
    };
  }, [src]);

  return status;
}
