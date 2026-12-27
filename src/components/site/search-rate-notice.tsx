"use client";

import { TriangleAlertIcon } from "lucide-react";
import * as React from "react";

import { useToast } from "@/components/feedback/toast";

/**
 * 搜索被限流时页面上那块提示，以及那一次 toast。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么判定不在这里
 * ══════════════════════════════════════════════════════════════════════════
 * ⚠️ **这个组件不做任何拦截决策。** 它拿到的 `scope` 与 `retryAfterSeconds` 是服务端
 * 算好的 —— 搜索在那一边就**没有执行**，页面渲染出来时结果已经从缺了。
 *
 * 前端自己看计数器再决定拦不拦，等于把闸装在被拦的人手里：绕过它只需要禁用 JS。
 * 所以这里只负责「把服务端的结论说出来」，而不是「判断要不要说」。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么既有 toast 又有那块静态提示
 * ══════════════════════════════════════════════════════════════════════════
 * toast 是「刚刚发生了一件事」—— 它出现、四秒后消失，正好匹配「你这次搜索被挡了」
 * 这个瞬间。而「还要等 42 秒」是一个**持续有效**的事实：盯着一个已经空掉的页面，
 * 光靠一条闪过去的提示记不住还剩多久。
 *
 * 两者说的是同一件事的两面，所以都在。
 */
export function SearchRateNotice({
  scope,
  retryAfterSeconds,
}: {
  scope: "user" | "ip" | "server";
  retryAfterSeconds: number;
}) {
  const toast = useToast();

  /*
    `scope === "server"` 与另外两档说的话不一样。

    「搜索得太频繁了」是对**这位访客**说的，而服务器那一档根本不是他的问题 ——
    是同时段的总量满了。对一个人说「你搜得太频繁」而其实不是他，会让他去改自己的
    行为（少搜几次），而那对现状毫无帮助。
  */
  const title =
    scope === "server" ? "搜索服务繁忙" : "搜索过于频繁";

  /*
    ⚠️ 只在挂载时弹一次。依赖数组留空而不是带上 `toast`：那个对象每次渲染都是新的，
    带上它会让这条提示在每次重渲染时重新弹一遍。
  */
  const fired = React.useRef(false);

  React.useEffect(() => {
    if (fired.current) return;
    fired.current = true;

    /*
      ⚠️ 用 `toast.toast({ variant })` 而不是 `toast.warning(...)`。

      项目那套接口只有 `success` / `error` / `info` 三个便捷方法，其余变体（包括
      `caution`）要走通用入口。`caution` 正是这里要的那一档：它不是「出错了」，
      而是「你碰到了一个限制」—— 与 `error` 区分开，免得读者以为站点坏了。
    */
    toast.toast({
      variant: "caution",
      title,
      description: `请在 ${retryAfterSeconds} 秒后再试。`,
    });
  }, [toast, title, retryAfterSeconds]);

  return (
    <div
      role="alert"
      className="flex items-start gap-3 rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3.5"
    >
      <TriangleAlertIcon
        className="mt-0.5 size-4 shrink-0 text-amber-600 dark:text-amber-500"
        aria-hidden="true"
      />

      <div className="min-w-0">
        <p className="text-sm font-medium">{title}</p>
        <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
          {scope === "server"
            ? "当前搜索请求较多，暂时无法处理新的查询。"
            : "短时间内发起的搜索次数超过了本站允许的上限。"}
          请在 {retryAfterSeconds} 秒后再试。
        </p>
      </div>
    </div>
  );
}
