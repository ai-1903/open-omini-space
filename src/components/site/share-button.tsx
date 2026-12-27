"use client";

import { CheckIcon, Share2Icon } from "lucide-react";
import * as React from "react";

import { useToast } from "@/components/feedback/toast";

/**
 * 把一条地址交给别人的按钮。
 *
 * 三个地方用它：瞬息卡片、文章详情、随笔详情。`path` 各自不同，行为完全一样 ——
 * 最初它只为瞬息写，`aria-label` 里也就写死了「这条瞬息」；三个落点都用上之后那个
 * 说法就成了错的，所以改成由传进来的 `title` 构造。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  先试系统分享，不行就复制链接
 * ══════════════════════════════════════════════════════════════════════════
 * `navigator.share` 在手机上唤起的是系统那一张分享面板（微信、备忘录、AirDrop…），
 * 那是这个按钮在手机上该有的样子。它在**桌面浏览器**上要么没有、要么行为很不一样
 * （macOS 的 Safari 有，Chrome 在 Windows 上没有），所以不能只有它一条路。
 *
 * 退路是复制链接 —— 那是「把这条地址交给别人」这个意图在桌面上的通常做法。
 *
 * ── 用户取消不是失败 ────────────────────────────────────────────────────
 * 系统分享面板关掉时 `navigator.share` 抛一个 `AbortError`。**那正是这个按钮的预期
 * 用法之一**（打开看了一眼决定不分享），把它当成错误去提示，或者退到「已复制」，
 * 都是在替用户做一件他没要求的事。所以那一种直接返回。
 *
 * 其它错误（权限、平台限制）才继续往复制那条路走。
 *
 * ── 地址是**点击时**才拼的 ──────────────────────────────────────────────
 * 传进来的是路径（`/trice/<id>`），绝对地址在点击那一刻用 `window.location.origin`
 * 拼出来。这样服务端不需要知道自己对外是什么域名 —— 那件事在反向代理、容器端口、
 * 预览域名之间其实一直在变，而把它写进一个环境变量，会让「本地预览时分享出去的链接
 * 指向生产」这种问题在没有通知的情况下发生。
 */
export function ShareButton({
  path,
  title,
  variant = "default",
  labels,
}: {
  path: string;
  title: string;
  /** pill：随笔电子信里的抬升表面胶囊按钮。 */
  variant?: "default" | "pill";
  labels?: { idle: string; active: string };
}) {
  const toast = useToast();
  const [copied, setCopied] = React.useState(false);
  const idleLabel = labels?.idle ?? "分享";
  const activeLabel =
    labels?.active ?? (variant === "pill" ? "已复制链接" : "已复制");

  async function share() {
    const url = new URL(path, window.location.origin).href;

    if (typeof navigator.share === "function") {
      try {
        await navigator.share({ title, url });
        return;
      } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError") return;
        // 其余情况继续往下走：复制链接至少能把这件事做成。
      }
    }

    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      /*
        `navigator.clipboard` 只在安全上下文（https 或 localhost）里可用。真到了这里
        就没有别的自动办法了，只能告诉人去地址栏里拿。
      */
      toast.error("没法自动复制", "请从地址栏复制这条链接。");
    }
  }

  return (
    <button
      type="button"
      onClick={() => void share()}
      /*
        ⚠️ 这里必须带上 `title` —— 它在页面上有好几个落点（瞬息卡片是一堆并排的、
        文章与随笔各一个），只写「分享」的话读屏软件念出来全一样，用键盘逐个跳过去
        分不出自己在哪一条上。它覆盖了按钮的可见文字，所以要把可见文字缺的那部分
        补上 —— 可见的「分享」说的是动作，这里补的是「分享的是哪一条」。
      */
      aria-label={`${copied ? activeLabel : idleLabel}《${title}》`}
      className={
        variant === "pill"
          ? "essay-action-pill"
          : "inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground"
      }
    >
      {copied ? (
        <CheckIcon
          className={
            variant === "pill" ? "size-3.5 text-primary" : "size-4 text-primary"
          }
        />
      ) : (
        <Share2Icon className={variant === "pill" ? "size-3.5" : "size-4"} />
      )}
      {copied ? activeLabel : idleLabel}
    </button>
  );
}
