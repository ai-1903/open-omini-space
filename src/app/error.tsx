"use client";

import { useEffect } from "react";
import { TriangleAlertIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { isChunkError, tryReloadForChunkError } from "@/lib/chunk-error";

/**
 * 渲染期错误的兜底页 —— 全站共用一张。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  在这之前，这一页不存在
 * ══════════════════════════════════════════════════════════════════════════
 * `app/` 下原本只有 `not-found.tsx` 与 `unauthorized.tsx`，**没有 `error.tsx`**。
 * 于是任何一次渲染期抛错都落到 Next 的默认错误页上，而它在正式构建里是
 * `Application error: a client-side exception has occurred` —— 一句英文、没有重试
 * 入口、也不告诉访客这跟他没关。
 *
 * ── 为什么它同时管 chunk ────────────────────────────────────────────────
 * chunk 加载失败有**两条**到达路径，必须都堵上：
 *
 *   1. 发生在 React 边界**之外** —— 事件处理器里的懒加载、预取、路由切换。
 *      `window` 上的 `error` / `unhandledrejection` 接住它，那条在
 *      `instrumentation-client.ts` 里。
 *   2. 发生在边界**之内** —— 渲染某个懒加载组件时悬起（Suspense 抛出的 promise
 *      被 reject）。React 把它交给下面这个边界，也就是这一页。
 *
 * 只做第 1 条会留下一个很难查的缺口：同一类错误，有的访客自动恢复了，有的看到
 * 错误页，而两者的日志长得一样。
 *
 * ── 为什么这里不再判断一次冷却 ──────────────────────────────────────────
 * 冷却由 `lib/chunk-error.ts` 统一管，`tryReloadForChunkError()` 自己会在窗口内
 * 拒绝。这一页只负责「如果这是个 chunk 错误，就有资格去申请重载」，不做第二个判据 ——
 * 两处各写一份冷却判断，迟早会分叉成两套不同的行为。
 */
export default function Error({
  error,
  retry,
}: {
  error: Error & { digest?: string };
  retry: () => void;
}) {
  useEffect(() => {
    /*
      依赖 `error` 对象本身：同一个边界再次捕获到**同一个**错误时不会重跑，
      而捕获到一个新的错误时会重跑 —— 这正是想要的粒度。
    */
    if (isChunkError(error)) tryReloadForChunkError();
  }, [error]);

  return (
    <main className="flex min-h-dvh flex-col items-center justify-center px-6 py-16 text-center">
      <TriangleAlertIcon className="size-12 text-muted-foreground" aria-hidden />

      <h1 className="mt-6 text-2xl font-semibold tracking-tight">页面出错了</h1>

      <p className="mt-3 max-w-md text-sm leading-relaxed text-muted-foreground">
        加载这一页时出现了错误。重试通常可以恢复。
      </p>

      <Button type="button" className="mt-8" onClick={() => retry()}>
        重试
      </Button>

      {/*
        只在服务端错误带上 `digest` 时才显示。它是那一次错误的哈希，对访客没有
        意义，但让他能把它抄给我们 —— 没有它的时候不摆一个空壳出来。
      */}
      {error.digest ? (
        <p className="mt-8 font-mono text-xs text-muted-foreground/70">
          错误码：{error.digest}
        </p>
      ) : null}
    </main>
  );
}
