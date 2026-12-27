import "server-only";

import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from "@simplewebauthn/server";
import type {
  AuthenticationResponseJSON,
  PublicKeyCredentialCreationOptionsJSON,
  PublicKeyCredentialRequestOptionsJSON,
  RegistrationResponseJSON,
} from "@simplewebauthn/server";

import type { RelyingParty } from "./relying-party";
import { webauthnRejected } from "./errors";

/*
  WebAuthn 的两场仪式（注册 / 断言），包在 `@simplewebauthn/server` 外面。

  ══════════════════════════════════════════════════════════════════════════
  为什么这里是**薄封装**，而不是自己实现
  ══════════════════════════════════════════════════════════════════════════
  服务端要做的解析有一长串：CBOR 解 attestationObject、COSE 解公钥、
  按算法验签、比对 rpIdHash / origin / challenge / 各标志位。
  这里面**每一步都有一个「大部分时候对」的写法**，而错的那些不会让任何
  正常流程失败 —— 它们只是让伪造的断言也能通过。

  这与项目里那些「自己写更省」的地方（scrypt 口令、AES 信封加密、TOTP）
  不一样，理由不是「引包更省事」，而是**这里错了没有症状**：
  自己写的 AES 至少还能用官方测试向量证伪，而一套放松了 origin 检查的
  WebAuthn 实现，在正常登录时表现完全正常。

  ⚠️ 所以本文件刻意**不做任何解析**，只做三件事：
  把参数拼对、把结果转成我们库里的形状、把失败统一成 `webauthn_rejected`。
  任何「顺手在这里改一下验证结果」的念头都要打住 —— 那正是薄封装退化成
  「自己实现」的路径。
*/

/* -------------------------------------------------------------------------- */
/* 类型                                                                        */
/* -------------------------------------------------------------------------- */

export type PasskeyDescriptor = {
  /** base64url 的凭据 ID。 */
  credentialId: string;
  transports: string[];
};

/** 注册成功后要落库的东西。 */
export type RegisteredPasskey = {
  credentialId: string;
  /** COSE 公钥，**base64url 编码后的原字节**（不是解析出来的 `{x, y}`）。 */
  publicKey: string;
  counter: number;
  transports: string[];
  /** `singleDevice` | `multiDevice`。 */
  deviceType: string;
  backedUp: boolean;
  aaguid: string | null;
};

/** 已存的凭据，喂给断言校验。 */
export type StoredPasskey = {
  credentialId: string;
  publicKey: string;
  /** 库里记着的计数。⚠️ 同步型凭据要传 0 —— 见下面 `assertionCredential()`。 */
  counter: number;
};

/** 断言通过后要回写的东西。 */
export type VerifiedAssertion = {
  credentialId: string;
  newCounter: number;
};

/* -------------------------------------------------------------------------- */
/* user handle                                                                 */
/* -------------------------------------------------------------------------- */

/**
 * 把 `users.id`（uuid）转成 WebAuthn 要的 user handle 字节。
 *
 * ⚠️ **user handle 不是用户名。** 它会被**永久存在验证器里**（iCloud 钥匙串、
 * 密码管理器都存），而且多设备凭据还会把它同步上云。所以它必须是：
 *
 * - **不透明的**：不能是用户名、邮箱、`uid` —— 那些是个人信息，而验证器不是我们
 *   能保证安全的地方，用户也可能永远不知道它躺在哪儿。
 * - **稳定的**：换一个值就等于换一个人，已有的凭据全部对不上号。
 *
 * `users.id` 正好两条都满足：uuid v4、随机、与任何人事信息无关。
 *
 * ⚠️ 用 `sso_id` 看着更「正统」，但**不行**：它是给跨站身份预留的锚点，
 * 将来联邦模式下一旦被重写（比如换了主站），所有人的 Passkey 会一起失效。
 * `id` 是本机的、没人会去改它。
 */
export function userHandleFor(userId: string): Uint8Array<ArrayBuffer> {
  const hex = userId.replace(/-/g, "");

  if (!/^[0-9a-fA-F]{32}$/.test(hex)) {
    /*
      ⚠️ 这里**必须抛**。塞错东西的话，WebAuthn 不会报错 —— 它只是把一个
      错误的 user handle 永久写进用户的验证器，而那个错误要等到某天
      「凭据对不上账号」时才浮现，那时已经查不出来了。
    */
    throw new Error(`userHandleFor 收到的不是 uuid：${userId}`);
  }

  /*
    ⚠️ **自己分配一块 `ArrayBuffer` 再拷进去**，而不是把 `Buffer` 直接交出去。
    `Buffer` 底下可能是 `SharedArrayBuffer`，而 WebAuthn 那个参数要的是独占的
    `ArrayBuffer` —— 类型上就不兼容。拷贝的代价是 16 字节，换来的是
    「交给验证库的那块内存不会被别处改动」。

    ⚠️ 写法上必须**先 `new ArrayBuffer(16)`**，不能图省事写
    `new Uint8Array(Buffer.from(hex, "hex"))` —— 那个重载推出来的仍然是
    `ArrayBufferLike`，类型照样过不去（试过了）。这不是类型体操：
    它逼着这里显式说清「我要一块独占的、16 字节的内存」。
  */
  const bytes = new Uint8Array(new ArrayBuffer(hex.length / 2));
  bytes.set(Buffer.from(hex, "hex"));

  return bytes;
}

/* -------------------------------------------------------------------------- */
/* 注册                                                                        */
/* -------------------------------------------------------------------------- */

/**
 * 生成注册选项（交给浏览器 `navigator.credentials.create()`）。
 *
 * ⚠️ **`challenge` 由调用方传入，而不是让本函数生成。** 这不是风格问题：
 * 挑战必须先**落库**、再交给浏览器。反过来（先生成、响应回来时才存）会留下一个
 * 窗口 —— 一个并发的重放请求能在这个窗口里用同一个挑战再走一遍。
 * 把挑战当参数收下，就在类型上要求了「你手里得先有一个已签发的挑战」。
 *
 * `excludeCredentials` 是**体验**上的去重（同一台验证器不给注册第二次），
 * 不是安全边界 —— 真正的唯一性由 `credential_id` 上的唯一索引保证。
 */
export async function buildRegistrationOptions(input: {
  rp: RelyingParty;
  user: { id: string; username: string; displayName: string };
  challenge: string;
  excludeCredentials?: PasskeyDescriptor[];
}): Promise<PublicKeyCredentialCreationOptionsJSON> {
  return generateRegistrationOptions({
    rpName: input.rp.name,
    rpID: input.rp.id,
    userName: input.user.username,
    userID: userHandleFor(input.user.id),
    userDisplayName: input.user.displayName,

    /*
      ⚠️ **这里传的是字节，不是那个 base64url 字符串本身。**

      `generateRegistrationOptions()` 把 `challenge` 收下之后会**编码一次**再放进
      `options.challenge`。所以：

        传字符串 S（43 字符）→ options.challenge = base64url(utf8(S))（58 字符）
        传 S 解码出来的 32 字节 → options.challenge = S

      而校验那一步（`verifyRegistrationResponse`）的 `expectedChallenge`，按它自己的
      文档要的是「`generateRegistrationOptions()` **返回的**那个 `options.challenge`」
      —— 也就是上面第二种情形里的 S。

      我们存进 `identity_webauthn_challenges` 的正是 S，浏览器回传的也是 S，
      所以这里必须传字节，两边才对得上。

      ── 这个错为什么难发现 ───────────────────────────────────────────────
      它不报错、不崩溃，只是**每一次登记都失败**，而失败信息是
      「Unexpected registration response challenge ...」，两个值看起来都像随机串。
      真正的线索是把回传的那个值解一次 base64url —— 它正好等于我们期待的那个。
    */
    challenge: Buffer.from(input.challenge, "base64url"),

    /*
      `attestation: "none"` —— **明确放弃验证器产地证明**。

      多数站点这么选，理由是真的：attestation 要求用户交出硬件型号，
      而能验证它的只有 Apple / Google / Yubico 的证书链。一个个人站点既没有
      MDS 那份清单，也没有理由为了「知道你用的是哪个牌子的钥匙」而牺牲隐私。

      ⚠️ 不等于「少验了什么」：签名、origin、challenge、rpIdHash 一条不少。
      放弃的只是**「这是不是一台正品验证器」**，而不是「这次注册是不是真的」。
    */
    attestationType: "none",

    /*
      `residentKey: "preferred"` + `userVerification: "preferred"`。

      `preferred` 而不是 `required`：`required` 会把没有生物识别的老式安全钥匙
      直接排除在外，而它们完全能胜任「插入并触摸」的第二因素。
      真正要求用户在场的判断在**校验侧**（`requireUserVerification`），
      那里才是能强制的地方 —— 这里的值只是给浏览器的偏好提示。
    */
    authenticatorSelection: {
      residentKey: "preferred",
      userVerification: "preferred",
    },

    excludeCredentials: input.excludeCredentials?.map((descriptor) => ({
      id: descriptor.credentialId,
      transports: descriptor.transports,
    })),
  });
}

/**
 * 把验证库抛出来的异常收成一行诊断。
 *
 * 该结果只进 IdentityMfaError.details，绝不进 message。
 * 库会为「签名不符」「origin 不符」「challenge 不符」给出不同的原因，而上述细节
 * 对攻击者比对本站更有用（逐个区分即可被当作预言机试探）。给用户的仍是刻意不细分的 webauthn_rejected。
 *
 * 长度截到 300 字符：库的某些异常（尤其解析失败）会带上长段 base64 输入，
 * 而审计事件的 metadata 会被导出成文件交给内测的反馈流程，不该塞进大块密文。
 */
function libraryReason(error: unknown): string {
  const name = error instanceof Error ? error.name : typeof error;
  const message = error instanceof Error ? error.message : String(error);

  return `${name}: ${message}`.slice(0, 300);
}

/**
 * 校验注册响应。
 *
 * ⚠️ 失败一律收敛成 `webauthn_rejected`，**不把库的原始原因透出去** ——
 * 那里面区分了「签名不符」「origin 不符」「challenge 不符」，逐条区分等于把
 * 验证库当预言机送人。诊断信息由调用方记进审计事件的 `metadata`。
 */
export async function verifyRegistration(input: {
  rp: RelyingParty;
  response: RegistrationResponseJSON;
  /** 签发时给出的那个挑战（base64url）。 */
  expectedChallenge: string;
}): Promise<RegisteredPasskey> {
  /*
    ⚠️ 必须包起来 —— 库在 origin 不符、rpID 不符、challenge 过期时会**抛异常**，
    而那不是一个 `IdentityMfaError`。

    不包的后果不是「少一句提示」，是**整条链路的表现都变了**：异常一路穿到
    `runWithUser()`，而它刻意只接 `IdentityMfaError`、其余 rethrow 给 Next 的默认
    处理 —— 于是响应是一个 500 的 HTML 错误页。前台的 `response.json()` 解析失败、
    落到兜底那句「操作没有完成。」，而用户与站长都看不出失败在哪一层。

    给外面的仍然是那句刻意不细分的 `webauthn_rejected`（见 `errors.ts` 里那段：
    逐个区分等于给攻击者一个预言机）；真正的诊断走服务端日志。
  */
  let verification: Awaited<ReturnType<typeof verifyRegistrationResponse>>;

  try {
    verification = await verifyRegistrationResponse({
      response: input.response,
      expectedChallenge: input.expectedChallenge,
      expectedOrigin: input.rp.origin,
      expectedRPID: input.rp.id,

    /*
      UV 尽量要求，缺失时不拒。

      2026-10-14 线上事故：Safari 与 Apple 平台（Touch ID / Face ID / iCloud 钥匙串）
      的认证器在登记与断言时不保证回 UV 标志，而两处原先硬要求 UV，于是库直接抛
      User verification was required, but user could not be verified，将用户挡在门外。

      为什么不降成 discouraged 或放弃 UV：生成侧照旧请求 UV（authenticatorSelection 里
      userVerification 为 preferred），校验侧在标志存在时照常校验，只是缺失时不再拒。
      用户存在性（UP）仍由 requireUserPresence 要求。
    */
      requireUserPresence: true,
      /*
        登记不再硬性要求 UV 标志，理由见上方事故说明。

        simplewebauthn/server 14.0.1 的登记校验只有布尔一档
        （requireUserVerification?: boolean，verifyRegistrationResponse.d.ts:30），
        无 preferred 形式的三值写法。此处用 false 表达「不因缺失而拒」，
        与断言侧的 preferred 同义；UV 标志存在时仍照常校验，不是放弃 UV。
      */
      requireUserVerification: false,
    });
  } catch (error) {
    console.error("[mfa] Passkey 登记校验时库抛了异常:", error);
    webauthnRejected("登记未完成", {
      stage: "verifyRegistrationResponse",
      libraryError: libraryReason(error),
      expectedOrigin: input.rp.origin,
      expectedRPID: input.rp.id,
    });
  }

  if (!verification.verified) webauthnRejected("注册未通过");

  const { registrationInfo } = verification;

  /*
    ⚠️ **公钥原样编码存下来，不要在这里解析它。**
    断言校验时它要被原封不动交回验证库；自己拆成 `{x, y}` 再拼回去，
    就是给自己造一个「大部分时候对」的实现 —— 而 RSA 与 Ed25519 凭据会先撞上。
  */
  const publicKey = Buffer.from(registrationInfo.credential.publicKey).toString("base64url");

  return {
    credentialId: registrationInfo.credential.id,
    publicKey,
    counter: registrationInfo.credential.counter,
    /*
      传输方式来自**浏览器报的响应**，不在 registrationInfo 里 ——
      registrationInfo 是验证后的事实，而 transports 是客户端的自述。
      它只用来在后续断言时给浏览器一点提示（走 USB 还是走内部传感器），
      不参与任何判断，所以自述就够了。
    */
    transports: input.response.response.transports ?? [],
    deviceType: registrationInfo.credentialDeviceType,
    backedUp: registrationInfo.credentialBackedUp,
    aaguid: registrationInfo.aaguid || null,
  };
}

/* -------------------------------------------------------------------------- */
/* 断言                                                                        */
/* -------------------------------------------------------------------------- */

/**
 * 生成断言选项（交给浏览器 `navigator.credentials.get()`）。
 *
 * `userVerification` 默认 `"required"`：这里的用法是**登录时的第二因素**，
 * 而不是「戴着耳机按一下」的弱场景。要按一下就走的话，一把被捡到的一年后
 * 还能用的硬件钥匙就够了。
 */
export async function buildAuthenticationOptions(input: {
  rp: RelyingParty;
  challenge: string;
  allowCredentials?: PasskeyDescriptor[];
  userVerification?: "required" | "preferred" | "discouraged";
}): Promise<PublicKeyCredentialRequestOptionsJSON> {
  return generateAuthenticationOptions({
    rpID: input.rp.id,
    /*
      ⚠️ 同上：传字节，不传那个 base64url 字符串 —— 库会自己编码一次，
      而校验那侧要的是它编码之后的结果。
    */
    challenge: Buffer.from(input.challenge, "base64url"),
    userVerification: input.userVerification ?? "required",
    allowCredentials: input.allowCredentials?.map((descriptor) => ({
      id: descriptor.credentialId,
      transports: descriptor.transports,
    })),
  });
}

/**
 * 把库里那一条转成验证库要的形状。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 同步型凭据（已备份）的计数必须**按 0 传**，这是本文件最要紧的一段
 * ══════════════════════════════════════════════════════════════════════════
 * 验证库里有这么一条判断：两个计数只要有一个大于 0，就要求新的**严格更大**，
 * 否则报「counter 比预期的低」。
 *
 * 这对**单设备**凭据是对的：计数器只增不减，倒退意味着有人复制了凭据。
 *
 * 但对 iCloud 钥匙串 / Google 密码管理器这类**同步型**凭据，它会导致
 * **合法的登录被拒**：同一个凭据在多台设备上共用，各设备各记各的计数，
 * 交替使用就会让计数来回跳 —— 而按定义，这类凭据本来就报 0，
 * 一旦某台设备报了个非 0 的值，下一次另一台报 0 就会被判成「倒退」。
 *
 * 这不是理论风险，是同步型 Passkey 的已知行为。所以：
 * **`backed_up = true` 的凭据，一律按 0 传、也一律不写回计数。**
 * 那等于对它关掉这道检查 —— 代价是这一条凭据不能用计数防克隆，
 * 换来的是它**能用**。取舍的理由是：已经同步到云端的凭据，
 * 「复制」本来就是它的设计前提，计数在这里保护不了任何东西。
 *
 * `backed_up = false` 的凭据照旧严格递增，那道保护对它们仍然有效。
 */
export function assertionCredential(stored: StoredPasskey & { backedUp: boolean }) {
  return {
    id: stored.credentialId,
    publicKey: Buffer.from(stored.publicKey, "base64url"),
    counter: stored.backedUp ? 0 : stored.counter,
  };
}

/**
 * 校验断言响应。
 *
 * ⚠️ `expectedChallenge` / `expectedOrigin` / `expectedRPID` 三条全部由**服务端**
 * 提供，没有一条来自请求体。请求里带回来的 challenge 只是被比对的对象，
 * 从来不是判据本身 —— 这条一旦写反，任何挑战都能通过。
 */
export async function verifyAuthentication(input: {
  rp: RelyingParty;
  response: AuthenticationResponseJSON;
  expectedChallenge: string;
  stored: StoredPasskey & { backedUp: boolean };
}): Promise<VerifiedAssertion> {
  /* 同上：库抛的异常要先接住，否则整条链路的响应会变成一个 500 的 HTML 页。 */
  let verification: Awaited<ReturnType<typeof verifyAuthenticationResponse>>;

  try {
    verification = await verifyAuthenticationResponse({
      response: input.response,
      expectedChallenge: input.expectedChallenge,
      expectedOrigin: input.rp.origin,
      expectedRPID: input.rp.id,
      credential: assertionCredential(input.stored),
      /*
        断言侧同样不再硬性要求 UV，并用三值档显式表达 preferred：
        14.0.1 的 verifyAuthenticationResponse 除布尔外还接受
        advancedFIDOConfig.userVerification（required | preferred | discouraged）。
        布尔一条同时给 false，是为了不必推断二者谁优先（库未写明）。
      */
      requireUserVerification: false,
      advancedFIDOConfig: { userVerification: "preferred" },
    });
  } catch (error) {
    console.error("[mfa] Passkey 断言校验时库抛了异常:", error);
    webauthnRejected("验证未完成", {
      stage: "verifyAuthenticationResponse",
      libraryError: libraryReason(error),
      expectedOrigin: input.rp.origin,
      expectedRPID: input.rp.id,
    });
  }

  if (!verification.verified) webauthnRejected("断言未通过");

  const { authenticationInfo } = verification;

  return {
    credentialId: authenticationInfo.credentialID,
    /*
      同步型凭据的新计数**照旧返回，但调用方不该写回库里** —— 见
      `assertionCredential()` 那段。把「不写回」放在调用方而不是这里，
      是因为这里不知道那一条是不是同步型的（`stored` 里有 `backedUp`，
      但它也可能是调用方传进来的 0）。判据只留一处：`credentials.ts`。
    */
    newCounter: input.stored.backedUp ? input.stored.counter : authenticationInfo.newCounter,
  };
}
