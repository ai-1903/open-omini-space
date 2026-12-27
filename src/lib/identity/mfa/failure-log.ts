import "server-only";

import { browserEngine } from "@/lib/browser-engine";
import { logSystem } from "@/lib/logs/write";
import { recordEvent } from "@/lib/services/security-events";

import { IdentityMfaError } from "./errors";
import type { RelyingParty } from "./relying-party";

/*
  Passkey 失败路径的日志落点。

  2026-10-15：线上 Passkey 登记失败时，用户只看到一句刻意不细分的提示，而三套日志
  表里均无记录 —— 唯一的原因只打进了容器 stdout（webauthn.ts 的 console.error）。
  事后无从查起，只能重新猜根因。

  失败一律走本模块落两级记录：

  - 行为事件：谁、哪一步、库报了什么。类型必须在 event-types.ts 登记，否则
    recordEvent 拒绝写入（有意为之：类型不明的行会带错权重参与风险评分）。
  - 系统日志：无操作者的失败（登录时还不知道是谁），以及依赖方地址仍是
    注册表占位值时的失败（前者是运行时事实，后者是站长要处理的配置问题）。

  警告：metadata 会被导出成文件交给内测反馈流程，所以只放标识符、计数、错误名与
  粗档客户端信息；不放 challenge 值、不放邮箱、不放完整 UA 原串。
*/

export type PasskeyFailureType =
  | "identity.passkeyRegistrationFailed"
  | "identity.passkeyAssertionFailed";

/**
 * 失败发生在哪一步。
 *
 * 与 IdentityMfaError.code 分工不同：码说的是哪一类拒绝（挑战过期、校验不过），
 * 本字段说的是服务层走到第几步就返回了 —— 排查时先看步，再看码。
 */
export type PasskeyFailureExit =
  | "stepUp"
  | "challenge"
  | "verify"
  | "conflict"
  | "credentialLookup";

/** 请求侧带进来的线索。服务层不读请求，由路由处理器显式传入。 */
export type ClientHint = { userAgent?: string | null };

export type PasskeyFailureInput = {
  type: PasskeyFailureType;
  ceremony: "registration" | "assertion";
  exit: PasskeyFailureExit;
  /** 断言侧在凭据反查之前还不知道是谁，因此允许为 null。 */
  userId: string | null;
  rp: RelyingParty | null;
  error?: unknown;
  detail?: Record<string, unknown>;
  clientHint?: ClientHint | null;
  /**
   * 访客标识。断言侧在凭据反查失败时无 userId，无法归因到某个账号；
   * 有 deviceId 时按该标识归因，无则只留一条系统日志。
   */
  deviceId?: string | null;
};

/**
 * 把 User-Agent 收成粗档：平台族与渲染引擎。
 *
 * 只存粗档而不是原串：metadata 会随内测反馈流程出站，而完整 UA 是一枚可跨站关联的
 * 指纹。粗档够回答排查时真正要问的一句 —— 是不是某一族平台（Safari 与 iCloud
 * 钥匙串等）在失败。
 */
export function describeClient(
  clientHint: ClientHint | null | undefined,
): string | null {
  const ua = clientHint?.userAgent;
  if (!ua) return null;

  const platform = /iPad|iPhone|iPod/.test(ua)
    ? "ios"
    : /Macintosh|Mac OS X/.test(ua)
      ? "macos"
      : /Android/.test(ua)
        ? "android"
        : /Windows/.test(ua)
          ? "windows"
          : "other";

  return `${platform}/${browserEngine(ua)}`;
}

/**
 * 依赖方是否仍是注册表给的 localhost 占位值。
 *
 * site.url 的默认值是 http://localhost:3000 且不可为空，于是 readSite() 永远解析得
 * 出一个依赖方，relying_party_unconfigured 对应的 503 从不触发。一个从未填过站点地址
 * 的实例会拿 localhost 去比对 origin 与 rpID，每次登记都失败，而失败信息与「验证器
 * 有问题」长得一样。
 *
 * 本轮不改依赖方的判据（理由见交付说明：localhost 本身是合法的 WebAuthn 安全上下文，
 * 且改成「读不到键就算未配置」要混用工作副本与已发布副本，会让开发模式的未发布改动
 * 影响 Passkey 行为）。改为把该状态写进日志，让下一次失败一眼可查。
 */
export function isPlaceholderRelyingParty(rp: RelyingParty | null): boolean {
  if (!rp) return true;

  return /^(localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0)$/i.test(rp.id);
}

/** 一行诊断：错误名加消息，截到 300 字符。 */
function describeError(error: unknown): string | null {
  if (error === undefined) return null;

  const name = error instanceof Error ? error.name : typeof error;
  const message = error instanceof Error ? error.message : String(error);

  return `${name}: ${message}`.slice(0, 300);
}

/**
 * 记一次 Passkey 失败。本函数不抛错。
 *
 * 与 recordEvent / logSystem 同一条判断：日志写不进去不该否决一次业务动作。
 * 失败路径尤其如此 —— 本函数就是用来兜住别处异常的，再往外抛等于把一次可恢复的
 * 数据库抖动放大成一次崩溃。
 */
export async function logPasskeyFailure(input: PasskeyFailureInput): Promise<void> {
  const code = input.error instanceof IdentityMfaError ? input.error.code : null;

  /*
    detail 放在最后展开：导出方显式给的字段压过推导出来的字段。冲突出口无异常
    对象，reason 只能由调用方给；而校验出口的 reason 来自异常，两者不会同时出现。
  */
  const metadata: Record<string, unknown> = {
    ...(input.error instanceof IdentityMfaError ? (input.error.details ?? {}) : {}),
    ceremony: input.ceremony,
    exit: input.exit,
    code,
    reason: describeError(input.error),
    expectedOrigin: input.rp?.origin ?? null,
    expectedRPID: input.rp?.id ?? null,
    relyingPartyIsPlaceholder: isPlaceholderRelyingParty(input.rp),
    client: describeClient(input.clientHint),
    deviceId: input.deviceId ?? null,
    ...(input.detail ?? {}),
  };

  try {
    await recordEvent({
      type: input.type,
      userId: input.userId,
      deviceId: input.deviceId ?? null,
      metadata,
    });
  } catch (error) {
    console.warn("[mfa] 写 Passkey 失败事件时出错，已忽略：", error);
  }

  if (input.userId === null) {
    await logSystem({
      level: "warning",
      event: "mfa.passkeyFailureWithoutActor",
      message: `Passkey 失败（不知操作者）：${input.ceremony} 第 ${input.exit} 步。`,
      detail: metadata,
    });
    return;
  }

  if (metadata.relyingPartyIsPlaceholder === true) {
    await logSystem({
      level: "warning",
      event: "mfa.relyingPartyPlaceholder",
      message: "Passkey 失败，且依赖方地址仍是 localhost 占位值。请到设置里填写站点地址。",
      detail: metadata,
    });
  }
}
