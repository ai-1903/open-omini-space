import "server-only";

import type {
  AuthenticationResponseJSON,
  PublicKeyCredentialRequestOptionsJSON,
} from "@simplewebauthn/server";

import { CHALLENGE_TTL_MS } from "./challenges";
import {
  finishPasskeyAuthentication,
  passkeyDescriptorsFor,
  startPasskeyAuthentication,
} from "./credentials";
import { IdentityMfaError } from "./errors";
import type { RelyingParty } from "./relying-party";

/*
  自助找回密码第二步的通用身份密钥路径：用账号已注册的 Passkey 做一次断言，
  通过之后才发设置新密码用的 ticket。

  与登录路径的差别只有一处：锚点从哪来。两处底下共用 credentials.ts 里的两个
  成对函数（签发挑战、校验断言），既无第二份校验实现，也无第二张表。

    登录第二步       锚点是半会话（密码一步发下的 userId）
    找回密码第二步   锚点是「邮箱 + iCerya ID」定位到的账号

  找回密码路径全无会话可用（来找回密码的人正是登不进来的人），所以锚点只能来自
  该组合信息；该组合是否可信，由第一步（邮箱验证码与防枚举回执）与此处的断言
  共同决定。

  判据一：无任何可断言凭据的账号，不得只靠「我是我」通过

  断言成立的前提是库里有一条归属于该账号的凭据，且请求里的签名与凭据公钥对得上。
  未注册 Passkey 的账号，startRecoveryIdentityKey() 连挑战都不签发
  （available: false）；硬闯 finishRecoveryIdentityKey() 的请求会在
  finishPasskeyAuthentication() 里查不到凭据而失败。两处都通往拒绝。

  判据二：断言证明的是凭据主人，必须与定位到的账号是同一个人

  finishPasskeyAuthentication() 返回的 userId 由 credential_id 反查得出
  （请求里的 userHandle 是客户端自述，从不参与判断，见 credentials.ts）。
  此处再比一次该值是否为 expectedUserId，挡的是两种情形：

    A 的挑战配 B 的凭据  挑战绑在 A 上，凭据归属 B，挑战校验即失败
    B 的挑战配 B 的凭据  挑战校验通过，但凭据主人是 B，而本步要证明的是 A

  第二种最容易漏掉：一次完全合法的断言，只是主角不对。缺少该比较，任何一个
  持有本人 Passkey 的人都可给别人的账号发 ticket。

  失败一律不收原因

  「凭据未登记」「挑战过期」「签名不符」「挑战重放」在调用方看来必须是同一件事。
  区分不同原因等于把本路径变成「某账号是否注册过 Passkey」的预言机，与第一步的
  防枚举口径冲突。所以此处只回 { ok: false }，原因进服务端日志。
*/

/** 第一趟的结果：可用则给选项，不可用则回一个统一的不可用结果。 */
export type RecoveryIdentityKeyStart =
  | {
      available: true;
      /** 交给浏览器 navigator.credentials.get() 的选项。 */
      options: PublicKeyCredentialRequestOptionsJSON;
      /** 签发下来的挑战（base64url）。第二趟原样交回。 */
      challenge: string;
      /** 挑战有效时长（秒）。 */
      expiresInSeconds: number;
    }
  | { available: false };

/**
 * 第一趟：为一个账号签发一次断言挑战。
 *
 * 未登记任何凭据时不签发挑战。该条不是省略，而是判据本身：给一个无凭据的账号
 * 发挑战等于凭空造出一个「可以试着断言」的状态，与「不泄露该账号有无
 * 凭据」是同一件事的两面。挑战只可能签发给确有可断言凭据的账号，无凭据的账号
 * 连本步都走不到。
 */
export async function startRecoveryIdentityKey(input: {
  rp: RelyingParty;
  userId: string;
}): Promise<RecoveryIdentityKeyStart> {
  const descriptors = await passkeyDescriptorsFor(input.userId);

  if (descriptors.length === 0) return { available: false };

  const started = await startPasskeyAuthentication({
    rp: input.rp,
    userId: input.userId,
  });

  return {
    available: true,
    options: started.options,
    challenge: started.challenge,
    expiresInSeconds: Math.round(CHALLENGE_TTL_MS / 1000),
  };
}

/**
 * 把「定位到谁」与「站点配好未配好」两件事一并收进挑战签发，得到唯一的
 * 「本路径此刻可用否」判据。
 *
 * 本段存在的理由是形状必须逐字相同：账号不存在、邮箱与 iCerya ID 对不上、
 * 账号存在但无已注册凭据、站点地址未配，四种不可用情形都走
 * { available: false } 同一个出口，其余字段一个都不带。
 *
 * 调用点（动作层）只需交进一个可空的 matchedUserId 与一个可空的 rp，
 * 无从在「不可用」的响应里塞入凭据信息：此类信息并未从本层出去。
 * 判据只有一处，探针也钉在此函数上。
 */
export async function startRecoveryIdentityKeyFor(input: {
  /** 站点地址未配好时是 null，Passkey 整条路径都用不了。 */
  rp: RelyingParty | null;
  /** 「邮箱 + iCerya ID」定位到的账号；未定位到就是 null。 */
  matchedUserId: string | null;
}): Promise<RecoveryIdentityKeyStart> {
  if (!input.rp || !input.matchedUserId) return { available: false };

  return startRecoveryIdentityKey({
    rp: input.rp,
    userId: input.matchedUserId,
  });
}

export type RecoveryIdentityKeyOutcome = { ok: true } | { ok: false };

/**
 * 第二趟：校验断言，并核对断言证明的是否为定位到的账号。
 *
 * 调用方拿到 { ok: false } 之后只有一件事可做：回同一句拒绝文案。
 * 不要把此处的原因透给用户，理由见文件头。
 */
export async function finishRecoveryIdentityKey(input: {
  rp: RelyingParty;
  challenge: string;
  response: AuthenticationResponseJSON;
  /**
   * 「邮箱 + iCerya ID」定位到的账号。断言必须证明的正是该账号，
   * 见文件头「判据二」。
   */
  expectedUserId: string;
}): Promise<RecoveryIdentityKeyOutcome> {
  let verified: Awaited<ReturnType<typeof finishPasskeyAuthentication>>;

  try {
    verified = await finishPasskeyAuthentication({
      rp: input.rp,
      challenge: input.challenge,
      response: input.response,
    });
  } catch (error) {
    /*
      归因只进服务端日志。

      IdentityMfaError 属于预期内的失败（凭据未登记、挑战过期、验签不过），
      不必刷错误日志：该错误正是本路径要挡住的一类请求。
      其余异常（库抛出的、库连不上）表示确有故障，记下来。
    */
    if (!(error instanceof IdentityMfaError)) {
      console.error("[recovery] 身份密钥断言校验时抛出了非预期异常:", error);
    }

    return { ok: false };
  }

  /*
    本行是文件内最要紧的一行，理由见文件头「判据二」。
    不要因为上面刚证明过而删掉：上面证明的是「该凭据是真的」，
    不是「该凭据是本人的」。
  */
  if (verified.userId !== input.expectedUserId) return { ok: false };

  return { ok: true };
}
