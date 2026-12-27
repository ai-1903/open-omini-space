import "server-only";

import { createHmac } from "node:crypto";

import type { VerifyOutcome } from "./challenge";
import { providerById, type ProviderId } from "./providers";

/**
 * 三家提供方的服务端校验。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  只有一份实现，它由目录里的数据驱动
 * ══════════════════════════════════════════════════════════════════════════
 * 三家要的东西不同，但差异**全都是数据**：
 *
 *   - token 字段名怎么映射（`cf-turnstile-response` → `response`）
 *   - 要不要算一个签名字段（只有极验要）
 *   - 公开的那一半走查询串还是请求体（只有极验走查询串）
 *   - 判定「通过」是取哪个字段、等于什么（`success === true` vs `result === "success"`）
 *
 * 所以这里没有三个函数，只有一个是非判断：把上面四件事查表查出来。加第四家提供方时
 * 不需要写新代码 —— 除非它的协议有目录表达不了的东西，那时才该加分支。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  失败分成两种，而且这一层是唯一能分辨它们的地方
 * ══════════════════════════════════════════════════════════════════════════
 *
 *   rejected     接口正常回了话，内容说「不通过」。是**访客**的问题。
 *   unavailable  连不上、超时、非 2xx、回的不是 JSON、密钥没配。是**提供方**的问题。
 *
 * 这个区分必须在**网络这一层**做出来，因为再往上就看不出区别了 —— 一个 500 响应体
 * 与一个「验证失败」的响应体，在只看「通过没有」的代码里长得一样。而 `challenge.ts`
 * 对这两种的处理是**相反**的：前者换一家，后者让他重试。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  超时用 `AbortSignal.timeout`，不手写 `setTimeout`
 * ══════════════════════════════════════════════════════════════════════════
 * 手写的话要自己 `clearTimeout`，而「成功路径上忘了清」会让那个定时器一直挂着 ——
 * 在一个每次提交都会走的函数里，这是会累积的。`AbortSignal.timeout` 由运行时管理，
 * 没有这个失败模式。
 *
 * 超时值写在目录里（每家 5 秒）。一次请求只验一家，所以最坏就是 5 秒，不会叠加。
 */

/* -------------------------------------------------------------------------- */
/* 类型                                                                        */
/* -------------------------------------------------------------------------- */

export type VerifyArgs = {
  /** 从 FormData 里按 `tokenFields[].from` 取出来的原始值。 */
  token: Record<string, string>;
  /** 服务端密钥。由调用方从设置读取后传入，本层不读环境变量也不读设置。 */
  secret: string;
  /** 公开的那一半，用于极验的查询串。 */
  siteKey: string;
  remoteIp: string | null;
  /**
   * 覆盖超时信号。**只给测试用** —— 生产路径不传，让实现自己用
   * `AbortSignal.timeout(provider.timeoutMs)`。
   */
  signal?: AbortSignal;
};

export type Verifier = (args: VerifyArgs) => Promise<VerifyOutcome>;

/* -------------------------------------------------------------------------- */
/* 实现                                                                        */
/* -------------------------------------------------------------------------- */

/** HMAC-SHA256 的十六进制。极验的 `sign_token` 就是这个计算方式。 */
function hmacHex(key: string, message: string): string {
  return createHmac("sha256", key).update(message).digest("hex");
}

/**
 * 校验一次。
 *
 * 认不出的提供方返回 `unavailable` 而不是抛错 —— 调用方拿到的是一个可处理的结果，
 * 而抛错会让一个配置错误变成 500。
 */
export async function verify(
  providerId: string,
  args: VerifyArgs,
): Promise<VerifyOutcome> {
  const provider = providerById(providerId);

  if (!provider) {
    return {
      status: "unavailable",
      reason: `没有登记过的提供方：${providerId}`,
    };
  }

  /*
    密钥没配。

    这是一个**不可用**而不是**不通过**：站主把提供方勾上了但忘了填环境变量，此时把
    所有访客都判成「验证失败」会让每个人都以为是自己的问题，而真正的原因在后台。
    归到 unavailable 之后，降级链会换下一家，全都不行时前台显示「验证服务暂时不可用」
    —— 那才是事实。
  */
  if (!args.secret) {
    return {
      status: "unavailable",
      reason: `${provider.id} 的密钥没配`,
    };
  }

  /* ------------------------------ 组请求体 ------------------------------ */

  const body = new URLSearchParams();
  body.set("secret", args.secret);

  for (const field of provider.tokenFields) {
    const value = args.token[field.from];
    if (!value) {
      /*
        客户端提交上来的字段缺了。

        这是 `rejected` 而不是 `unavailable`：提供方是好的，是**这次提交**不完整
        （用户没解完就点了提交、或者脚本伪造了一个残缺的表单）。归到 rejected 才对 ——
        让它重试，而不是换一家。
      */
      return {
        status: "rejected",
        reason: `提交里缺少 ${field.from}`,
      };
    }
    body.set(field.to, value);
  }

  if (provider.signToken) {
    const source = args.token[provider.signToken.source];
    if (!source) {
      return {
        status: "rejected",
        reason: `算签名需要 ${provider.signToken.source}，但提交里没有`,
      };
    }
    body.set(provider.signToken.as, hmacHex(args.secret, source));
  }

  if (provider.remoteIpField && args.remoteIp) {
    body.set(provider.remoteIpField, args.remoteIp);
  }

  const url = provider.siteKeyQueryParam
    ? `${provider.verifyEndpoint}?${provider.siteKeyQueryParam}=${encodeURIComponent(args.siteKey)}`
    : provider.verifyEndpoint;

  /* ------------------------------- 发请求 ------------------------------- */

  let payload: Record<string, unknown>;

  try {
    const response = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body,
      signal: args.signal ?? AbortSignal.timeout(provider.timeoutMs),
      // 校验请求绝不能命中缓存 —— 同一个 token 的结论只对那一刻有效。
      cache: "no-store",
    });

    if (!response.ok) {
      return {
        status: "unavailable",
        reason: `${provider.id} 返回了 HTTP ${response.status}`,
      };
    }

    const decoded: unknown = await response.json();

    /*
      合法 JSON 的 null、数组与标量都不是对象。response.json() 不会为此抛错，
      直接断言成对象会在下面索引时抛 TypeError，越过本层约定的 unavailable 结果。
    */
    if (decoded === null || typeof decoded !== "object" || Array.isArray(decoded)) {
      return {
        status: "unavailable",
        reason: `${provider.id} 返回的 JSON 不是对象`,
      };
    }

    payload = decoded as Record<string, unknown>;
  } catch (error) {
    /*
      网络失败、超时、或者响应不是 JSON。

      全都归到 unavailable —— 它们是「我们没能得到一个结论」，而不是「结论是否定的」。
    */
    const reason = error instanceof Error ? error.message : String(error);
    return { status: "unavailable", reason: `${provider.id} 校验请求失败：${reason}` };
  }

  /* ------------------------------- 判结论 ------------------------------- */

  const actual = payload[provider.verdict.field];

  /*
    判定字段缺失或类型不符说明对方协议坏了，不是访客没通过 —— 归 unavailable，
    免得一次响应格式变化被解释成「所有人验证失败」。
  */
  if (typeof actual !== typeof provider.verdict.equals) {
    return {
      status: "unavailable",
      reason: `${provider.id} 的响应缺少 ${provider.verdict.field}，或该字段类型不符`,
    };
  }

  if (actual === provider.verdict.equals) {
    return { status: "passed" };
  }

  /*
    失败时把对方给的错误码带上。

    这个字符串只进日志（`recordEvent` 的 metadata），**不进给用户看的文案** ——
    `errors.ts` 的 `CHALLENGE_MESSAGES` 里有专门那一句。用户看到
    「invalid-input-secret」没有任何可操作性，而站主在日志里看到它就知道是密钥填错了。
  */
  const codes = payload["error-codes"] ?? payload["reason"] ?? null;

  return {
    status: "rejected",
    reason:
      typeof codes === "string"
        ? codes
        : Array.isArray(codes)
          ? codes.join(", ")
          : `${provider.verdict.field} 不是期望的值`,
  };
}

/* -------------------------------------------------------------------------- */
/* 登记                                                                        */
/* -------------------------------------------------------------------------- */

/**
 * 每家的校验实现。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  这个 `Record` 是「加一家 = 加一条」的强制点
 * ══════════════════════════════════════════════════════════════════════════
 * `ProviderId` 从目录派生，所以**在 `providers.ts` 里加一条而忘了在这里登记，
 * TypeScript 会直接报错**（缺少属性）。这比写一段注释提醒有效得多 —— 目录那一侧
 * 是纯数据、加一条看着人畜无害，而漏了这一侧的症状是运行时「这家永远不可用」。
 *
 * 三个实现都指向同一个 `verify`，因为差异全在数据里。留着这层间接是为了那个编译期
 * 检查；哪天某家的协议变得数据表达不了，它的实现就改成自己的函数，其余不动。
 */
export const VERIFIERS: Record<ProviderId, Verifier> = {
  turnstile: (args) => verify("turnstile", args),
  recaptcha: (args) => verify("recaptcha", args),
  geetest: (args) => verify("geetest", args),
};

/*
  这里**没有** `secretFor` 了。

  密钥原来从 `process.env` 读，现在它是设置里的一个只写字段（站主 2026-09-11 拍板），
  所以「去哪读」这件事归 `challenge-runner.ts` —— 它已经在批量读公钥，顺带把密钥一起
  读回来是同一个查询的事。

  留在这一层的话会出现两条读密钥的路径，而其中一条（环境变量）永远是空的 —— 于是
  症状是「设置里配了、校验仍然说没配」，且看起来像保存没生效。
*/
