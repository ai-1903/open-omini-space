"use client";

import { CheckIcon, CircleAlertIcon, CopyIcon } from "lucide-react";
import * as React from "react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/**
 * 「复制这一段文字」的小按钮。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么值得单独一个组件
 * ══════════════════════════════════════════════════════════════════════════
 * 它出现的每一处都有一串**不能手抄**的东西：一枚 64 字符的 client secret、
 * 一个 OIDC 端点地址。抄错一个字符的症状是「接入方说密钥不对」「请求打到 404」——
 * 一次要查很久、而根因在抄写而不是在代码的故障。
 *
 * 所以这段逻辑有两个要求，写第二遍很容易漏掉其中一个：
 *
 *   1. **点完要有反馈**（不然人会以为没点到，然后手动选）
 *   2. **失败时不能报错** —— 剪贴板 API 在非安全上下文（`http://` 的局域网地址）
 *      会直接抛。而开发时完全可能是那样访问的。失败就什么都不做：
 *      要复制的东西就在上面，手动选也一样，不值得为此弹一个错误。
 *
 * 第二点尤其容易在重写时被忘掉 —— 忘了它就变成「点一下复制，控制台报个错」，
 * 而那看起来像功能坏了。
 */
export function CopyButton({
  value,
  label = "复制",
  withText = false,
  className,
}: {
  value: string;
  /** 无障碍标签。每页可能有好几个，所以要能说清复制的是哪一个。 */
  label?: string;
  /**
   * 显示「复制 / 已复制」的文字。
   *
   * 默认只有图标 —— 列表里一列按钮带文字会很吵。但**密钥那一处要开**：
   * 那种「只出现一次、丢了就得重新轮换」的东西，一个图标的变化不够让人安心，
   * 而这两个字是零成本的。
   */
  withText?: boolean;
  className?: string;
}) {
  const [state, setState] = React.useState<"idle" | "copied" | "failed">("idle");

  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setState("copied");
    } catch {
      /*
        剪贴板 API 在非安全上下文会直接抛错。按钮上给失败图标与读屏反馈，
        不弹窗、不阻塞页面 —— 要复制的内容就在旁边，手动选择同样可用。
      */
      setState("failed");
    }

    window.setTimeout(() => setState("idle"), 2000);
  }

  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      onClick={() => void copy()}
      aria-label={label}
      className={className}
    >
      {state === "copied" ? (
        <CheckIcon className="size-3.5" />
      ) : state === "failed" ? (
        <CircleAlertIcon className="size-3.5 text-destructive" />
      ) : (
        <CopyIcon className="size-3.5" />
      )}

      {withText ? (
        <span>
          {state === "copied" ? "已复制" : state === "failed" ? "复制失败" : "复制"}
        </span>
      ) : null}

      {/*
        `label` 一律留成 sr-only：不带文字时它是这个按钮**唯一**的可读名字，
        带文字时它补上「复制的是什么」（页面上可能有好几个复制按钮）。
      */}
      <span className="sr-only">{label}</span>
      <span aria-live="polite" className="sr-only">
        {state === "copied"
          ? "已复制到剪贴板"
          : state === "failed"
            ? "复制失败，请手动选择内容"
            : ""}
      </span>
    </Button>
  );
}

/**
 * 代码块右上角的「拷贝」按钮。
 *
 * 与通用 `CopyButton` 的差别在出现时机与外观：
 *
 *   · 默认不显示。代码块供阅读，常驻按钮会在每块右上角插入与内容无关的方片。
 *     仅当指针落在代码块上、或按钮获得焦点时出现。
 *   · 默认只有图标。悬停按钮后才展开「拷贝」文字，平时占用位置最小。
 *   · 成功显示对勾，失败显示警示图标，并通过 `aria-live` 告知读屏。
 *
 * 「指针落在代码块上」由调用方在外层添加 `group` 实现（见 `markdown.tsx` 与
 * `rich-content/core.tsx`）；本组件不判断几何位置。
 */
export function CodeBlockCopyButton({
  value,
  className,
}: {
  /** 整段代码的纯文本。 */
  value: string;
  className?: string;
}) {
  const [state, setState] = React.useState<"idle" | "copied" | "failed">("idle");

  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setState("copied");
    } catch {
      setState("failed");
    }

    window.setTimeout(() => setState("idle"), 2000);
  }

  return (
    <div
      className={cn(
        "inline-flex items-center opacity-0 transition-opacity duration-(--duration-base) pointer-events-none",
        "group-hover:opacity-100 group-hover:pointer-events-auto",
        "focus-within:opacity-100 focus-within:pointer-events-auto",
        className,
      )}
    >
      <Button
        type="button"
        variant="ghost"
        size="sm"
        onClick={() => void copy()}
        title="拷贝"
        aria-label="拷贝代码"
        className="group/copy h-7 gap-1 rounded-md border border-border/60 bg-background/80 px-1.5 text-xs text-muted-foreground backdrop-blur transition-colors hover:bg-background hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
      >
        {state === "copied" ? (
          <CheckIcon className="size-3.5 text-success" />
        ) : state === "failed" ? (
          <CircleAlertIcon className="size-3.5 text-destructive" />
        ) : (
          <CopyIcon className="size-3.5" />
        )}
        {/*
          文字默认收起来，悬停按钮后展开；复制结果是例外 —— 那两秒内即使指针
          已经挪开，也要让人看见「已复制 / 拷贝失败」。
        */}
        <span
          className={cn(
            "whitespace-nowrap",
            state === "idle"
              ? "hidden group-hover/copy:inline"
              : "inline",
          )}
        >
          {state === "copied" ? "已复制" : state === "failed" ? "失败" : "拷贝"}
        </span>
      </Button>
      <span aria-live="polite" className="sr-only">
        {state === "copied"
          ? "代码已拷贝到剪贴板"
          : state === "failed"
            ? "拷贝失败，请手动选择代码"
            : ""}
      </span>
    </div>
  );
}
