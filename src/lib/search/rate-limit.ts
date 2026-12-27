import "server-only";

import { consumeRateLimit, rateLimitBucket } from "@/lib/identity/rate-limits";
import { readVisitorIdentity } from "@/lib/security/context";
import { getCommittedSettingValue } from "@/lib/services/settings";
import {
  DEFAULT_SEARCH_RATE_IP_LIMIT,
  DEFAULT_SEARCH_RATE_SERVER_LIMIT,
  DEFAULT_SEARCH_RATE_USER_LIMIT,
  SEARCH_RATE_WINDOW_MS,
} from "@/lib/settings/search";

/**
 * 搜索的限流。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  三个维度，各挡各的
 * ══════════════════════════════════════════════════════════════════════════
 *   每位访客   一个人一分钟里搜了多少次
 *   单个 IP    一个网络出口一分钟里发起了多少次（一层楼的 NAT 后面可能是几十个人）
 *   整台服务器 所有请求加起来一分钟里有多少 —— 前两个都合规的一群人凑起来
 *              仍然可能把库或进程打满
 *
 * 三者是**与**的关系：任何一个超了就拒。它们各自独立计数，不合并成一个键 ——
 * 合并之后，换一个维度就等于重置了另一个维度的计数。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  「每位访客」在登录前后是两个主体
 * ══════════════════════════════════════════════════════════════════════════
 * 登录了按**账号**算，没登录按**设备 cookie** 算（`security/device.ts` 那枚
 * `space_device`，中间件签发）。
 *
 * ⚠️ 两者是**二选一**，不会同时扣 —— 同时算的话，一个登录用户会被按两种身份各扣一次，
 * 而他的实际额度会莫名其妙地减半。
 *
 * ── 为什么未登录不按 IP 算 ──────────────────────────────────────────────
 * 那正是**另一个维度**在做的事。如果「每位访客」在未登录时也按 IP，那 IP 那一档就
 * 被算了两次 —— 而后台那两个输入框会看起来互相干扰，站主调其中一个，另一个的生效
 * 阈值也跟着变。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  被拒的那一次也会计数
 * ══════════════════════════════════════════════════════════════════════════
 * 三个 `consume` 都会各自 +1，包括最终判定为「拒」的那一次。那不是疏忽：
 *
 *   · 事实层面，它**确实是一次请求**，没理由不计；
 *   · 策略层面，一个正在刷的人不该因为「被拒的不算」而让计数停在原地、窗口一过就
 *     重新拿到全额。
 *
 * 代价是：三个维度里有一个先触顶之后，另外两个仍在涨。那不影响判定（已经是拒了），
 * 只影响它们在窗口内还剩多少 —— 而那本来就该一起被消耗掉。
 */
export type SearchRateScope = "user" | "ip" | "server";

export type SearchRateVerdict =
  | { allowed: true }
  | {
      allowed: false;
      /** 是哪一道闸拦下的。界面据此决定措辞 —— 「搜索太频繁」与「服务繁忙」不是一回事。 */
      scope: SearchRateScope;
      /** 还要等多少秒。至少是 1（不能显示「等 0 秒」）。 */
      retryAfterSeconds: number;
    };

export async function consumeSearchRate(): Promise<SearchRateVerdict> {
  const [
    userEnabled,
    userLimit,
    ipEnabled,
    ipLimit,
    serverEnabled,
    serverLimit,
    identity,
  ] = await Promise.all([
    getCommittedSettingValue("search.rateUserEnabled", false),
    getCommittedSettingValue(
      "search.rateUserLimit",
      DEFAULT_SEARCH_RATE_USER_LIMIT,
    ),
    getCommittedSettingValue("search.rateIpEnabled", false),
    getCommittedSettingValue("search.rateIpLimit", DEFAULT_SEARCH_RATE_IP_LIMIT),
    getCommittedSettingValue("search.rateServerEnabled", false),
    getCommittedSettingValue(
      "search.rateServerLimit",
      DEFAULT_SEARCH_RATE_SERVER_LIMIT,
    ),
    readVisitorIdentity("site"),
  ]);

  const checks: { scope: SearchRateScope; bucket: string; limit: number }[] = [];

  if (userEnabled) {
    /*
      登录按账号、未登录按设备。两者都没有时（cookie 被清掉、而且没登录）这一档
      直接不生效 —— 那时候能挡它的只有 IP 与服务器那两道。

      ⚠️ 不用 IP 兜底。用 IP 兜的话，这一档与 IP 那一档会变成同一个桶，而后台两个
      输入框就有了隐形的联动 —— 见文件头。
    */
    const value = identity.userId ?? identity.deviceId;

    if (value !== null) {
      checks.push({
        scope: "user",
        bucket: rateLimitBucket(
          "search",
          identity.userId !== null ? "user" : "device",
          value,
        ),
        limit: userLimit,
      });
    }
  }

  if (ipEnabled && identity.ipBucket !== null) {
    checks.push({
      scope: "ip",
      bucket: rateLimitBucket("search", "ip", identity.ipBucket),
      limit: ipLimit,
    });
  }

  if (serverEnabled) {
    checks.push({
      scope: "server",
      /*
        `value` 是固定的 `"all"` —— 这个维度不分主体，所有请求共用同一个桶。
        传一个固定的串而不是省略它，是为了让键的形状与另外两个一致（三段），
        那样 `bucket_key` 在库里读起来是同一套格式。
      */
      bucket: rateLimitBucket("search", "server", "all"),
      limit: serverLimit,
    });
  }

  if (checks.length === 0) return { allowed: true };

  /*
    三个判定并发跑。

    串行的话，一次搜索要等三次数据库往返 —— 而这是个**每次搜索都要走**的路径。
    并发之后总耗时是一次往返的时间。

    ⚠️ 并发也意味着「先撞上哪一道闸」是不确定的（两个同时超时，返回的是先完成的那
    一个）。这没有实际影响：无论报哪一道，结论都是拒。
  */
  const results = await Promise.all(
    checks.map(async (check) => ({
      scope: check.scope,
      verdict: await consumeRateLimit({
        bucketKey: check.bucket,
        limit: check.limit,
        windowMs: SEARCH_RATE_WINDOW_MS,
      }),
    })),
  );

  const blocked = results.find((result) => !result.verdict.allowed);
  if (blocked === undefined) return { allowed: true };

  return {
    allowed: false,
    scope: blocked.scope,
    retryAfterSeconds: Math.max(
      1,
      Math.ceil((blocked.verdict.resetAt.getTime() - Date.now()) / 1000),
    ),
  };
}
