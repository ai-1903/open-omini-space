"use client";

import * as React from "react";

import { useScript } from "./use-script";

/**
 * Cloudflare Turnstile 控件。
 *
 * ── 提交的字段 ────────────────────────────────────────────────────────────
 * `render()` 会在容器里**自动插入一个隐藏 input**（名字是 `cf-turnstile-response`），
 * 里面就是 token。所以我们什么都不用摆 —— 表单提交时它自然就带上了。那也正是
 * `providers.ts` 里 `tokenFields` 写的那个名字。
 *
 * ── 每个实例各自保存自己的 widgetId ──────────────────────────────────────
 * `render()` 返回一个 widgetId，`reset()`/`remove()` 都要用它。它**必须存在这个组件
 * 实例的 ref 里**：文章页上每条评论都有一个回复框，多个控件同时在页面上，用模块级的
 * 一个变量存它会让它们互相清掉对方。
 *
 * ── token 是单次使用的 ────────────────────────────────────────────────────
 * 提交一次之后它就不能再用了。所以父组件在「这次提交没通过」时会递增 `resetToken`，
 * 我们据此调 `reset()` —— 不清的话用户第二次提交带着一个作废的 token，而他会看到
 * 「验证未通过」，但他明明什么都没做。
 */

const SRC =
  "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";

/**
 * 全局 `turnstile` 对象的最小形状。
 *
 * 只声明我们真正会调的三个方法，而不是抄一份完整类型：抄一份就意味着第三方加一个
 * 可选参数时这里要跟着改，而那个类型并没有被任何人验证过。
 */
type TurnstileApi = {
  render: (
    container: HTMLElement,
    options: {
      sitekey: string;
      /** `interaction-only` = 只在需要用户操作时才显示。 */
      appearance?: "always" | "execute" | "interaction-only";
      /**
       * 控件尺寸。`flexible` = **跟随容器宽度**（另两档 `normal` 300×65、`compact` 更小）。
       *
       * 用它是为了让这一家和另外两家在同一个容器里**宽度一致**：极验那边是
       * `nativeButton.width = 100%`，而 reCAPTCHA 是固定的 304 —— 容器就按 304 定
       * （见 `CaptchaField` 里那段）。不设这个的话，这里会固定 300px，与旁边那两家
       * 差几个像素，在并排或切换时看得出来。
       */
      size?: "normal" | "flexible" | "compact";
    },
  ) => string;
  reset: (widgetId: string) => void;
  remove: (widgetId: string) => void;
};

function api(): TurnstileApi | undefined {
  return (window as unknown as { turnstile?: TurnstileApi }).turnstile;
}

export function TurnstileWidget({
  siteKey,
  silent,
  resetToken,
}: {
  siteKey: string;
  /** 站主的「优先使用静默验证」。 */
  silent: boolean;
  /** 递增即表示「请重置」。见文件头。 */
  resetToken: number;
}) {
  const status = useScript(SRC);
  const container = React.useRef<HTMLDivElement>(null);
  const widgetId = React.useRef<string | null>(null);

  React.useEffect(() => {
    if (status !== "ready") return;

    const element = container.current;
    const turnstile = api();
    if (!element || !turnstile) return;

    const id = turnstile.render(element, {
      sitekey: siteKey,
      appearance: silent ? "interaction-only" : "always",
      // 跟随容器宽度 —— 见上面 `size` 的说明。
      size: "flexible",
    });
    widgetId.current = id;

    return () => {
      turnstile.remove(id);
      widgetId.current = null;
    };
  }, [status, siteKey, silent]);

  React.useEffect(() => {
    // 0 是初始值，不触发重置 —— 否则每次挂载都会白清一次。
    if (resetToken === 0) return;

    const id = widgetId.current;
    if (id) api()?.reset(id);
  }, [resetToken]);

  if (status === "error") {
    return <WidgetUnavailable provider="Cloudflare Turnstile" />;
  }

  return <div ref={container} className="min-h-[65px]" />;
}

/**
 * 脚本加载不出来时的兜底。
 *
 * ── 为什么它只是「显示一行字」，而没有「换一家」的动作 ────────────────────
 * 换哪一家是**服务端**决定的（见 `challenge.ts` 里那段论证）：客户端自己挑一家的话，
 * 攻击者只要把某一家的脚本屏蔽掉，就能把验证逼到他最好破的那一家上去。
 *
 * 所以这里只说明「这一家没加载出来」，给用户一个「再试一次」的动作（刷新页面），
 * 而真正的降级要等一次提交往返 —— 服务端发现这家不可用，回一条换一家的指令。
 */
function WidgetUnavailable({ provider }: { provider: string }) {
  return (
    <p className="rounded-lg border border-dashed border-border/70 px-3 py-2.5 text-xs text-muted-foreground">
      {provider} 的验证组件没有加载出来。请检查网络后刷新页面。
    </p>
  );
}
