"use client";

import { ShieldCheckIcon } from "lucide-react";

import { CHALLENGE_PROVIDER_FIELD } from "@/lib/security/challenge";
import type { ChallengeState } from "./use-challenge";
import { GeetestWidget } from "./geetest-widget";
import { RecaptchaWidget } from "./recaptcha-widget";
import { TurnstileWidget } from "./turnstile-widget";

/**
 * 表单里那一格人机验证。三个表单（评论、登录/注册、后台登录）共用这一个入口。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它做三件事，顺序不能反
 * ══════════════════════════════════════════════════════════════════════════
 *   1. 全都不可用 → 显示占位，**不渲染任何控件**，省得用户去点一个点了也没用的东西
 *   2. 没有任何验证要求 → 什么也不渲染（连隐藏字段都没有）
 *   3. 有要求 → 渲染隐藏字段 `challengeProvider` + 对应那一家的控件
 *
 * ── 那个隐藏字段为什么必需 ────────────────────────────────────────────────
 * 服务端要据此判断「客户端交上来的这个 token 是哪一家的」。没有它，服务端只能靠
 * 「挨家试一遍」来猜 —— 而那是**攻击者可控的**：他可以把 token 填成任意一家的，
 * 逼服务端去调他最想打的那一家。
 *
 * 而且它还有一个不显眼的作用：**配置变更时能察觉**。站主在后台把首选从 Turnstile
 * 换成极验之后，用户手里那个页面上还挂着 Turnstile 的控件；提交上来 `challengeProvider`
 * 是 `turnstile`，与当前首选不符 —— 服务端于是回一条 switch 指令，而不是拿一个
 * Turnstile 的 token 去问极验。
 *
 * ── `key={provider}` 是有意的 ─────────────────────────────────────────────
 * 换一家时整块重挂，而不是把 props 换掉让同一个组件去适应。三家的控件在内部结构上
 * 毫无共同点（一个用 string 的 widgetId、一个用 number、一个连实例都要异步两步拿），
 * 让 React 复用同一个 fiber 只会让上家的清理逻辑与新家的初始化逻辑交错执行。
 */
/**
 * 验证控件那一格的宽度上限，**304px**。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么是这个数，以及为什么必须有上限
 * ══════════════════════════════════════════════════════════════════════════
 * 站主 2026-09-11 报的：评论区的验证控件「占了和评论输入框一样长的长度，很难看」。
 * 根因是**这里没有任何宽度约束** —— 控件是个块级元素，在评论表单那种 `flex-col` 容器里
 * 会被拉到整个版心那么宽（文章版心 920px），于是 300px 出头的一个控件横跨了四分之三屏。
 *
 * ── 为什么取 304 ──────────────────────────────────────────────────────────
 * 三家的自然宽度不一样，而这个数是从**唯一一个不能改的那家**倒推出来的：
 *
 *   | 家 | 宽度 | 能改吗 |
 *   |---|---|---|
 *   | reCAPTCHA v2 | **304**（勾选框） | **不能** —— v2 的尺寸是固定的 |
 *   | Turnstile | `flexible` = 跟随容器 | 能 |
 *   | 极验 | `nativeButton.width` | 能 |
 *
 * 所以取那个不可调的 304 当上限：能跟随容器的那两家（Turnstile 用 `size: "flexible"`、
 * 极验用 `width: "100%"`）各自填满它，于是**三家最终宽度完全一致**；而 reCAPTCHA 本来就
 * 是 304，正好不多不少。
 *
 * ── 宽度：窄屏铺满、宽屏封顶 ──────────────────────────────────────────────
 * 站主的要求是「限制最大长度」**并且**「移动端两侧对齐」。这两条一起看，只封顶是不够的：
 *
 *   - 只写 `max-w-[304px]`：手机上可用宽度约 330px，于是控件 304 宽、**右边空出 30px**，
 *     看上去像没对齐 —— 而它上面那个输入框是铺满的。
 *   - 只写 `w-full`：回到现在这个「跨了四分之三个屏」的问题。
 *
 * 所以是 `w-full` + **`sm:` 起才封顶**：窄屏铺满（与上面的输入框两侧对齐），宽屏封顶。
 * `sm` 是 640px，也就是「手机竖屏」与「更宽的屏」之间那条线。
 */
const WIDGET_WIDTH = "w-full sm:max-w-[304px]";

/**
 * 该格此刻会不会渲染出内容。
 *
 * 供外层「有内容才包一层」的容器使用（例如后台登录的 `flex justify-center`）。
 * 判据只保留一份：外层与内层各判一次，两处迟早漂移，漂移的表现即当初的空行：
 * 外层恒渲染、内层返回 `null`。
 */
export function captchaFieldHasContent(
  state: ChallengeState,
  enabled: boolean,
): boolean {
  return enabled || state.unavailable || state.challenge !== null;
}

export function CaptchaField({
  state,
  enabled = false,
}: {
  state: ChallengeState;
  /**
   * 人机验证的总开关（`security.captcha.enabled`）。
   *
   * 仅在「总开关开启、本次无需验证」时有区别：该情形下本格显示一条中性状态条，
   * 不留空框。关闭时恒返回 `null`，与原有行为一致。
   *
   * 必须由服务端读好逐层传入。本组件位于客户端，读不到设置，也不应决定安全状态
   * 的显示。
   */
  enabled?: boolean;
}) {
  if (state.unavailable) return <AllUnavailable />;

  const challenge = state.challenge;
  if (!challenge) return enabled ? <SafeEnvironmentNote /> : null;

  const { provider, widget, siteKey, silent } = challenge;

  return (
    <div className={`${WIDGET_WIDTH} space-y-2`}>
      <input type="hidden" name={CHALLENGE_PROVIDER_FIELD} value={provider} />

      {widget === "turnstile" ? (
        <TurnstileWidget
          key={provider}
          siteKey={siteKey}
          silent={silent}
          resetToken={state.resetToken}
        />
      ) : null}

      {widget === "recaptcha" ? (
        <RecaptchaWidget key={provider} siteKey={siteKey} resetToken={state.resetToken} />
      ) : null}

      {widget === "geetest" ? (
        <GeetestWidget key={provider} siteKey={siteKey} resetToken={state.resetToken} />
      ) : null}
    </div>
  );
}

/**
 * 「总开关开启、本次无需验证」时的状态条。
 *
 * 此前该格在无验证要求时返回 `null`，而调用方的容器照旧渲染，后台登录的密码框与
 * 提示区之间因此空出一行（站主反馈的现象）。空行不承载信息；「验证已开启，该入口
 * 本次不要求」本身是可读状态，故以一句文案表达。
 *
 * 仅一行、不加焦点、不弹窗：中性信息，非警告、非操作项。`w-fit` 使其在纵向布局
 * （评论表单为 `flex flex-col`）中仍按内容宽度收住。图标对读屏器隐藏
 * （`aria-hidden`），句子按普通文本读出。
 *
 * 颜色只走语义 token：不写固定色值，也不在调用点覆写。`foreground` 文字与
 * `muted` 衬底在明暗主题下各自成立；后台登录的玻璃面板压于图片之上，该条自带
 * 衬底，对比度不依赖背景图。
 */
function SafeEnvironmentNote() {
  return (
    <p className="inline-flex w-fit items-center gap-1.5 rounded-md border border-border/60 bg-muted/60 px-2 py-1 text-xs text-foreground">
      <ShieldCheckIcon
        className="size-3.5 shrink-0 text-muted-foreground"
        aria-hidden
      />
      <span>iCerya Secure 确保当前环境安全。</span>
    </p>
  );
}

/**
 * 队列里一家都没能验成。
 *
 * ── 为什么不显示「请重试」这类按钮 ────────────────────────────────────────
 * 「重试」有个前提：重试是有意义的。而这里服务端已经把整条队列走完了 —— 再点一次
 * 只会再走一遍同一条队列，然后回到这个占位。给一个必然失败的按钮比不给按钮更让人
 * 火大，用户会以为是自己的网络问题，反复点。
 *
 * 所以这里只说清楚「这是站点的验证服务出了问题，不是你的操作」，接下来说的是
 * **取决于站主怎么配的**：见 `challenge.ts` 里 `isVerificationRequired` 的
 * `providerCount === 0` 那一条 —— 那一种情况下站点会直接放行；而有可用的提供方
 * 却全都验不通时，才是这个占位要面对的场面。
 */
function AllUnavailable() {
  return (
    <p className="rounded-lg border border-dashed border-border/70 px-3 py-2.5 text-xs text-muted-foreground">
      当前人机验证服务不可用，暂时无法提交。这不是你的网络问题，请稍后再试或联系站主。
    </p>
  );
}
