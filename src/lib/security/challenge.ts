/**
 * 降级链的**决策**部分。
 *
 * 纯函数，零依赖、无 I/O。真正发网络请求的那一半在 `challenge-runner.ts`（server-only）
 * 里，它把这里算出来的结论执行掉。分开是因为决策部分是这套东西里**最容易错、也最值得
 * 穷尽验证**的地方，而它一旦掺进 fetch，探针就只能去 mock 网络、测的东西也跟着变模糊。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  「不可用」与「没通过」是两件事，绝不能混
 * ══════════════════════════════════════════════════════════════════════════
 *
 *   unavailable（网络失败、超时、接口报错、密钥缺失）
 *       → 这是**提供方**的问题，不是访客的问题。换下一个提供方。
 *
 *   rejected（接口正常返回「不通过」）
 *       → 这是**访客**的问题。**绝不换。** 让他用原来那一个重试。
 *
 * 第二行是这一整个模块存在的理由。如果「没通过」也触发降级，那么攻击者只要反复提交
 * 失败的验证，就能逼着系统一路降级到**最好破的那一家** —— 他不需要破解任何东西，
 * 只需要把难的几个耗掉。这类漏洞不会在功能测试里暴露，因为界面一切正常。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么决策是纯函数、而执行是另一层
 * ══════════════════════════════════════════════════════════════════════════
 * 「rejected 时绝不换」是一条**否定性**的规则：它规定某些情况下**什么都不能发生**。
 * 这类规则用真网络去测很不可靠（你得先让某个提供方真的拒绝一次），而用一个纯函数测
 * 则是一行断言。所以把决策抽出来。
 */

import { providerById, type ProviderId } from "./providers";

/* -------------------------------------------------------------------------- */
/* 契约                                                                        */
/* -------------------------------------------------------------------------- */

/**
 * 一次校验的结果。
 *
 * 三个分支的区分是刻意的：`rejected` 与 `unavailable` 的**处理方式完全相反**，
 * 把它们压成一个布尔（「通过了没有」）会让这里最重要的那条规则无处表达。
 */
export type VerifyOutcome =
  | { status: "passed" }
  | { status: "rejected"; reason: string }
  | { status: "unavailable"; reason: string };

/**
 * 发给前台的「这次要渲染哪个验证控件」。
 *
 * 它**只含公开信息**：提供方 id、渲染哪个组件、以及那个公开的 siteKey。密钥永远不出
 * 服务端（`providers.ts` 里只有环境变量名）。
 */
export type ClientChallenge = {
  provider: ProviderId;
  widget: string;
  siteKey: string;
  /**
   * 尽量走无感验证（用户不需要操作）。
   *
   * ── 为什么它必须在这里，而不是让前端自己判断 ──────────────────────────────
   * 它是站主的一个设置（「优先使用静默验证」）。前端**不知道**那个设置 —— 而如果它
   * 自己猜一个默认值，那个开关就变成了一个「看起来在工作、其实什么都没做」的东西，
   * 正是这个项目反复在防的那一类。
   *
   * 对没有静默档的提供方（极验）它是 `false`，由服务端按 `supportsSilent` 算好 ——
   * 前端因此不必知道「哪一家有静默档」这件事。
   */
  silent: boolean;
};

/**
 * 服务端给前台的指令。
 *
 * **不包含分数**。前台不需要知道「你被扣了多少」，而告诉它等于把评分细节送到客户端 ——
 * 那正是「打分细节不外传」要避免的。
 */
export type ChallengeDirective =
  | { action: "retry" }
  | { action: "switch"; challenge: ClientChallenge }
  | { action: "unavailable" };

/**
 * 客户端用来告诉服务端「我这次提交带的是哪一家的 token」的字段名。
 *
 * ── 为什么需要它 ──────────────────────────────────────────────────────────
 * 三家提交上来的 token 字段名各不相同（`cf-turnstile-response` /
 * `g-recaptcha-response` / 极验那四个）。服务端拿到一份 FormData 时，**光看字段名
 * 也能猜出是哪一家** —— 但那意味着「认得出哪些字段名」这件事要在服务端再写一遍，
 * 而那正是 `providers.ts` 的 `tokenFields` 已经说过一次的东西。
 *
 * 让客户端显式说一句「我这是 turnstile」，服务端就能按目录去取对应的字段，
 * 而不是靠反查。**它不是可信输入** —— 它只用来选查哪几个字段，选中的字段仍然要
 * 拿去真正校验；谎报一个不会让任何人通过。
 *
 * 定义在这个纯模块里，是因为**客户端组件也要用它**（渲染那个隐藏 input），
 * 而服务端的编排层在 `server-only` 后面。
 */
export const CHALLENGE_PROVIDER_FIELD = "challengeProvider";

/** 决策的内部形态。`pass` 与 `retry` 在指令上都对应「换/不换」，但它们含义不同。 */
export type ChallengeDecision =
  | { action: "pass" }
  | { action: "retry" }
  | { action: "switch"; provider: ProviderId }
  | { action: "unavailable" };

/* -------------------------------------------------------------------------- */
/* 队列                                                                        */
/* -------------------------------------------------------------------------- */

/**
 * 队列里排在 `after` 之后的那一个。`after` 为 `null` 时取队首。
 *
 * 返回 `null` 表示**已经走到头了**。
 *
 * ── 为什么 `after` 不在队列里时取队首 ────────────────────────────────────
 * 那表示配置变了（站主把某个提供方删了），而客户端手里还是旧的。此时从头开始是唯一
 * 说得通的选择 —— 把「不在队列里」当成「用完了」会让前台直接显示「验证不可用」，
 * 而实际上有可用的提供方，只是客户端不知道。
 */
export function nextProvider(
  queue: readonly ProviderId[],
  after: ProviderId | null,
): ProviderId | null {
  if (queue.length === 0) return null;
  if (after === null) return queue[0];

  const index = queue.indexOf(after);
  if (index === -1) return queue[0];
  if (index + 1 >= queue.length) return null;

  return queue[index + 1];
}

/* -------------------------------------------------------------------------- */
/* 决策                                                                        */
/* -------------------------------------------------------------------------- */

export type ChallengeInput = {
  /** 已启用的提供方，按优先级。第一项是默认首选。 */
  queue: readonly ProviderId[];
  /** 这次提交自称用的是哪一家（客户端隐藏字段）。没提交就是 `null`。 */
  submitted: ProviderId | null;
  /** 校验结果。`null` 表示**没拿到 token**（客户端还没渲染控件、或用户没解）。 */
  outcome: VerifyOutcome | null;
};

/**
 * 决定下一步。
 *
 * 真值表（这张表就是本模块的全部内容）：
 *
 * | 情况 | 结果 |
 * |---|---|
 * | 队列为空 | `unavailable`（没配任何提供方） |
 * | 没拿到 token | `switch` 到队首（把控件挂出来） |
 * | 通过了 | `pass` |
 * | **没通过** | **`retry`（绝不换）** |
 * | 提供方不可用 | `switch` 到队列里的下一个；走完则 `unavailable` |
 */
export function decideChallenge(input: ChallengeInput): ChallengeDecision {
  const { queue, submitted, outcome } = input;

  if (queue.length === 0) return { action: "unavailable" };

  /*
    没拿到 token。

    这一支发生在客户端还没渲染控件、或者用户提交时控件尚未完成。**回到队首**而不是
    「保持在 submitted 上」：submitted 此时是没有意义的（它只说明上一次渲染的是谁），
    而配置可能已经变了。回到队首让前台总是从当前的首选开始。
  */
  if (outcome === null) {
    return { action: "switch", provider: queue[0] };
  }

  switch (outcome.status) {
    case "passed":
      return { action: "pass" };

    /*
      ══════════════════════════════════════════════════════════════════
        这一行不能改成「换下一个」
      ══════════════════════════════════════════════════════════════════
      改成 advance 的话，攻击者反复提交失败的验证就能把整条链走完，最后停在最好破的
      那一家上。他不需要破解任何东西。

      所以这里**不看队列**，直接让他用原来那一个重试。
    */
    case "rejected":
      return { action: "retry" };

    case "unavailable": {
      const next = nextProvider(queue, submitted);
      if (next === null) return { action: "unavailable" };
      return { action: "switch", provider: next };
    }
  }
}

/* -------------------------------------------------------------------------- */
/* 要不要验证                                                                  */
/* -------------------------------------------------------------------------- */

export type VerificationNeed = {
  /** 人机验证的总开关。 */
  captchaEnabled: boolean;
  /** 这个入口**自己**的开关（站主点名要验证它）。 */
  featureEnabled: boolean;
  /** 已配置的提供方数量。 */
  providerCount: number;
  /** 风险评分的总开关。 */
  riskEnabled: boolean;
  /** 这个访客的分数。`null` 表示没算（评分关着，或者读不到）。 */
  score: number | null;
  /** 这个入口的阈值。 */
  threshold: number;
};

/**
 * 这次提交要不要先过验证。
 *
 * 两条**独立**的理由，满足任意一条就要：
 *
 *   1. **站主点名** —— 总开关开着，且这个入口自己的开关开着
 *   2. **这个人可疑** —— 风险评分开着，且分数低于这个入口的阈值
 *
 * 第二条不依赖第一条，所以站主就算把「每个入口要不要验证」全关掉，评分仍然能靠阈值
 * 把已知的坏人挡在门外。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 一个提供方都没配时，一律**不要求**验证
 * ══════════════════════════════════════════════════════════════════════════
 * 这一条看着像放水，其实是防一次**站点级锁死**：
 *
 * 站主把「风险评估」打开、但没配任何提供方（或者配了却把密钥忘了填），此时若照常
 * 「要求验证」——前台会把控件挂出来，但那个控件渲染不出来（没有 sitekey），于是
 * **所有分数偏低的人都提交不了任何东西**，而且他们做什么都无法通过。评论、注册、登录
 * 一起死。
 *
 * 而「要求一个做不到的动作」本来就不成立。所以这里直接降级成「不验证」，行为与
 * 「没启用」完全一致 —— 这与总开关出厂关着是同一条原则：**没配好的防护不该假装在
 * 防护，更不该因此把站点弄坏。**
 *
 * 判据用「提供方的数量」而不是「总开关」：总开关开着但没有提供方，同样是什么都做不了。
 */
export function isVerificationRequired(need: VerificationNeed): boolean {
  if (need.providerCount === 0) return false;

  if (need.captchaEnabled && need.featureEnabled) return true;

  if (
    need.riskEnabled &&
    need.score !== null &&
    need.score < need.threshold
  ) {
    return true;
  }

  return false;
}

/**
 * 把一个提供方 id 加上 siteKey，做成前台能渲染的形态。
 *
 * 单独一个函数是因为「siteKey 从哪个设置里读」这件事只该有一处答案
 * （`providers.ts` 的 `siteKeySetting`），而调用点有两处（初次渲染、降级后换一家）。
 */
export function toClientChallenge(
  provider: ProviderId,
  siteKey: string,
  /** 站主的「优先使用静默验证」。**只对有静默档的提供方有意义**，见下面那一行。 */
  silent = false,
): ClientChallenge {
  const definition = providerById(provider);

  return {
    provider,
    // 认不出的提供方给一个空 widget，前台据此渲染「不支持」而不是崩掉。
    widget: definition?.widget ?? "",
    siteKey,
    /*
      对没有静默档的提供方强制 `false`。

      两处一起兜：站主可能开着那个开关，而选中的是一家不支持它的服务 —— 那时把 `true`
      传下去，前端会去要一个不存在的东西（极验没有无感档），而失败的样子是「验证框
      不出现」，看起来像我们代码坏了。
    */
    silent: silent && (definition?.supportsSilent ?? false),
  };
}

/**
 * 把一个决策翻成给前台的指令。
 *
 * `pass` 返回 `null` —— 放行时没有指令可发。返回 `null` 而不是某种「通过」的指令，
 * 是为了让调用点写成 `if (directive) return fail(...)`，编不出「通过了但还是返回了
 * 一条失败指令」这种东西。
 */
export function directiveFor(
  decision: ChallengeDecision,
  siteKeyOf: (provider: ProviderId) => string,
  silent = false,
): ChallengeDirective | null {
  switch (decision.action) {
    case "pass":
      return null;
    case "retry":
      return { action: "retry" };
    case "unavailable":
      return { action: "unavailable" };
    case "switch":
      return {
        action: "switch",
        challenge: toClientChallenge(
          decision.provider,
          siteKeyOf(decision.provider),
          silent,
        ),
      };
  }
}
