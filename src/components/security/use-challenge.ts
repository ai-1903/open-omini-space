"use client";

import * as React from "react";

import type {
  ChallengeDirective,
  ClientChallenge,
} from "@/lib/security/challenge";

/**
 * 把「服务端的指令」变成「这一格现在该渲染什么」。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  降级的往返：客户端**从不自己做决定**
 * ══════════════════════════════════════════════════════════════════════════
 * 换哪一家是服务端说了算的，理由是那一条的原始论证（见 `lib/security/challenge.ts`）：
 * 如果客户端能在验证失败时自己换一家，攻击者只要反复提交失败的验证，就能把系统逼到
 * **最好破的那一家**上去 —— 他不需要破解任何东西。
 *
 * 所以这里的三个动作是：
 *
 *   `switch`      服务端说「换成这一家」→ 照办
 *   `retry`       服务端说「这次没过，原地再来」→ 把控件重置一下（**不换家**）
 *   `unavailable` 服务端说「全都不可用」→ 显示占位，不让用户白试
 */
export type ChallengeState = {
  /** 现在该渲染哪一家。`null` 表示这一格不渲染任何东西。 */
  challenge: ClientChallenge | null;
  /** 服务端说全都不可用。 */
  unavailable: boolean;
  /** 递增即表示「请重置控件」。见下面那段。 */
  resetToken: number;
};

const INITIAL: ChallengeState = {
  challenge: null,
  unavailable: false,
  resetToken: 0,
};

/**
 * 收下一条指令之后的下一格状态。**纯函数**，不碰 React。
 *
 * 抽出来是因为它是这个文件里唯一有分支的东西 —— 留在 hook 里的话，要验它就得挂一个
 * 组件起来；抽出来之后它跟 `challenge.ts` 里那些决策函数是同一类东西。
 */
function applyDirective(
  previous: ChallengeState,
  directive: ChallengeDirective,
): ChallengeState {
  switch (directive.action) {
    case "switch":
      /*
        换了家：**不**递增 resetToken。

        控件是按 `provider` 做 key 的（见 `CaptchaField`），换一家会整块重挂，新实例
        本来就是干净的。再递增一次会让它在挂载后立刻收到一次无意义的重置。
      */
      return {
        challenge: directive.challenge,
        unavailable: false,
        resetToken: previous.resetToken,
      };

    case "retry":
      /*
        原地重试：**保持同一家**（`previous.challenge` 不动），只让控件重置。

        这是 token 单次使用带来的必需动作 —— 上一次的 token 已经作废了，不清的话用户
        第二次提交带着一个废 token，他会看到「验证未通过」，而他明明什么都没做。

        ⚠️ 保留 `previous.challenge` 而不是退回首屏那个值，这一点是必需的：一次 switch
        之后当前是 B 家，这时来一条 retry，退回 A 家会让用户去解 A 的验证、提交上来服务端
        却发现 provider 不是队首，于是再回一条 switch —— 一次多余的往返，界面还会闪一下。
      */
      return {
        ...previous,
        unavailable: false,
        resetToken: previous.resetToken + 1,
      };

    case "unavailable":
      /*
        全都不可用。

        保留 `challenge` 不动（虽然界面上会显示占位而不是控件）—— 万一后续一次提交又
        恢复了，不至于丢掉「本来是哪一家」这个信息。
      */
      return { ...previous, unavailable: true };
  }
}

export function useChallenge(
  /** 服务端首屏算出来的那一家（`resolveClientChallenge`）。 */
  initial: ClientChallenge | null,
  /** 上一次提交带回来的指令。`undefined` 表示没有（成功了，或者还没提交过）。 */
  directive: ChallengeDirective | undefined,
): ChallengeState {
  const [state, setState] = React.useState<ChallengeState>({
    ...INITIAL,
    challenge: initial,
  });

  /*
    同一条指令只处理一次。

    ── 为什么是「渲染期间收拢」而不是 `useEffect` ────────────────────────────
    用 effect 的话，指令到达之后会先提交并渲染一帧**旧值**（用户会看到上一个控件还挂着），
    然后 effect 跑、再重渲染一次。而这个状态是从 props 派生的，不是副作用 —— 这正是
    React 文档里说的「在渲染期间调整 state」：同一个组件、有守卫、立即重渲染，提交之前
    就已经收敛，不闪那一帧。

    `directive` 是 action state，同一次提交的结果在多次重渲染之间是**同一个对象**，所以
    这个身份比较就是「是不是新的一条指令」。它每提交一次换一个新对象，于是连着重试两次
    会各收到一条新指令。
  */
  const [seen, setSeen] = React.useState<ChallengeDirective | undefined>(undefined);

  if (directive !== seen) {
    setSeen(directive);
    if (directive) setState((previous) => applyDirective(previous, directive));
  }

  return state;
}
