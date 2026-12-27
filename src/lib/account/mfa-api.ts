import { startAuthentication, startRegistration } from "@simplewebauthn/browser";
import type { AuthenticationResponseJSON } from "@simplewebauthn/server";
/*
  第二因素那 8 条接口的一层薄封装。**客户端专用**（只有 fetch，没有服务端依赖）。

  ══════════════════════════════════════════════════════════════════════════
  ⚠️ 为什么是 HTTP，不是 Server Action
  ══════════════════════════════════════════════════════════════════════════
  `lib/identity/mfa/**` 是 `server-only` 的 —— 客户端组件一行都 import 不了。
  桃子已经把那套逻辑与 8 条端点写完并冒烟测过（67 条落库 + 11 条 HTTP），
  再写一遍 Server Action 等于**把同一套判断抄第二份**，而两份迟早会不一样
  （症状是「界面上关不掉，而库里已经关了」）。

  所以这里只做三件事：拼请求、解错误体、给人话。**一条业务判断都没有。**

  ── 错误形状 ────────────────────────────────────────────────────────────
  `{ error, error_description }`，与同前缀下的 OAuth 端点同一个形状。
  状态码分四档（`docs/identity-center/mfa.md` §六）：

  | 码 | 用户该做什么 |
  |---|---|
  | 401 | 去登录 |
  | 409 | 改状态，重试没意义 |
  | 400 | 请求本身有问题，重来一次 |
  | 503 | 站点地址没配 —— Passkey 用不了（`rpID` 读不到就拒绝工作） |
*/

export type MfaFailure = {
  /** MFA 自己的错误码；`unauthorized` / `invalid_request` 来自 HTTP 那一层。 */
  code: string;
  message: string;
  status: number;
};

export type MfaResult<T> =
  | { ok: true; data: T }
  | { ok: false; failure: MfaFailure };

/** 纯类型 —— 与服务层同形，但**不从那边 import**（那个模块是 server-only）。 */
export type TotpEnrollment = {
  secret: string;
  formattedSecret: string;
  otpauthUri: string;
};

async function call<T>(
  path: string,
  init: { method: string; body?: unknown } = { method: "GET" },
  /*
    ⚠️ 前缀是个参数，因为**登录那条路不在 `/api/identity/mfa` 下面**。

    那一组端点全部要求已登录（见 `http.ts` 的 `withSessionUser`），而登录第二步的
    用户**恰恰没有会话** —— 他手上只有一枚半会话。把那个端点硬塞进那一组，读的人
    会以为它也要求会话，而它不能要求。
  */
  prefix = "/api/identity/mfa",
): Promise<MfaResult<T>> {
  let response: Response;

  try {
    response = await fetch(`${prefix}${path}`, {
      method: init.method,
      headers:
        init.body === undefined
          ? undefined
          : { "content-type": "application/json" },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    });
  } catch {
    // 网络层就失败了（离线、请求被取消）。**不当成「操作成功」** ——
    // 一个把失败说成成功的界面比报错更坏。
    return {
      ok: false,
      failure: { code: "network", message: "网络请求没有发出去，请重试。", status: 0 },
    };
  }

  const body = (await response.json().catch(() => null)) as
    | Record<string, unknown>
    | null;

  if (response.ok) return { ok: true, data: body as T };

  return {
    ok: false,
    failure: {
      code: typeof body?.error === "string" ? body.error : "unknown",
      message:
        typeof body?.error_description === "string"
          ? body.error_description
          : "操作没有完成。",
      status: response.status,
    },
  };
}

/* -------------------------------------------------------------------------- */
/* 四个动作                                                                    */
/* -------------------------------------------------------------------------- */

/** 开户第一步：发密钥。**返回值只此一次。** */
export function startTotpEnrollment(): Promise<MfaResult<TotpEnrollment>> {
  return call<TotpEnrollment>("/totp", { method: "POST" });
}

/**
 * 开户第二步：验码并领恢复码。**恢复码只此一次。**
 *
 * `revokedSessions` 是服务端在开启成功之后断掉的**其他**会话数 ——
 * 当前这个浏览器保留。界面靠它决定提不提示「其他设备已退出登录」：
 * 一条总是出现、而多数时候无事的提示，很快就会被当成背景噪音。
 */
export function confirmTotpEnrollment(
  code: string,
): Promise<MfaResult<{ recoveryCodes: string[]; revokedSessions: number }>> {
  return call<{ recoveryCodes: string[]; revokedSessions: number }>("/totp", {
    method: "PUT",
    body: { code },
  });
}

/** 关闭双重验证。返回值里的 `revokedSessions` 同上。 */
export function disableTotp(
  code: string,
): Promise<MfaResult<{ disabled: boolean; revokedSessions: number }>> {
  return call<{ disabled: boolean; revokedSessions: number }>("/totp/disable", {
    method: "POST",
    body: { code },
  });
}

export function regenerateRecoveryCodes(
  code: string,
): Promise<MfaResult<{ recoveryCodes: string[] }>> {
  return call<{ recoveryCodes: string[] }>("/totp/recovery-codes", {
    method: "POST",
    body: { code },
  });
}

/* -------------------------------------------------------------------------- */
/* Passkey                                                                     */
/* -------------------------------------------------------------------------- */

/**
 * 一条已登记的凭据。**不含凭据 ID 与公钥** —— 服务端那两个响应里本来就没有，
 * 见 `api/identity/mfa/passkeys/registration/route.ts` 开头那段。
 */
export type PasskeySummary = {
  id: string;
  name: string;
  /** 由平台同步保管（iCloud 钥匙串这类）。 */
  backedUp: boolean;
  /** `singleDevice` 或 `multiDevice`。 */
  deviceType: string;
  /** 是**时刻**，与 `expires_at` 那一类同形；`lastUsedAt` 可能是 null（从没用过）。 */
  createdAt: string;
  lastUsedAt: string | null;
};

/**
 * 一次身份证明 —— 只在**账号已经有第二因素**时才要。
 *
 * ⚠️ 为什么登记一条新 Passkey 要证明身份：那条凭据**不会过期**，拿到它就等于
 * 永久接管这个账号，而这一步的入口只是一个已登录会话。两种证明看手边有什么：
 * 验证码（TOTP 开着时），或**一次断言**（只有 Passkey、没开 TOTP 时）。
 */
export type StepUpProof =
  | { kind: "code"; code: string }
  | { kind: "assertion"; challenge: string; response: unknown };

/** 服务端给的两步形状：`options` 喂给浏览器，`challenge` 回来时原样带上。 */
type WebAuthnChallenge<T> = { options: T; challenge: string };

/** 浏览器那一步的选项类型 —— 从库自己的签名上取，不另抄一份形状。 */
type RegistrationOptions = Parameters<
  typeof startRegistration
>[0]["optionsJSON"];
type AuthenticationOptions = Parameters<
  typeof startAuthentication
>[0]["optionsJSON"];

export function listPasskeys(): Promise<MfaResult<PasskeySummary[]>> {
  return call<PasskeySummary[]>("/passkeys");
}

/** 登记第一步：拿选项。 */
export function startPasskeyRegistration(): Promise<
  MfaResult<WebAuthnChallenge<RegistrationOptions>>
> {
  return call<WebAuthnChallenge<RegistrationOptions>>(
    "/passkeys/registration",
    { method: "POST" },
  );
}

/** 登记第二步：把验证器交出来的响应原样回传。 */
export function finishPasskeyRegistration(input: {
  challenge: string;
  response: unknown;
  stepUp?: StepUpProof;
}): Promise<MfaResult<PasskeySummary>> {
  return call<PasskeySummary>("/passkeys/registration", {
    method: "PUT",
    body: input,
  });
}

/** 断言第一步：给 step-up 用的那次挑战。 */
export function startPasskeyAssertion(): Promise<
  MfaResult<WebAuthnChallenge<AuthenticationOptions>>
> {
  return call<WebAuthnChallenge<AuthenticationOptions>>(
    "/passkeys/assertion",
    { method: "POST" },
  );
}

/**
 * 登录第二步的 Passkey 那条路 —— 第一趟，拿断言选项。
 *
 * ⚠️ **它不带任何用户标识**，服务端从**半会话**里取。
 *
 * 这里能这么写是因为半会话是密码那一步发的：它里面的 userId 是「刚验过密码的
 * 那个人」。请求里再带一个 id 等于让调用方决定这次登录是谁。
 */
export function startLoginPasskey(): Promise<
  MfaResult<WebAuthnChallenge<AuthenticationOptions>>
> {
  return call<WebAuthnChallenge<AuthenticationOptions>>(
    "/passkey",
    { method: "POST" },
    "/api/auth/mfa",
  );
}

/**
 * 登录第二步的第二趟：交响应，换正式会话。
 *
 * ⚠️ 成功之后**这一页的登录状态仍然是旧的** —— 会话 Cookie 换了，但 RSC 载荷没有。
 * 调用方要自己触发一次刷新（与密码那条路同一条：`announceAuthChange()`）。
 */
export function finishLoginPasskey(input: {
  challenge: string;
  response: AuthenticationResponseJSON;
}): Promise<MfaResult<{ nickname: string }>> {
  return call<{ nickname: string }>(
    "/passkey",
    { method: "PUT", body: input },
    "/api/auth/mfa",
  );
}

export function renamePasskey(
  id: string,
  name: string,
): Promise<MfaResult<{ renamed: true }>> {
  return call<{ renamed: true }>(`/passkeys/${encodeURIComponent(id)}`, {
    method: "PATCH",
    body: { name },
  });
}

export function removePasskey(
  id: string,
): Promise<MfaResult<{ removed: true }>> {
  return call<{ removed: true }>(`/passkeys/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
}

/* -------------------------------------------------------------------------- */
/* 错误 → 人话                                                                  */
/* -------------------------------------------------------------------------- */

/**
 * 把失败翻成该做什么。
 *
 * ⚠️ **`code_already_used` 必须单独说**（409）。它的来路是：用户刚用这枚码登录过，
 * 而验证器上**显示的还是同一串数字**（30 秒才换）—— 于是「输进去 → 被拒 → 再试一次」
 * 会一直重复一个走不通的动作。它与「验证码不正确」用户该做的事**完全不同**：
 * 前者要**等下一个码**，后者才该去核对验证器。
 *
 * 这一条是桃子写 API 时撞出来并单独加的码，这里不能又把它糊回「验证码不正确」。
 */
export function describeFailure(failure: MfaFailure): string {
  switch (failure.code) {
    case "code_already_used":
      return "这一枚验证码刚才已经用过了。等验证器上换成新的数字（约 30 秒）再试。";
    case "unauthorized":
      return "登录状态已经失效，请重新登录。";
    case "relying_party_unconfigured":
      return "本站尚未配置站点地址，Passkey 不可用。请在「设置 → 通用」中填写站点地址。";
    case "not_enrolled":
      return "双重验证当前未启用。请刷新页面查看。";
    case "already_enrolled":
      return "双重验证已启用。请刷新页面查看。";
    case "not_confirmed":
      return "这一项还没有走完开启流程，刷新一下页面重新开始。";
    case "invalid_code":
      return "验证码不正确。请核对验证器上的数字，或者用一枚恢复码。";
    default:
      return failure.message;
  }
}
