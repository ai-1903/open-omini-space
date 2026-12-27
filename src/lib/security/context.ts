import "server-only";

import { cookies, headers } from "next/headers";

import { getCurrentUser } from "@/lib/auth/session";
import { DEVICE_COOKIE } from "./device";
import {
  clientIpFromForwarded,
  ipBucketFromHeaders,
  normalizeClientIp,
} from "./ip";
import type { VisitorSignals } from "./scoring";

/**
 * 把一次请求读成「这是谁」。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  全项目只有这一个地方读 IP 与设备 cookie
 * ══════════════════════════════════════════════════════════════════════════
 * 与 `services/comments.ts` 里那条分工是同一条：**服务层刻意不接触请求上下文**，
 * 因为「谁在提交」属于请求而不属于业务，而且一旦掺进去，那一层就没法脱离请求测试了。
 *
 * 所以身份在这里读出来、摊平成几个值，再往下传。服务层收到的永远是
 * `{ userId, deviceId, ipBucket }` 这样的普通值，不是一个 `Request`。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  读路径不写库
 * ══════════════════════════════════════════════════════════════════════════
 * 这个函数只读。它**不**登记主体、不写事件 —— 否则每个匿名访客的每次刷新都会写三行。
 * 主体的诞生发生在 `recordEvent` 里（见 `services/security-events.ts`），也就是
 * 「这个人第一次做了某件被记录的事」的时候。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  `clientIp` 与 `ipBucket` 是两样东西
 * ══════════════════════════════════════════════════════════════════════════
 *   `clientIp`   完整地址。**只用于回传给提供方做校验**（Turnstile 与 reCAPTCHA 的
 *               `remoteip`），因为它们要看「这个 token 是不是这台机器解的」。
 *               **它不落库。**
 *   `ipBucket`   网段（`203.0.113.0/24`）。**这才是进数据库的那个**，评分只用它。
 *
 * 两者都在这里算出来，因为「从哪个头取」这件事只该有一个答案。
 */

/**
 * 这是谁。
 *
 * 三个信号可以单独为 `null`，而且**同时为 `null` 是正常的**（还没种 cookie、没登录、
 * 又没有可用的 IP 头）—— 那时这个访客不参与任何评分，而不是「属于某个默认的人」。
 */
export type VisitorIdentity = VisitorSignals & {
  /** 完整地址，只回传给提供方。**不落库。** */
  clientIp: string | null;
};

/**
 * 读当前访客的身份。
 *
 * `scope` 决定用哪一套会话：前台（`site`）还是后台（`admin`）。两者是**独立的会话**，
 * 所以「后台登录」这个入口要按 `admin` 读，否则会把前台登录的用户当成后台的。
 *
 * `headers()` 与 `cookies()` 在 Next 16 里都是异步的，三次读取并发。
 */
export async function readVisitorIdentity(
  scope: "site" | "admin" = "site",
): Promise<VisitorIdentity> {
  const [headerList, cookieStore, user] = await Promise.all([
    headers(),
    cookies(),
    getCurrentUser(scope),
  ]);

  const forwarded = headerList.get("x-forwarded-for");
  const realIp = headerList.get("x-real-ip");

  return {
    userId: user?.id ?? null,
    deviceId: cookieStore.get(DEVICE_COOKIE)?.value ?? null,
    ipBucket: ipBucketFromHeaders(forwarded, realIp),
    clientIp:
      normalizeClientIp(clientIpFromForwarded(forwarded)) ??
      normalizeClientIp(realIp),
  };
}

/**
 * 把身份削成评分需要的三个信号。
 *
 * 存在的意义是**让 `clientIp` 不能顺手被传下去**。类型上它是同一个对象的字段，
 * 但如果哪里需要一个 `VisitorSignals` 而直接把 `identity` 传过去，TypeScript 是允许的
 * （多一个字段无害）—— 于是「完整 IP 会不会被写进库」就变成一件要靠人记得的事。
 *
 * 走这个函数则是一次显式的剥离：服务层与评分拿到的对象里**没有**那个字段。
 */
export function signalsOf(identity: VisitorIdentity): VisitorSignals {
  return {
    userId: identity.userId,
    deviceId: identity.deviceId,
    ipBucket: identity.ipBucket,
  };
}
