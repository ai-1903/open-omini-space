"use client";

import * as React from "react";

import { useScript } from "./use-script";

/**
 * Google reCAPTCHA v2（勾选框）控件。
 *
 * ── 提交的字段 ────────────────────────────────────────────────────────────
 * `grecaptcha.render()` 会在容器里**自动插入一个隐藏 textarea**
 * （名字是 `g-recaptcha-response`），提交时自然带上。
 *
 * ── 它不接 `silent` 这个参数 ──────────────────────────────────────────────
 * 因为 v2 的「无感」是另一种类型的 sitekey（在 reCAPTCHA 后台注册成 invisible），
 * 拿勾选框的 sitekey 去要 `size: "invisible"` 会直接报错。而目录里
 * `supportsSilent: false`，所以 `toClientChallenge` 永远给它 `false` —— 那个参数
 * 传进来也没有意义，不如不接，免得以后有人以为它被用上了。
 *
 * ── 显式渲染要等 `grecaptcha.ready()` ────────────────────────────────────
 * 脚本加载完不等于 API 可用；`ready()` 的回调才是。跳过它直接 `render()` 会抛
 * 「grecaptcha.render is not a function」之类，而那个错看起来像脚本没加载成功。
 */

const SRC = "https://www.google.com/recaptcha/api.js?render=explicit";

type RecaptchaApi = {
  ready: (callback: () => void) => void;
  render: (container: HTMLElement, options: { sitekey: string }) => number;
  reset: (widgetId: number) => void;
};

function api(): RecaptchaApi | undefined {
  return (window as unknown as { grecaptcha?: RecaptchaApi }).grecaptcha;
}

export function RecaptchaWidget({
  siteKey,
  resetToken,
}: {
  siteKey: string;
  /** 递增即表示「请重置」。 */
  resetToken: number;
}) {
  const status = useScript(SRC);
  const container = React.useRef<HTMLDivElement>(null);
  const widgetId = React.useRef<number | null>(null);

  React.useEffect(() => {
    if (status !== "ready") return;

    const element = container.current;
    const grecaptcha = api();
    if (!element || !grecaptcha) return;

    let cancelled = false;

    grecaptcha.ready(() => {
      /*
        异步回来时组件可能已经卸载了 —— 那时容器已经不在文档里，`render()` 会抛。
        这个守卫是必需的，不是防御性编程：文章页上回复框开开关关很常见。
      */
      if (cancelled || !element.isConnected) return;
      widgetId.current = grecaptcha.render(element, { sitekey: siteKey });
    });

    return () => {
      cancelled = true;
      widgetId.current = null;
    };
  }, [status, siteKey]);

  React.useEffect(() => {
    if (resetToken === 0) return;

    const id = widgetId.current;
    /*
      reCAPTCHA **没有** remove()，只有 reset()。

      这一条与 Turnstile 的差别是真的：那边能移除，这边不能。所以这个控件卸载之后
      那个 widget 还挂在容器上 —— 而容器本身没了，于是它跟着一起消失。这是 v2 的
      既定行为，不是我们省了一步。
    */
    if (id !== null) api()?.reset(id);
  }, [resetToken]);

  if (status === "error") {
    return <Unavailable />;
  }

  return <div ref={container} className="min-h-[78px]" />;
}

/** 见 `turnstile-widget.tsx` 同名函数的说明：兜底只说明情况，不做降级决策。 */
function Unavailable() {
  return (
    <p className="rounded-lg border border-dashed border-border/70 px-3 py-2.5 text-xs text-muted-foreground">
      Google reCAPTCHA 的验证组件没有加载出来（国内网络通常无法直连）。请检查网络后刷新页面。
    </p>
  );
}
