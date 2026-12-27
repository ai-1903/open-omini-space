"use client";

import {
  CheckIcon,
  CloudOffIcon,
  Loader2Icon,
  TriangleAlertIcon,
} from "lucide-react";
import * as React from "react";

import { cn } from "@/lib/utils";

/**
 * 保存状态。文章与随笔两个编辑器共用同一套取值。
 *
 * `idle` 与 `saved` 在显示上是同一件事（「已保存」），分开留着是因为它们的来源不同：
 * 一个是「还没开始」，一个是「刚存完，正在等这个提示淡出」。合并成一个状态会让
 * 「保存完成后延迟 1.6 秒复位」那一步无处可去 —— 复位时只能回到 `idle`，而它恰好
 * 也显示「已保存」，看起来没有差别，直到有人想给这两个时刻不同的表现。
 */
export type SaveState = "idle" | "saving" | "saved" | "error";

/**
 * 浏览器是否离线。
 *
 * ⚠️ 它**不是**一个 `SaveState`。离线是环境的事实，不是保存动作的结果 ——
 * 把它塞进那个联合类型里的话，`saving` 遇上离线该报哪一个就成了一个没有答案的问题。
 * 两者是正交的：离线时也能点保存（请求会失败并给出 `error`），而在线时也可能
 * 什么都没改。
 *
 * 用 `useSyncExternalStore` 订阅：它天然处理「服务端没有 `navigator`」这件事
 * （第三个参数就是服务端快照），也不会在 effect 里同步 setState。
 */
function useOffline(): boolean {
  return React.useSyncExternalStore(
    (notify) => {
      window.addEventListener("online", notify);
      window.addEventListener("offline", notify);

      return () => {
        window.removeEventListener("online", notify);
        window.removeEventListener("offline", notify);
      };
    },
    () => !navigator.onLine,
    // 服务端一律当作在线：那时候还没有网络可言，显示「已离线」是凭空断言。
    () => false,
  );
}

/**
 * 四种状态各自的语义色。
 *
 * ⚠️ 用语义 token（`success` / `neutral` / `caution` / `warning`），不用
 * Tailwind 的调色板色（`amber-600` 之类）。语义色会跟随「设置 - 外观 - 色彩」
 * 里站主选的那一套变，写死的颜色不会 —— 那样换主题之后这个角标会留在原地，
 * 成为页面上唯一一块没跟上肤色的地方。
 *
 * 📌 对应的 id：`success` · `secondary`（tone 是 neutral）· `caution` · `warning`。
 */
const TONE = {
  saved: "text-success",
  saving: "text-neutral",
  offline: "text-caution",
  dirty: "text-warning",
  error: "text-caution",
} as const;

type Display = {
  label: string;
  tone: keyof typeof TONE;
  icon: React.ReactNode;
};

/**
 * 决定显示哪一个。**顺序有意义**：离线和进行中压过「有没有未保存的改动」——
 * 网络断了的时候，「存在未保存的更改」是一句没有用处的信息，因为存不上去。
 */
function display(state: SaveState, dirty: boolean, offline: boolean): Display {
  if (offline) {
    return {
      label: "已离线",
      tone: "offline",
      icon: <CloudOffIcon className="size-3.5" />,
    };
  }

  if (state === "saving") {
    return {
      label: "同步中…",
      tone: "saving",
      icon: <Loader2Icon className="size-3.5 animate-spin" />,
    };
  }

  if (state === "error") {
    return {
      label: "保存失败",
      tone: "error",
      icon: <TriangleAlertIcon className="size-3.5" />,
    };
  }

  if (dirty) {
    return {
      label: "存在未保存的更改",
      tone: "dirty",
      icon: <span className="size-1.5 rounded-full bg-current" />,
    };
  }

  return {
    label: "已保存",
    tone: "saved",
    icon: <CheckIcon className="size-3.5" />,
  };
}

/**
 * 编写 / 预览切换旁的小状态标识。
 *
 * 它原本长在 `article-editor.tsx` 里，是那个文件的私有组件；随笔编辑器需要同一个
 * 东西，于是搬到这里共用 —— 理由与 `settings-primitives.tsx` 的文件头相同：同一套
 * 后台里的两处，各存一份的话改一处不会变另一处。
 */
export function SaveIndicator({
  state,
  dirty,
}: {
  state: SaveState;
  dirty: boolean;
}) {
  const offline = useOffline();
  const shown = display(state, dirty, offline);

  return (
    <span
      role="status"
      aria-live="polite"
      className={cn("flex items-center gap-1.5 text-xs", TONE[shown.tone])}
    >
      {shown.icon}
      {shown.label}
    </span>
  );
}
