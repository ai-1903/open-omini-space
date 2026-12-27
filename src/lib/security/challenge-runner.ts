import "server-only";

import { cache } from "react";

import { challengeFailure, type ActionResult } from "@/lib/errors";
import {
  recordEvent,
  recordVerificationPass,
} from "@/lib/services/security-events";
import { getCommittedSettingValues } from "@/lib/services/settings";
import {
  CHALLENGE_PROVIDER_FIELD,
  decideChallenge,
  directiveFor,
  isVerificationRequired,
  toClientChallenge,
  type ClientChallenge,
  type VerifyOutcome,
} from "./challenge";
import {
  readVisitorIdentity,
  signalsOf,
  type VisitorIdentity,
} from "./context";
import { type ProtectedFeatureId } from "./features";
import { getSecurityPolicy, type SecurityPolicy } from "./policy";
import { isProviderId, providerById, type ProviderId } from "./providers";
import { readRiskSnapshot } from "./risk";
import { subjectRefsFor } from "./subjects";
import { VERIFIERS, type Verifier } from "./verifiers";

/**
 * 把决策**执行掉**：读策略、算风险、取 token、发校验、记事件、给出结论。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  这是 action 层唯一需要认识的安全入口
 * ══════════════════════════════════════════════════════════════════════════
 * 四个受保护的入口（评论、注册、登录、后台登录）都只调 `guardProtected`，不各自去
 * 拼装策略、评分与降级链。这样「什么时候要求验证」这条规则只有一个地方实现。
 *
 * 它属于 action 一侧而不是服务层：它读 `headers()`/`cookies()`（经由 `context.ts`）
 * 并调用外部网络。与 `services/comments.ts` 里那条「服务层刻意不接触请求上下文」
 * 的分工一致。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  没有 token 不等于失败
 * ══════════════════════════════════════════════════════════════════════════
 * 第一次提交时客户端手里根本没有控件（它不知道要验证，或者刚被降级到新的一家），
 * 于是 FormData 里没有 token。那种情况返回的不是「验证失败」，而是
 * `CHALLENGE_REQUIRED` **附带一条「请渲染这一家」的指令** —— 前端据此把控件挂出来，
 * 用户解完再提交一次。
 *
 * 把「没有 token」当成失败会让用户在还没看到验证框的时候就被指责一次。
 */

/* -------------------------------------------------------------------------- */
/* 结果                                                                        */
/* -------------------------------------------------------------------------- */

export type GateResult =
  | { ok: true; identity: VisitorIdentity }
  | {
      ok: false;
      failure: Extract<ActionResult<never>, { ok: false }>;
    };

/* -------------------------------------------------------------------------- */
/* 小工具                                                                      */
/* -------------------------------------------------------------------------- */

type ProviderCredentials = {
  /** 公开的那一半，要下发给客户端渲染控件。 */
  siteKey: string;
  /** 密钥。**只在这一层与服务端之间流动，绝不下发。** */
  secret: string;
};

/**
 * 一次读齐所有已启用提供方的公钥与密钥。
 *
 * 批量而不是按需读：降级链可能走到队列里的任意一家，而每换一家就读一次设置会让
 * 「换一家」多一次查询。一次 `IN (...)` 把两半都取回来，后面纯查表。
 *
 * ── 密钥为什么走这条读法而不是环境变量 ────────────────────────────────────
 * 站主 2026-09-11 定的是「在后台点两下就能换密钥」。见 `providers.ts` 顶部那一节，
 * 那里同时写了这条选择的代价（密钥进备份、进导出、被开发模式快照复制一份）。
 */
async function readProviderCredentials(
  providers: readonly ProviderId[],
): Promise<Map<ProviderId, ProviderCredentials>> {
  type Wanted = {
    settingKey: string;
    providerId: ProviderId;
    field: keyof ProviderCredentials;
  };

  const wanted: Wanted[] = [];
  const result = new Map<ProviderId, ProviderCredentials>();

  for (const id of providers) {
    const definition = providerById(id);
    if (!definition) continue;

    result.set(id, { siteKey: "", secret: "" });
    wanted.push(
      {
        settingKey: definition.siteKeySetting,
        providerId: id,
        field: "siteKey",
      },
      { settingKey: definition.secretSetting, providerId: id, field: "secret" },
    );
  }

  const values = await getCommittedSettingValues(
    wanted.map((item) => item.settingKey),
  );

  for (const item of wanted) {
    const entry = result.get(item.providerId);
    if (!entry) continue;

    /*
      这两项都必须是字符串；不是字符串就是「没配」。

      这里曾经要多绕一层转换（一个已删除的 `readSettingText`）—— 那时字符串设置读回来
      可能是数字，于是密钥明明配了、验证还一直说没配。根因是 jsonb 被解析了两层，已在
      `lib/db/client.ts` 修掉。所以现在这是一个**诚实的类型判断**，不是一道陷阱。
    */
    const raw = values.get(item.settingKey);
    entry[item.field] = typeof raw === "string" ? raw : "";
  }

  return result;
}

/**
 * 单家提供方的凭据，**按请求去重**。
 *
 * ── 为什么需要它 ──────────────────────────────────────────────────────────
 * `resolveClientChallenge` 在**每个页面**上都会被调用（顶栏那个登录/注册对话框要摆
 * 控件），而登录与注册是两个不同的受保护入口、各调一次 —— 它们取的却是**同一家**的
 * 同一个 siteKey。不去重的话，同一份公钥会在一次页面渲染里被查两遍。
 *
 * `cache()` 的键是**参数本身**，所以这里收一个 `ProviderId` 字符串而不是数组：
 * 传数组的话每次调用都是一个新引用，缓存永远打不中 —— 那种「加了个缓存但其实没生效」
 * 的东西比没有缓存更坏，因为它会让人不再去看这里。
 */
const providerCredentials = cache(
  async (
    provider: ProviderId,
  ): Promise<{ siteKey: string; secret: string }> => {
    const map = await readProviderCredentials([provider]);
    return map.get(provider) ?? { siteKey: "", secret: "" };
  },
);

/**
 * 从表单里取出某一家需要的那几个 token 字段。
 *
 * 缺字段**不在这里判** —— 这里只负责取，`verify()` 会把缺字段判成 `rejected`
 * （「这次提交不完整」是访客侧的问题，让他重试）。分成两处判的话，两边的结论迟早不一致。
 */
function tokenFrom(
  formData: FormData,
  providerId: ProviderId,
): Record<string, string> {
  const definition = providerById(providerId);
  if (!definition) return {};

  const token: Record<string, string> = {};

  for (const field of definition.tokenFields) {
    const value = formData.get(field.from);
    if (typeof value === "string" && value !== "") {
      token[field.from] = value;
    }
  }

  return token;
}

/** 表单里自称用的是哪一家。认不出就是 `null`（当作「没提交 token」）。 */
function submittedProvider(formData: FormData): ProviderId | null {
  const raw = formData.get(CHALLENGE_PROVIDER_FIELD);
  return isProviderId(raw) ? raw : null;
}

/**
 * 这个入口此刻要不要验证。
 *
 * 风险评分的读只在**它开着**的时候才做 —— 关着时那是白白一次查询，而这个函数在每次
 * 受保护提交上都会跑。
 */
async function needsVerification(
  policy: SecurityPolicy,
  feature: ProtectedFeatureId,
  identity: VisitorIdentity,
): Promise<boolean> {
  let score: number | null = null;

  if (policy.riskEnabled) {
    const snapshot = await readRiskSnapshot(signalsOf(identity));
    score = snapshot.score;
  }

  return isVerificationRequired({
    captchaEnabled: policy.captchaEnabled,
    featureEnabled: policy.features[feature],
    providerCount: policy.providers.length,
    riskEnabled: policy.riskEnabled,
    score,
    threshold: policy.thresholds[feature],
  });
}

/* -------------------------------------------------------------------------- */
/* 入口                                                                        */
/* -------------------------------------------------------------------------- */

export type GuardInput = {
  feature: ProtectedFeatureId;
  formData: FormData;
  identity: VisitorIdentity;
  /**
   * 注入校验实现。**只给测试用。**
   *
   * 有它，探针就能在完全不发网络请求的前提下走完整个 `guardProtected` —— 包括降级链
   * 与事件记录。不给的话用真实的 `VERIFIERS`。
   */
  verifiers?: Record<ProviderId, Verifier>;
};

/**
 * 判定 + 校验 + 记录。放行返回 `{ ok: true, identity }`，否则返回一个失败形状。
 *
 * 调用点写成：
 *
 * ```ts
 * const gate = await guardProtected({ feature: "comment.create", formData, identity });
 * if (!gate.ok) return gate.failure;
 * ```
 */
export async function guardProtected(input: GuardInput): Promise<GateResult> {
  const { feature, formData, identity } = input;
  const policy = await getSecurityPolicy();

  if (!(await needsVerification(policy, feature, identity))) {
    return { ok: true, identity };
  }

  const verifiers = input.verifiers ?? VERIFIERS;
  const credentials = await readProviderCredentials(policy.providers);
  const siteKeyOf = (provider: ProviderId): string =>
    credentials.get(provider)?.siteKey ?? "";

  const submitted = submittedProvider(formData);
  const refs = subjectRefsFor(signalsOf(identity));

  /** 记一条事件，但只在「记录行为日志」开着的时候。 */
  const log = async (
    type: string,
    extra: {
      provider?: string | null;
      reason?: string;
      outcome?: VerifyOutcome["status"];
    } = {},
  ): Promise<void> => {
    if (!policy.logEnabled) return;

    await recordEvent({
      type,
      userId: identity.userId,
      deviceId: identity.deviceId,
      ipBucket: identity.ipBucket,
      feature,
      provider: extra.provider ?? submitted,
      metadata: extra.reason ? { reason: extra.reason } : null,
    });
  };

  /*
    没有 token（或者自称的那家认不出）。

    交给 `decideChallenge` 而不是在这里写一个分支：「没拿到 token 该怎么办」是决策表的
    一行，写在决策模块里它就能被穷尽地测。
  */
  if (submitted === null) {
    const decision = decideChallenge({
      queue: policy.providers,
      submitted: null,
      outcome: null,
    });

    return {
      ok: false,
      failure: challengeFailure(
        "CHALLENGE_REQUIRED",
        directiveFor(decision, siteKeyOf, policy.silent) ?? undefined,
      ),
    };
  }

  const token = tokenFrom(formData, submitted);
  const hasToken = Object.keys(token).length > 0;

  const outcome: VerifyOutcome | null = hasToken
    ? await verifiers[submitted]({
        token,
        secret: credentials.get(submitted)?.secret ?? "",
        siteKey: siteKeyOf(submitted),
        remoteIp: identity.clientIp,
      })
    : null;

  /* ------------------------------- 记录 ------------------------------- */

  switch (outcome?.status) {
    case "passed":
      await log("captcha.passed");
      await recordVerificationPass(refs);
      break;
    case "rejected":
      await log("captcha.rejected", { reason: outcome.reason });
      break;
    case "unavailable":
      /*
        这一条记成 **neutral**（权重 0）。

        它反映的是**提供方健康度**，不是访客的行为 —— 用户不该因为 Cloudflare 抽风
        而掉分。见 `event-types.ts` 里 `captcha.unavailable` 那条的说明。
      */
      await log("captcha.unavailable", {
        provider: submitted,
        reason: outcome.reason,
      });
      break;
    case undefined:
      break;
  }

  /* ------------------------------- 决策 ------------------------------- */

  const decision = decideChallenge({
    queue: policy.providers,
    submitted,
    outcome,
  });

  if (decision.action === "pass") {
    return { ok: true, identity };
  }

  if (decision.action === "unavailable") {
    /*
      全都不好用。

      站主可以选「放行」（`allowWhenUnavailable`）—— 代价是「把提供方打到不可用」
      于是成了一条明确的路。默认是拦下，见 `settings.ts` 里那条论证。
    */
    if (policy.allowWhenUnavailable) {
      return { ok: true, identity };
    }

    return {
      ok: false,
      failure: challengeFailure("CHALLENGE_UNAVAILABLE"),
    };
  }

  if (decision.action === "retry") {
    /*
      用户没通过。

      注意这里**不带指令** —— 前端收到 `CHALLENGE_FAILED` 的约定是「把原来那个控件
      reset 一下，让他重来」。带上一个 switch 指令会让它换一家，而那正是攻击者想要
      的效果（反复失败来挑最好破的）。`decideChallenge` 已经保证了 rejected 不会
      产生 switch，这里再确认一次也不多余：**这一行是整套东西的安全边界**。
    */
    return {
      ok: false,
      failure: challengeFailure("CHALLENGE_FAILED"),
    };
  }

  return {
    ok: false,
    failure: challengeFailure(
      "CHALLENGE_REQUIRED",
      directiveFor(decision, siteKeyOf, policy.silent) ?? undefined,
    ),
  };
}

/**
 * **新入口要用的就是这个。** 读身份 → 过校验，放行返回 `{ ok: true, identity }`。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么它要单独存在（而不是每个 action 自己写那六行）
 * ══════════════════════════════════════════════════════════════════════════
 * 在这之前，评论那边有一个私有的 `screenSubmission`、认证那边有一个私有的 `screenAuth`
 * —— 同一件事（读身份 + 调 `guardProtected` + 分叉）抄了两遍。抄两遍的东西，改动时只会
 * 改到一处。加瞬息评论时它本来会变成三遍，所以在这一轮收敛成一个出口。
 *
 * 调用点长这样：
 *
 * ```ts
 * const gate = await screenAction("moment.comment", formData);
 * if (!gate.ok) return gate.failure;
 * // 之后可以接着用 gate.identity 记「业务本身」的结果
 * ```
 *
 * ── `scope` 这个参数不是可选的花样 ────────────────────────────────────────
 * 前台与后台是**两枚独立的 cookie、两条独立的会话行**。后台登录要按 `admin` 读 ——
 * 读错会读到另一个人（或者什么都没有），而那会让风险评分把两件不相干的事混在一起。
 * 默认 `site`，只有后台那一个入口传 `"admin"`。
 *
 * ── 位置：解析之后、业务之前 ──────────────────────────────────────────────
 * 各调用点自己保证这一点。放在解析之后是因为一个连字段都不合法的提交不值得消耗一次
 * 验证请求；放在业务之前是因为验证没过就不该读会话、更不该落库。
 */
export async function screenAction(
  feature: ProtectedFeatureId,
  formData: FormData,
  scope: "site" | "admin" = "site",
): Promise<GateResult> {
  return guardProtected({
    feature,
    formData,
    identity: await readVisitorIdentity(scope),
  });
}

/**
 * 记一条与某个入口有关的结果事件（登录成功/失败、注册成功一类）。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么验证通过之后**还要**记这一条
 * ══════════════════════════════════════════════════════════════════════════
 * `guardProtected` 记的是**校验本身**的结果（通过了 / 没通过 / 提供方挂了）。而一件事
 * 通过验证之后，**业务**还可能失败 —— 密码错了、账号被封了。那是另一类信号，而且对
 * 评分更重要：它反映的是「这个人在猜密码」，不是「这个人在跟验证码较劲」。
 *
 * 不记这一条的话，风险评分对**撞库**是完全瞎的：攻击者能通过人机验证（他当然能，
 * 那是给机器人设的门槛，而他可以人工过），然后一直试密码，而分数一分不掉。
 *
 * ── 为什么不放在 `guardProtected` 里 ──────────────────────────────────────
 * 因为它发生在**业务之后**，而 `guardProtected` 在业务之前就返回了。把它塞进去需要
 * 把业务回调传进来，那会让那个函数从「一次判定」变成「一次判定 + 一次执行」，两件事
 * 的失败处理混在一起。
 *
 * 调用点写成业务返回之后的一行 —— 直白，而且看得见它在哪。
 */
export async function recordSecurityEvent(
  identity: VisitorIdentity,
  type: string,
  extra: {
    feature?: ProtectedFeatureId;
    metadata?: Record<string, unknown>;
  } = {},
): Promise<void> {
  const policy = await getSecurityPolicy();

  // 总开关关着时一条都不写 —— 与 `guardProtected` 里那个 `log` 同一个判断。
  if (!policy.logEnabled) return;

  await recordEvent({
    type,
    userId: identity.userId,
    deviceId: identity.deviceId,
    ipBucket: identity.ipBucket,
    feature: extra.feature ?? null,
    metadata: extra.metadata ?? null,
  });
}

/**
 * 页面渲染用：这个功能此刻要不要摆验证控件、摆哪一家。
 *
 * ── 只判「站主点名」那一条，不判风险 ────────────────────────────────────────
 * 判风险要查库（读事件与主体），而这是**每次渲染评论表单**都会走的路。为了一个
 * 只在少数访客身上为真的条件去付那个代价不划算。
 *
 * 代价是：分数偏低的人**在渲染时看不到控件**，提交之后才被服务端告知要验证，多一次
 * 往返。而那条路本来就要走（他提交时服务端总要判一次），所以这里只是把「谁需要验证」
 * 这件事推迟到真正需要的那一刻。
 *
 * 返回 `null` 表示「这次不用摆」——前端据此渲染空气。
 *
 * ── 它不收身份 ────────────────────────────────────────────────────────────
 * 第一版收了一个 `identity` 参数，准备「以后按分数决定要不要提前挂控件」。删掉了：
 * 它一次都没被读过，而一个不收的参数会让人以为这里已经考虑过那个人的身份 ——
 * 实际上没有。真要做那件事时再加，那时它会带着那个 DB 查询一起回来。
 */
export async function resolveClientChallenge(
  feature: ProtectedFeatureId,
): Promise<ClientChallenge | null> {
  const policy = await getSecurityPolicy();

  if (!policy.captchaEnabled || !policy.features[feature]) return null;
  if (policy.providers.length === 0) return null;

  const provider = policy.providers[0];

  // 只取公钥。密钥连碰都不碰 —— 它不该出现在任何会被下发的结构里。
  return toClientChallenge(
    provider,
    (await providerCredentials(provider)).siteKey,
    policy.silent,
  );
}
