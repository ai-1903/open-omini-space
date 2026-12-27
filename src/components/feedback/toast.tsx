"use client";

import {
  CheckCircle2Icon,
  CircleAlertIcon,
  InfoIcon,
  OctagonAlertIcon,
  TriangleAlertIcon,
  XIcon,
} from "lucide-react";
import * as React from "react";

import { motionDurationMs } from "@/lib/motion";
import { cn } from "@/lib/utils";

/**
 * Toast notifications.
 *
 * Hand-rolled rather than built on Base UI's Toast primitive, because that
 * primitive has no `pauseOnHover` — and pausing on hover is a requirement here.
 * The timing logic below is the whole reason: a toast that resets its timer on
 * hover would still vanish mid-read, so remaining time is tracked explicitly.
 *
 * Behaviour: bottom-right, 4s auto-dismiss, hover lifts the card slightly and
 * freezes the countdown, leaving resumes from whatever was left.
 */

/**
 * 提示的语气。
 *
 * 与 `components/site/article-banner.tsx` 的 `BannerTone`、以及
 * `components/media/age-mask.tsx` 是**同一套语义色**（见 `lib/settings/theme.ts`
 * 的 `SEMANTIC_TOKENS`）。三个地方各写一套色值的后果，站主 2026-09-13 一次撞见：
 * 同一个「成功」在提示条里是绿、在 Toast 里是另一个绿，而后者根本不受
 * 「外观 → 色彩」控制。
 *
 * ⚠️ 正名六个 + 同义名若干（`info` / `tip` / `error`）—— 调用点各有各的叫法，
 * 硬统一要改几十处而那几个词并无歧义。同义名与正名指向同一个色。
 */
export type ToastVariant =
  | "note"
  | "info"
  | "success"
  | "tip"
  | "warning"
  | "caution"
  | "error"
  | "important"
  | "neutral";

export type Toast = {
  id: string;
  title: string;
  description?: string;
  variant: ToastVariant;
  /** Milliseconds before auto-dismiss. Defaults to 4000. */
  duration?: number;
};

type ToastContextValue = {
  toast: (input: Omit<Toast, "id"> & { id?: string }) => string;
  success: (title: string, description?: string) => string;
  error: (title: string, description?: string) => string;
  info: (title: string, description?: string) => string;
  /**
   * 警告。
   *
   * ⚠️ 它此前**没有**快捷方法，而 `variant` 里一直有 `"warning"` 那一档（样式也在
   * 下面那张表里）—— 也就是「能画，但没人方便画」。加它是因为后台会话失效那条提示
   * 正好落在这一档：那不是错误（用户什么也没做错），也不是信息（它要求他做一件事）。
   */
  warning: (title: string, description?: string) => string;
  dismiss: (id: string) => void;
};

const ToastContext = React.createContext<ToastContextValue | null>(null);

const DEFAULT_DURATION = 4000;

/*
 * 退场动画跑多久之后才卸载节点。
 *
 * 这里原本写死 180ms，而退出过渡用的是 `duration-200`（现在是 `--duration-base`，
 * 200ms）—— 两个数各写各的，于是最后 20 毫秒的动画从来没被渲染出来过。界面看起来
 * 完全正常，所以它一直没被发现。
 *
 * 现在是同一个 token 的两处消费点：过渡在 className 里读 `--duration-base`，
 * 卸载定时器在下面用 `motionDurationMs` 读同一个值。
 */

let idCounter = 0;

/**
 * Generates a unique id for a toast.
 *
 * `crypto.randomUUID()` is only present in a secure context, which means it is
 * missing when the dev server is opened over a LAN address such as
 * `http://10.0.1.1:5500` — browsers expose `crypto` but not `randomUUID` over
 * plain HTTP. Calling it unguarded threw a TypeError right after a save
 * succeeded, so the write worked but the confirmation never appeared.
 *
 * `getRandomValues` IS available in insecure contexts, so it is the preferred
 * fallback; a counter guarantees uniqueness even if both are missing.
 */
function createToastId(): string {
  if (typeof crypto !== "undefined") {
    if (typeof crypto.randomUUID === "function") {
      return crypto.randomUUID();
    }

    if (typeof crypto.getRandomValues === "function") {
      const bytes = crypto.getRandomValues(new Uint8Array(8));
      return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
    }
  }

  idCounter += 1;
  return `toast-${Date.now()}-${idCounter}`;
}

export function useToast(): ToastContextValue {
  const context = React.useContext(ToastContext);

  if (!context) {
    throw new Error("useToast must be used inside <ToastProvider>.");
  }

  return context;
}

export function useOptionalToast(): ToastContextValue | null {
  return React.useContext(ToastContext);
}

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = React.useState<Toast[]>([]);
  // Toasts that are animating out, kept mounted so the animation can finish.
  const [leaving, setLeaving] = React.useState<Set<string>>(new Set());

  const dismiss = React.useCallback((id: string) => {
    setLeaving((prev) => new Set(prev).add(id));

    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
      setLeaving((prev) => {
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
    }, motionDurationMs("--duration-base", 200));
  }, []);

  const toast = React.useCallback<ToastContextValue["toast"]>(
    (input) => {
      const id = input.id ?? createToastId();
      const entry: Toast = { ...input, id };

      // Newest on top, and never stack more than a handful.
      setToasts((prev) => [entry, ...prev].slice(0, 4));

      return id;
    },
    [],
  );

  const value = React.useMemo<ToastContextValue>(
    () => ({
      toast,
      dismiss,
      success: (title, description) =>
        toast({ title, description, variant: "success" }),
      error: (title, description) =>
        toast({ title, description, variant: "error" }),
      info: (title, description) =>
        toast({ title, description, variant: "info" }),
      warning: (title, description) =>
        toast({ title, description, variant: "warning" }),
    }),
    [toast, dismiss],
  );

  return (
    <ToastContext.Provider value={value}>
      {children}
      <ToastViewport toasts={toasts} leaving={leaving} onDismiss={dismiss} />
    </ToastContext.Provider>
  );
}

function ToastViewport({
  toasts,
  leaving,
  onDismiss,
}: {
  toasts: Toast[];
  leaving: Set<string>;
  onDismiss: (id: string) => void;
}) {
  return (
    <div
      // `role="region"` with a label rather than `aria-live` on the container:
      // each toast announces itself, and a live region wrapping a list would
      // re-announce every sibling whenever one is added.
      role="region"
      aria-label="通知"
      className="pointer-events-none fixed bottom-0 right-0 z-[100] flex w-full flex-col items-end gap-2 p-4 sm:max-w-sm"
      /*
        音乐舱胶囊在移动端占住底部时，播放器会写 `--music-capsule-offset`；
        在本处把容器底部内边距加上该值，Toast 自动上移，不与胶囊重叠。桌面为 0。
      */
      style={{ paddingBottom: "calc(1rem + var(--music-capsule-offset, 0px))" }}
    >
      {toasts.map((t) => (
        <ToastCard
          key={t.id}
          toast={t}
          leaving={leaving.has(t.id)}
          onDismiss={onDismiss}
        />
      ))}
    </div>
  );
}

/**
 * 语气 → 图标与语义色类名。
 *
 * ══════════════════════════════════════════════════════════════════════════
 * ⚠️ 早先这里写死了三套颜色，与语义色系统完全脱钩（站主 2026-09-13 报的）
 * ══════════════════════════════════════════════════════════════════════════
 *
 *     success: "text-emerald-600 dark:text-emerald-400"   ← Tailwind 固定色
 *     error:   "text-destructive"                         ← shadcn 的，不在设置里
 *     info:    "text-muted-foreground"                    ← 灰的，不是蓝
 *
 * 三处的毛病是同一个：**没有走语义色变量**。于是「成功」的绿与提示条里的绿不是同一个绿，
 * 而站主在「外观 → 色彩」里改语义色时，Toast 纹丝不动 —— 他改了设置却看不出变化，
 * 只能怀疑设置没保存。
 *
 * ⚠️ `text-note` / `border-l-caution` 这些类名能成立，是因为 `app/globals.css` 的
 * `@theme inline` 里把六个语义色都注册成了 `--color-*`。漏注册哪一个，对应的类名会
 * **静默失效**（Tailwind 不报错，只是不生成那条规则），图标退回继承色。
 * `scripts/probe-semantic-colors.ts` 会检查每个 token 都注册了。
 */
const VARIANT_STYLES: Record<
  ToastVariant,
  { icon: typeof InfoIcon; accent: string; iconColor: string }
> = {
  note: {
    icon: InfoIcon,
    accent: "border-l-note",
    iconColor: "text-note",
  },
  info: {
    icon: InfoIcon,
    accent: "border-l-note",
    iconColor: "text-note",
  },

  success: {
    icon: CheckCircle2Icon,
    accent: "border-l-success",
    iconColor: "text-success",
  },
  tip: {
    icon: CheckCircle2Icon,
    accent: "border-l-success",
    iconColor: "text-success",
  },

  warning: {
    icon: TriangleAlertIcon,
    accent: "border-l-warning",
    iconColor: "text-warning",
  },

  caution: {
    icon: OctagonAlertIcon,
    accent: "border-l-caution",
    iconColor: "text-caution",
  },
  error: {
    icon: OctagonAlertIcon,
    accent: "border-l-caution",
    iconColor: "text-caution",
  },

  important: {
    icon: CircleAlertIcon,
    accent: "border-l-important",
    iconColor: "text-important",
  },

  neutral: {
    icon: InfoIcon,
    accent: "border-l-neutral",
    iconColor: "text-neutral",
  },
};

function ToastCard({
  toast,
  leaving,
  onDismiss,
}: {
  toast: Toast;
  leaving: boolean;
  onDismiss: (id: string) => void;
}) {
  const duration = toast.duration ?? DEFAULT_DURATION;
  const { icon: Icon, accent, iconColor } = VARIANT_STYLES[toast.variant];

  /**
   * Remaining time in ms, and whether the countdown is currently running.
   *
   * Held in refs, not state: the countdown must not re-render on every tick,
   * and the values are read inside timer callbacks where a stale closure would
   * otherwise capture the initial value.
   */
  const remainingRef = React.useRef(duration);
  const startedAtRef = React.useRef<number | null>(null);
  const timerRef = React.useRef<number | null>(null);

  const clearTimer = React.useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  /** Starts (or restarts) the countdown from the current remaining value. */
  const resume = React.useCallback(() => {
    if (remainingRef.current <= 0) return;

    startedAtRef.current = Date.now();
    clearTimer();

    timerRef.current = window.setTimeout(() => {
      onDismiss(toast.id);
    }, remainingRef.current);
  }, [clearTimer, onDismiss, toast.id]);

  /** Freezes the countdown, banking however much time was left. */
  const pause = React.useCallback(() => {
    if (startedAtRef.current === null) return;

    const elapsed = Date.now() - startedAtRef.current;
    remainingRef.current = Math.max(0, remainingRef.current - elapsed);
    startedAtRef.current = null;
    clearTimer();
  }, [clearTimer]);

  React.useEffect(() => {
    // A duration of 0 means "stay until dismissed".
    if (duration > 0) resume();
    return clearTimer;
    // Intentionally runs once per toast: resume/clearTimer are stable, and
    // re-running on every render would restart the countdown.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [toast.id]);

  return (
    <div
      // `assertive` for failures so a screen reader interrupts; polite
      // otherwise, so a routine "saved" does not cut off what is being read.
      role={toast.variant === "error" ? "alert" : "status"}
      aria-live={toast.variant === "error" ? "assertive" : "polite"}
      onMouseEnter={pause}
      onMouseLeave={resume}
      onFocus={pause}
      onBlur={resume}
      className={cn(
        "pointer-events-auto w-full rounded-xl border border-border/70 border-l-2 bg-popover/95 p-3.5 shadow-lg backdrop-blur-md",
        "transition-all duration-(--duration-base) ease-exit motion-reduce:transition-none",
        // Hover lifts the card and deepens the shadow slightly.
        "hover:-translate-y-1 hover:shadow-xl",
        accent,
        leaving
          ? "translate-y-1 translate-x-2 opacity-0"
          : "animate-in fade-in slide-in-from-bottom-2",
      )}
    >
      <div className="flex items-start gap-2.5">
        <Icon className={cn("mt-0.5 size-4 shrink-0", iconColor)} />

        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium leading-snug">{toast.title}</p>
          {toast.description ? (
            <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
              {toast.description}
            </p>
          ) : null}
        </div>

        <button
          type="button"
          onClick={() => onDismiss(toast.id)}
          aria-label="关闭通知"
          className="-mr-1 -mt-0.5 rounded-md p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
        >
          <XIcon className="size-3.5" />
        </button>
      </div>
    </div>
  );
}
