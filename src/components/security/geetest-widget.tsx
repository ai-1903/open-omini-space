"use client";

import * as React from "react";

import { CAPTCHA_PROVIDERS } from "@/lib/security/providers";
import { useScript } from "./use-script";

/**
 * GeeTest 极验 v4 控件。**三家里唯一需要我们自己往表单里放字段的那一家。**
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它与另外两家的四处差别，每一处都踩过一次坑
 * ══════════════════════════════════════════════════════════════════════════
 *   1. **提交的不是一个 token，而是四个字段。** `getValidate()` 返回
 *      `{lot_number, captcha_output, pass_token, gen_time}`，服务端要**四个都收到**
 *      才能校验。前两家会自己往容器里插一个隐藏 input，极验不会 —— 所以下面那四个
 *      `<input type="hidden">` 是我们自己渲染的。
 *
 *   2. **初始化是异步两步**，实例在回调里才可用。
 *
 *   3. **它没有静默档。** 目录里 `supportsSilent: false`，所以 `toClientChallenge`
 *      永远给它 `false` —— 这个控件因此不接 `silent` 参数。
 *
 *   4. **`product` 决定「谁来触发验证」，这一条是 2026-09-11 踩出来的。** 见下。
 *
 * ── 字段名从目录来，不在这里重写一遍 ──────────────────────────────────────
 * 四个名字必须与服务端 `tokenFields` 里的 `from` **逐字一致**，否则服务端取不到值，
 * 而症状是「用户解了验证，提交却说没通过」。所以这里 import 目录，
 * 而不是把四个字符串抄一份 —— 抄一份就是两处会漂移的真相。
 */

const SRC = "https://static.geetest.com/v4/gt4.js";

/** 那四个字段的名字。与 `providers.ts` 里 geetest 那一条同源。 */
const TOKEN_FIELDS =
  CAPTCHA_PROVIDERS.find((provider) => provider.id === "geetest")?.tokenFields ?? [];

/**
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么是 `float`（浮动式）而不是 `bind` —— 站主 2026-09-11 报的 bug
 * ══════════════════════════════════════════════════════════════════════════
 * 第一版我写的是 `product: "bind"`，然后在 `onReady` 里直接调 `showCaptcha()`。
 * 后果：**访客一进文章页，验证弹窗自己就冒出来了** —— 没人点过任何东西，它就盖在
 * 内容上。站主的原话是「突兀地直接冒出来」。
 *
 * 根因是「谁来触发」这件事我搞反了。极验三种展现形式（官网 API 参考的 `product` 一节）：
 *
 *   | 值 | 名字 | 怎么触发 | `appendTo` |
 *   |---|---|---|---|
 *   | `float` | 浮动式（**默认**） | 按钮**插进页面**，用户点它 | 有效 |
 *   | `popup` | 弹出式 | 同上 | 有效 |
 *   | `bind`  | 隐藏按钮式 | 由**我们的代码**调 `showCaptcha()` | **无效** |
 *
 * 我选了 `bind`，又在 ready 的那一刻立刻 `showCaptcha()` —— 于是「由我们调」变成了
 * 「一加载就弹」。而 `bind` 下 `appendTo` 是无效的，所以那个按钮也从来没被插进表单里，
 * 界面上根本看不到可以点的东西。
 *
 * 现在用 `float` + **`appendTo`**：按钮被插进这个组件所在的容器（也就是表单里
 * 「作为悄悄话」之后那一格），**访客主动点它**才开始验证。这才是要的形态。
 *
 * ⚠️ 所以这里**没有** `showCaptcha()` —— 在 `float` 下它不该由我们调。加回去就等于
 * 又把它变回「自动弹」。
 */
const PRODUCT = "float";

type ValidateResult = Record<string, string>;

type GeetestInstance = {
  /** 把验证按钮插进宿主页面。`float` / `popup` 下必需，`bind` 下无效。 */
  appendTo: (target: string | HTMLElement) => void;
  onSuccess: (callback: () => void) => void;
  onError: (callback: () => void) => void;
  getValidate: () => ValidateResult | undefined;
  reset: () => void;
  /** 销毁实例：它自己插进容器的 UI 与事件监听都会一并移除。 */
  destroy: () => void;
};

type GeetestApi = {
  initGeetest4: (
    options: {
      captchaId: string;
      product: string;
      /**
       * 按钮尺寸。默认 260×50，在表单里会显得像个孤零零的小方块。
       * 拉满宽度让它读起来像一条**横幅**，与访客对「这里要点一下」的预期一致。
       */
      nativeButton?: { width?: string; height?: string };
    },
    callback: (captcha: GeetestInstance) => void,
  ) => void;
};

function api(): GeetestApi | undefined {
  return (window as unknown as { initGeetest4?: unknown } & GeetestApi).initGeetest4
    ? (window as unknown as GeetestApi)
    : undefined;
}

export function GeetestWidget({
  siteKey,
  resetToken,
}: {
  /** 极验的 `captcha_id`（公开的那一半）。 */
  siteKey: string;
  /** 递增即表示「请重置」。 */
  resetToken: number;
}) {
  const status = useScript(SRC);
  const container = React.useRef<HTMLDivElement>(null);
  const instance = React.useRef<GeetestInstance | null>(null);

  /*
    已经拿到的四个值。有它才渲染那四个隐藏字段。

    **不放在 ref 里**：隐藏字段要跟着它重新渲染，而 ref 变化不会触发渲染。

    ── 为什么要连「第几次尝试」一起记 ────────────────────────────────────────
    父组件在「这次提交没通过」时会递增 `resetToken`（见 `use-challenge.ts`），而**结果
    的失效是派生出来的**：`attempt` 与当前这一轮不相等，那份 validate 就不作数了。

    反过来写（在重置的 effect 里 `setValidate(null)`）也能达到同样的效果，但那是在
    effect 里同步改 state，会多一次提交、而且中间有一帧仍然显示着旧结果。这里改成派生，
    重置这个动作就只剩「调一次 `reset()`」这一件**真的副作用**。
  */
  const [solved, setSolved] = React.useState<{
    attempt: number;
    values: ValidateResult;
  } | null>(null);

  /*
    当前这一轮是第几次尝试。

    必须用 ref：`onSuccess` 是在**初始化那个 effect**（只依赖 status 与 siteKey）的回调
    里注册的，直接闭包捕获 `resetToken` 会拿到注册那一刻的旧值 —— 于是重试之后用户解了
    验证，存下来的 attempt 仍是上一轮的，那份 validate 会被自己的派生逻辑判成失效，
    症状是「验证明明过了，提交却说没通过」。
  */
  const attempt = React.useRef(resetToken);
  React.useEffect(() => {
    attempt.current = resetToken;
  }, [resetToken]);

  /** 只有属于当前这一轮的结果才算数。 */
  const validate = solved && solved.attempt === resetToken ? solved.values : null;

  React.useEffect(() => {
    if (status !== "ready") return;

    const element = container.current;
    const geetest = api();
    if (!element || !geetest) return;

    let cancelled = false;

    geetest.initGeetest4(
      {
        captchaId: siteKey,
        product: PRODUCT,
        nativeButton: { width: "100%", height: "50px" },
      },
      (captcha) => {
        /*
          回调可能在组件已经卸载之后才到 —— 那时容器已经不在文档里。
          这种情况直接把实例销毁掉，别往一个脱离文档的节点里插东西。
        */
        if (cancelled) {
          captcha.destroy();
          return;
        }

        instance.current = captcha;

        /*
          把按钮插进这个容器（= 表单里那一格）。**这一步是 `float` 的关键** ——
          不调它的话，按钮不会出现在页面上，访客想点都找不到地方点。

          （第一版用 `bind` 时这一步根本没有，因为那种模式下它是无效的。所以那个版本
          既会自动弹窗、又没有可点的按钮，两头都不对。）
        */
        captcha.appendTo(element);

        captcha.onSuccess(() => {
          if (cancelled) return;
          setSolved({
            attempt: attempt.current,
            values: captcha.getValidate() ?? {},
          });
        });

        /*
          出错时把上一次的结果清掉。

          不清的话，用户可能带着一个**过期的** validate 提交 —— 而服务端那边的
          症状是「验证结果已被使用」（`-50303` / `-50003`），看起来像我们这边重放了。
        */
        captcha.onError(() => {
          if (!cancelled) setSolved(null);
        });
      },
    );

    return () => {
      cancelled = true;
      /*
        销毁实例。

        `float` 模式下极验把按钮插进**我们**给的容器里。不销毁的话，那东西会随着容器
        一起消失（容器是 React 管的），但它注册在 window 上的监听不会 —— 而且 dev 下
        StrictMode 会挂载两次，第二次 `appendTo` 会在同一个容器里再插一个按钮，
        界面上出现两个一模一样的横幅。
      */
      instance.current?.destroy();
      instance.current = null;
    };
  }, [status, siteKey]);

  React.useEffect(() => {
    // 0 是初始值，不触发重置 —— 否则每次挂载都会白清一次。
    if (resetToken === 0) return;

    /*
      这里**只**调 reset()，不动 state：结果失效是上面那条派生规则管的事。
    */
    instance.current?.reset();
  }, [resetToken]);

  if (status === "error") {
    return (
      <p className="rounded-lg border border-dashed border-border/70 px-3 py-2.5 text-xs text-muted-foreground">
        GeeTest 极验的验证组件没有加载出来。请检查网络后刷新页面。
      </p>
    );
  }

  return (
    <>
      {/*
        极验把它的按钮插进这里。给一个最小高度，好在脚本还没到位时不让表单跳一下。
      */}
      <div ref={container} className="min-h-[50px]" />

      {/*
        这四个才是真正提交上去的东西。没有它们，用户解了验证也白解 —— 服务端会收到
        一个空 token 集，然后判成「这次提交不完整」。

        字段名与顺序都来自目录，见文件头。
      */}
      {validate
        ? TOKEN_FIELDS.map((field) => (
            <input
              key={field.from}
              type="hidden"
              name={field.from}
              value={validate[field.from] ?? ""}
            />
          ))
        : null}
    </>
  );
}
