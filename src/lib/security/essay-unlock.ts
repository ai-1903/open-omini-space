import "server-only";

import { createHmac, timingSafeEqual } from "node:crypto";

import { cookies, headers } from "next/headers";

import { ensure, resolve } from "@/lib/keyring";
import { secureCookies } from "@/lib/security/cookie-security.server";
import { DEVICE_COOKIE, newDeviceId, deviceCookieOptions } from "@/lib/security/device";
import { ipBucketFromHeaders } from "@/lib/security/ip";

/**
 * 私密随笔的放行凭据。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它解决的是「输过一次密码之后，别每翻一页都再输一次」
 * ══════════════════════════════════════════════════════════════════════════
 * 一篇被设为私密且设了密码的随笔，读者输对了密码之后要能**连着读**：刷新、从详情页
 * 回列表再点回来、把地址发给同一个设备上的自己 —— 都不该重输。所以放行状态必须落在
 * 一个客户端带得走、服务端验得出的东西上，那就是这枚 cookie。
 *
 * ── 它**不是**权限系统，只是一张收据 ────────────────────────────────────
 * ⚠️ 真正的判定在页面层（`unauthorized()` 那一处），这枚 cookie 只回答一个问题：
 * 「这个设备、这个网段，在有效期内，为**这一篇**输对过密码吗」。
 * 它不携带任何角色、不代表登录，也不该被别处复用。
 *
 * ── 为什么每篇一枚 cookie ───────────────────────────────────────────────
 * 「专属」是刻意的：一枚通用凭据意味着解开了 A 就等于解开了所有私密随笔，而管理员
 * 要的语义是「这封信的收件人验证过了」。每篇一枚的代价是多几个 cookie，而私密随笔
 * 本来就不会多。
 *
 * ── 绑 IP 与设备标识 ────────────────────────────────────────────────────
 * 绑定意味着**换个网络就要重输一次**，这是知情后接受的代价（管理员 2026-09-14 定）。
 * 📌 设备标识那一半本身不构成防线 —— 清掉 cookie 就能拿到一个新的（见 `device.ts`
 * 里那段：签名在这里买不到任何东西）。它真正的用处是「把收据钉在这台设备上」，
 * 让一枚被复制走的 cookie 在别处用不了。**防线仍然是密码本身。**
 */

/** 用途专属的对称钥匙代。与 `image-url` 同一个做法：一个用途一把，不共用。 */
const KEYRING_NAME = "essay-unlock";

/**
 * 有效期 12 小时。
 *
 * 比 `image-url` 的 72 小时短得多：那时候一条链接要能在会话之间流转，而这里是一个人
 * 坐下读完一篇的跨度。取半天的意思是「读过的人当天不用再输」，而不是「一次放行长期有效」。
 */
const TTL_MS = 12 * 60 * 60 * 1000;

/** cookie 名前缀。后面直接接随笔的 id。 */
const COOKIE_PREFIX = "space_essay_unlock_";

/**
 * cookie 的 path。
 *
 * 收到 `/essays` 而不是 `/`：这枚凭据只在随笔那两页有用，没有理由让它跟着每一个
 * 请求（包括后台）一起发出去。作用域越小，被别处读到的机会越少。
 */
const COOKIE_PATH = "/essays";

/**
 * 这一代钥匙。
 *
 * ⚠️ 与 `signed-image.ts` 同一套缓存与失败处理：`ensure()` 要读一次库，而这里比图片
 * 那条路冷得多（一篇私密随笔一次访问最多问一两次），缓存只是顺手。**失败时必须把
 * 缓存的 rejected promise 清掉再抛** —— 不清的话，一次数据库抖动会让此后所有验签都
 * 失败，而且报的还是几分钟前那一次的错误。
 */
let keyPromise: Promise<string> | null = null;

async function unlockKey(): Promise<Buffer> {
  keyPromise ??= ensure(KEYRING_NAME).catch((error: unknown) => {
    keyPromise = null;
    throw error;
  });

  return resolve(await keyPromise);
}

/* -------------------------------------------------------------------------- */
/* 签名与验签                                                                  */
/* -------------------------------------------------------------------------- */

/**
 * 一段内容与它有效期、以及「这是谁、从哪来」的签名。
 *
 * ⚠️ 用 `\n` 分段，不用 `.` 或 `:`。随笔 id 是 uuid（含 `-`），设备标识是 uuid，
 * 网段是 `a:b` 那种形态 —— 分隔符一旦会在某一段里出现，拆出来的字段就是错的，
 * 而那种错表现为「签名对不上」，排查时完全看不出是分隔符的问题。`\n` 三段都不含。
 */
async function signatureFor(
  essayId: string,
  version: string,
  deviceId: string,
  ipBucket: string,
  expiresAt: number,
): Promise<string> {
  return createHmac("sha256", await unlockKey())
    .update(`${essayId}\n${version}\n${deviceId}\n${ipBucket}\n${expiresAt}`)
    .digest("base64url");
}

/** 把一段签名内容封成 cookie 值。 */
function pack(
  essayId: string,
  version: string,
  deviceId: string,
  ipBucket: string,
  expiresAt: number,
  signature: string,
): string {
  return Buffer.from(
    `${essayId}\n${version}\n${deviceId}\n${ipBucket}\n${expiresAt}\n${signature}`,
    "utf8",
  ).toString("base64url");
}

export type UnlockVerdict =
  | { ok: true; expiresAt: number }
  | {
      ok: false;
      reason:
        | "absent"
        | "malformed"
        | "expired"
        | "bad-signature"
        | "stale-password"
        | "other-device"
        | "other-network"
        | "no-device";
    };

/**
 * 验一枚 cookie 值。
 *
 * ⚠️ **先验签，再判过期，最后才比对设备与网段**，顺序不能反。理由与
 * `signed-image.ts` 那条一样：反过来的话，任何人都能拿一段随便编的内容去问
 * 「这一篇的密码对不对」，而回答的快慢、以及它走到哪一步，本身就是信息。
 * 验签放在最前面，未通过的一律在同一个分支上返回。
 *
 * 每一处比较都用 `timingSafeEqual`。这里攻击面很小（要先有一枚合法 cookie 才能试），
 * 但代价是一行，没有理由不用。
 */
export async function verifyUnlockToken(
  token: string | undefined,
  essayId: string,
  version: string,
  deviceId: string | null,
  ipBucket: string | null,
  now: number = Date.now(),
): Promise<UnlockVerdict> {
  if (!token) return { ok: false, reason: "absent" };

  let decoded: string;
  try {
    decoded = Buffer.from(token, "base64url").toString("utf8");
  } catch {
    return { ok: false, reason: "malformed" };
  }

  const parts = decoded.split("\n");
  if (parts.length !== 6) return { ok: false, reason: "malformed" };

  const [
    tokenEssayId,
    tokenVersion,
    tokenDeviceId,
    tokenIpBucket,
    rawExpiry,
    signature,
  ] = parts as [string, string, string, string, string, string];

  const expiresAt = Number(rawExpiry);
  if (
    !tokenEssayId ||
    !tokenVersion ||
    !tokenDeviceId ||
    !tokenIpBucket ||
    !Number.isFinite(expiresAt)
  ) {
    return { ok: false, reason: "malformed" };
  }

  const expected = await signatureFor(
    tokenEssayId,
    tokenVersion,
    tokenDeviceId,
    tokenIpBucket,
    expiresAt,
  );
  const given = Buffer.from(signature, "utf8");
  const wanted = Buffer.from(expected, "utf8");

  if (given.length !== wanted.length || !timingSafeEqual(given, wanted)) {
    return { ok: false, reason: "bad-signature" };
  }

  if (expiresAt <= now) return { ok: false, reason: "expired" };

  /*
    签名通过之后才轮到「这枚收据是不是给这一篇、这一台设备、这个网段的」。

    这时候的比较**不必再是时序安全的**：内容已经被证明是我们自己签出去的，任何人都
    无法伪造出一枚在这个阶段才失败的 cookie —— 能走到这里，输入已经在我们的控制之内。
  */
  if (tokenEssayId !== essayId) return { ok: false, reason: "bad-signature" };

  /*
    ⚠️ 密码改过就作废。

    这一条挡的是「作者改了密码，而此前拿到凭据的人还能读」—— 那是最不该发生的事
    （改密码多半正因为某个人不该再看了）。凭据里带着签发那一刻的密码版本，密码一改
    封存值就变、版本随之变，于是所有旧凭据在这里当场失效，不必等到 12 小时后过期。
  */
  if (tokenVersion !== version) return { ok: false, reason: "stale-password" };

  if (!deviceId) return { ok: false, reason: "no-device" };
  if (tokenDeviceId !== deviceId) return { ok: false, reason: "other-device" };
  if (ipBucket === null || tokenIpBucket !== ipBucket) {
    return { ok: false, reason: "other-network" };
  }

  return { ok: true, expiresAt };
}

/* -------------------------------------------------------------------------- */
/* 请求上下文                                                                  */
/* -------------------------------------------------------------------------- */

function cookieNameFor(essayId: string): string {
  return `${COOKIE_PREFIX}${essayId}`;
}

/** 这一台设备的标识。没有就是没有 —— 读的时候不去造一个（造了也匹配不上）。 */
async function currentDeviceId(): Promise<string | null> {
  return (await cookies()).get(DEVICE_COOKIE)?.value ?? null;
}

/** 这个请求的网段。判据与站里别处同一套实现（见 `ipBucketFromHeaders` 的注释）。 */
async function currentIpBucket(): Promise<string | null> {
  const h = await headers();
  return ipBucketFromHeaders(h.get("x-forwarded-for"), h.get("x-real-ip"));
}

/* -------------------------------------------------------------------------- */
/* 对外                                                                        */
/* -------------------------------------------------------------------------- */

/**
 * 这个请求为这一篇放行了吗。
 *
 * `version` 是**这一篇现在**的密码版本（`passwordVersion`）。调用方要给当前值，
 * 不是签发时那个 —— 两者不同就说明密码在签发之后被改过，凭据作废。
 */
export async function isUnlocked(
  essayId: string,
  version: string,
): Promise<boolean> {
  const token = (await cookies()).get(cookieNameFor(essayId))?.value;
  const verdict = await verifyUnlockToken(
    token,
    essayId,
    version,
    await currentDeviceId(),
    await currentIpBucket(),
  );

  return verdict.ok;
}

/**
 * 放行这一篇，并种下凭据。
 *
 * ⚠️ 只能在 Server Action / Route Handler 里调用 —— 只有那里能写 cookie。
 *
 * 设备标识不存在时就地发一个：一个从未访问过本站的人也可能直接点开一条私密随笔的
 * 链接，那时他的设备还没有标识，而凭据必须绑在某样东西上。发它的属性与站里
 * （`proxy.ts`）发的**完全一致** —— 两处各写一套的话，其中一处迟早会漏掉 `httpOnly`。
 */
export async function grantUnlock(
  essayId: string,
  version: string,
): Promise<void> {
  const jar = await cookies();
  // 一次判定，下面两枚 cookie 共用 —— 同一条请求，协议当然相同。
  const secure = await secureCookies();

  let deviceId = jar.get(DEVICE_COOKIE)?.value ?? null;
  if (!deviceId) {
    deviceId = newDeviceId();
    jar.set(DEVICE_COOKIE, deviceId, deviceCookieOptions(secure));
  }

  /*
    网段拿不到（例如直接跑在宿主上、没有反代头）时用空串占位，而不是拒绝发放。
    用一个固定的占位值意味着「拿不到网段」被一致地对待 —— 签发与验证两边读到的都是
    同一个占位值，于是绑定仍然成立（只是绑在「无网段」上）。返回 `null` 的话，
    签发会成功而验证永远失败，症状是「输对了密码也进不去」。
  */
  const ipBucket = (await currentIpBucket()) ?? "";
  const expiresAt = Date.now() + TTL_MS;

  jar.set(
    cookieNameFor(essayId),
    pack(
      essayId,
      version,
      deviceId,
      ipBucket,
      expiresAt,
      await signatureFor(essayId, version, deviceId, ipBucket, expiresAt),
    ),
    {
      httpOnly: true,
      sameSite: "lax",
      path: COOKIE_PATH,
      secure,
      // 与签名里的有效期同一个值 —— 两处各自算一次的话，浏览器丢掉 cookie 与服务端
      // 判过期就会差那么一点点，而症状是「有时候突然要重输」。
      expires: new Date(expiresAt),
    },
  );
}

/** 撤掉这一篇的放行。改密码、取消私密时调用。 */
export async function revokeUnlock(essayId: string): Promise<void> {
  (await cookies()).delete({ name: cookieNameFor(essayId), path: COOKIE_PATH });
}
