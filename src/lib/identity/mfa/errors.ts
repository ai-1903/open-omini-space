import "server-only";

/*
  第二因素（Passkey / 双重验证）服务层抛出的错误。

  ══════════════════════════════════════════════════════════════════════════
  为什么不复用 `console/shared.ts` 的 `IdentityConsoleError`
  ══════════════════════════════════════════════════════════════════════════
  那个的类型是 `not_found | system_locked | invalid_input | conflict |
  mode_mismatch` —— 描述的是**站长在控制台点错了一个按钮**。
  这一层要回答的是**登录那一刻**的事：「这个码过期了」「这条验证器已经用过了」
  「这是最后一条凭据，不能删」。把它们压进 `invalid_input` 的话，调用方就只能
  靠错误消息文本分支 —— 而消息是会改的。

  ⚠️ **码要稳定且有限**，与 `IdentityConsoleError` 同一条理由：界面与 API 据此
  决定说哪句话、返回哪个 HTTP 状态，不能是自由文本。
*/
export type IdentityMfaErrorCode =
  /** 密钥串不是合法的 base32（用户手抄错了一位是头号来源）。 */
  | "invalid_secret"
  /** 输入里混进了非数字字符。 */
  | "invalid_code"
  /**
   * 这枚码是**对的**，但它所属的那个时间步已经用过了（防重放）。
   *
   * ⚠️ 与「码不对」分开，是为了让提示能落地：码不对时用户该去核对验证器，
   * 而这一条他核对多少遍都没用 —— 该做的是**等下一个码**（约 30 秒）。
   * 报成同一句话会让用户卡在一个他无论如何也走不通的动作上。
   */
  | "code_already_used"
  /** 这个人还没有开启第二因素 —— 却要求校验或关闭它。 */
  | "not_enrolled"
  /** 已经开着，又开一次。 */
  | "already_enrolled"
  /** 凭据已生成、但还没验过一次码，**不算生效**。 */
  | "not_confirmed"
  /** 要删掉的这条是最后一条 Passkey —— 删了就再也登不进来。 */
  | "last_credential"
  /** 挑战过期了。 */
  | "challenge_expired"
  /** 挑战已经被用过（重放）。**这一条要记审计事件。** */
  | "challenge_consumed"
  /** 挑战当初不是为这种仪式签发的（拿注册的挑战来登录）。 */
  | "challenge_mismatch"
  /** 验证库拒绝了这次断言 / 注册。**不细分原因** —— 见下。 */
  | "webauthn_rejected"
  /** 站点地址还没配 —— Passkey 在这种状态下**不能工作**，见 `relying-party.ts`。 */
  | "relying_party_unconfigured"
  /** 状态冲突，且不属于上面任何一类（凭据已被登记、名字为空…）。 */
  | "conflict";

/**
 * ⚠️ `webauthn_rejected` **刻意不细分**。
 *
 * `@simplewebauthn/server` 会为「签名不对」「origin 不符」「challenge 不符」
 * 给出不同的内部原因，但那些细节**不该出现在给用户的响应里** —— 它们对攻击者
 * 比对我们更有用（逐个区分就能拿它当预言机去试）。真正的诊断信息走审计事件的
 * `metadata`，那里只有站长看得到。
 */
export class IdentityMfaError extends Error {
  readonly code: IdentityMfaErrorCode;

  /**
   * 诊断细节。只进服务端日志，绝不进给用户的响应。
   *
   * 2026-10-15 加：线上 Passkey 登记失败时，用户在界面上只看到一句不细分的提示，
   * 而唯一的原因记录是容器的 stdout —— 三套日志表里均无对应行，事后无从查起。
   *
   * 于是把原因随错误对象带出服务层，再由调用方写进审计事件的 metadata。
   * 该字段与 `message` 的分工是本层最要紧的一条：`message` 是给用户看的
   * （`http.ts` 的 `jsonFail` 只读 `code` 与 `message`），`details` 只给日志。
   * 加字段时先问一句「该值能否出现在给攻击者的响应里」—— 能就别加。
   */
  readonly details: Record<string, unknown> | null;

  constructor(
    code: IdentityMfaErrorCode,
    message: string,
    details: Record<string, unknown> | null = null,
  ) {
    super(message);
    this.name = "IdentityMfaError";
    this.code = code;
    this.details = details;
  }
}

export function invalidSecret(message = "密钥不是合法的 base32 串。"): never {
  throw new IdentityMfaError("invalid_secret", message);
}

export function invalidCode(message = "验证码必须是纯数字。"): never {
  throw new IdentityMfaError("invalid_code", message);
}

export function codeAlreadyUsed(): never {
  throw new IdentityMfaError(
    "code_already_used",
    "这枚验证码已经用过了。请等验证器显示出下一个码再试（大约 30 秒）。",
  );
}

export function notEnrolled(what: string): never {
  throw new IdentityMfaError("not_enrolled", `${what}尚未开启。`);
}

export function alreadyEnrolled(what: string): never {
  throw new IdentityMfaError("already_enrolled", `${what}已经开启了。`);
}

export function notConfirmed(what: string): never {
  throw new IdentityMfaError("not_confirmed", `${what}还没有完成确认。`);
}

export function lastCredential(what: string): never {
  throw new IdentityMfaError(
    "last_credential",
    `${what}是最后一条，删掉就再也登不进来了。`,
  );
}

export function challengeExpired(): never {
  throw new IdentityMfaError("challenge_expired", "这次验证已经超时，请重新开始。");
}

export function challengeConsumed(): never {
  throw new IdentityMfaError(
    "challenge_consumed",
    "这次验证已经用过了，请重新开始。",
  );
}

export function challengeMismatch(): never {
  throw new IdentityMfaError(
    "challenge_mismatch",
    "这次验证的用途和签发时对不上。",
  );
}

/**
 * 验证库拒绝了本次仪式。
 *
 * `details` 是可选的诊断细节（库的原始异常名与消息、expectedOrigin / expectedRPID、
 * 走到哪一步失败的）。该字段随错误对象带出去，由调用方写进审计事件的 metadata，
 * 不进 `message` —— 理由见 `IdentityMfaError.details`。
 */
export function webauthnRejected(
  reason: string,
  details: Record<string, unknown> | null = null,
): never {
  throw new IdentityMfaError(
    "webauthn_rejected",
    `验证器没有通过校验。（${reason}）`,
    details,
  );
}

/**
 * 状态冲突。
 *
 * ⚠️ 这是本文件里**唯一的兜底分类**。往回看一遍：能说清是哪件事的（码不对、
 * 挑战过期、最后一条凭据）**都已经有专门的一条**。新加错误时先问一句
 * 「它是不是上面某一条」，是就加进那一类 —— 把什么都塞进 `conflict`
 * 等于把「码要稳定且有限」这条规矩还回去，调用方又只能靠消息文本分支了。
 */
export function conflict(message: string): never {
  throw new IdentityMfaError("conflict", message);
}

export function relyingPartyUnconfigured(): never {
  throw new IdentityMfaError(
    "relying_party_unconfigured",
    "站点地址还没有配置，Passkey 在配置之前无法工作。请到「设置 → 站点」填写站点地址。",
  );
}
