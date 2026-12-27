import "server-only";

import { consumeRateLimit, rateLimitBucket } from "@/lib/identity/rate-limits";
import { readVisitorIdentity } from "@/lib/security/context";

/**
 * 友链申请的接收限制。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它是**固定的**，不可配置
 * ══════════════════════════════════════════════════════════════════════════
 * 与搜索那边不同（那三个数在后台有输入框）。理由是这两件事的性质不一样：
 * 搜索的额度是站主自己的取舍（搜得爽 vs 扛得住），而申请入口是一次**匿名写入**，
 * 它的额度只该由「不让一个人把库写满」这一件事决定 —— 那不是一个站主需要调的旋钮，
 * 而是一个应当由实现保证的下限。
 *
 * 📌 所以这里没有设置项，改了就是改这三个常量。要让它可配，先问「站主凭什么
 * 知道该填多少」。
 *
 * ── 一个窗口一小时 ──────────────────────────────────────────────────────
 * 友链申请是一件**低频且需要人工审核**的事。一个人一小时提交五次以上，
 * 除了在刷没有别的解释；而服务器那一档 30 次/小时意味着即便前面那道被绕过，
 * 一整个小时也只会有 30 条待审记录进库 —— 那是站主处理得过来的量级。
 *
 * ── 两档，各挡各的 ──────────────────────────────────────────────────────
 *   一个网络出口   一层楼的 NAT 后面可能是几十个人，所以它不能定得太小
 *   整台服务器     所有请求加起来 —— 前面那档合规的一群人凑起来仍然能打满
 *
 * 两者是**与**的关系，各自独立计数（与搜索那边同一条理由：合并成一个键之后，
 * 换一个维度就等于重置了另一个维度的计数）。
 */

/** 窗口长度。一小时。 */
export const LINKER_APPLY_WINDOW_MS = 60 * 60 * 1000;

/** 一个网络出口在这个窗口里最多提交几次。 */
export const LINKER_APPLY_IP_LIMIT = 5;

/** 整台服务器在这个窗口里最多接收几次。 */
export const LINKER_APPLY_SERVER_LIMIT = 30;

export type LinkerApplyRateVerdict =
  | { allowed: true }
  | {
      allowed: false;
      /**
       * 是哪一道闸拦下的。
       *
       * ⚠️ 界面**不区分**这两档的措辞 —— 对提交方来说「换个网络再试」是一句
       * 办不到的建议。它只用于日志与将来的排查。
       */
      scope: "ip" | "server";
      /** 还要等多少秒。至少是 1（不能显示「等 0 秒」）。 */
      retryAfterSeconds: number;
    };

/**
 * 记一次申请，并判断放不放行。
 *
 * ⚠️ **被拒的那一次也计数**（两个 `consume` 都各自 +1）。那不是疏忽：
 * 事实层面它确实是一次请求；策略层面，一个正在刷的人不该因为「被拒的不算」
 * 而让计数停在原地、窗口一过就重新拿到全额。与搜索那边同一条。
 *
 * ⚠️ **没有「登录用户」那一档。** 前台申请是匿名入口，没有账号可算 ——
 * 加一档 `user` 只会是一个永远不生效的分支。
 */
export async function consumeLinkerApplyRate(): Promise<LinkerApplyRateVerdict> {
  /*
    ══════════════════════════════════════════════════════════════════════════
    ⚠️ 读身份是**尽力而为**的，读不到就只靠服务器那一档
    ══════════════════════════════════════════════════════════════════════════
    `readVisitorIdentity()` 会调 Next 的 `headers()`，而那个 API **在请求上下文之外
    会直接抛错**（`headers was called outside a request scope`）。

    真实调用都来自 Server Action（一定在请求里），所以那条路没问题。但这个方法还会
    被**探针、将来的定时任务、以及任何在请求之外调它的人**用到 —— 在那里抛错意味着
    「一个与限流无关的环境差异，让整个申请入口不可用」。

    ⚠️ 而它必须**降级**而不是**放行**：抓不到身份时服务器那一档照旧生效，
    所以没有裸奔。见下面那段「读不到 IP 这一档不生效」。

    📌 这个坑是探针抓到的：第一版直接 `await readVisitorIdentity("site")`，
    探针跑到申请那一节当场抛错 —— 而它在页面上完全正常。
  */
  let identity: { clientIp: string | null } = { clientIp: null };

  try {
    identity = await readVisitorIdentity("site");
  } catch {
    /*
      ⚠️ 刻意**不记日志、不区分错误类型**。这里的失败只有一种现实含义：
      当前不在一个请求里。把它说出来对读者没有可操作性，而放行是错的。
    */
  }

  const checks: { scope: "ip" | "server"; bucket: string; limit: number }[] = [];

  /*
    ⚠️ 读不到 IP 时**这一档不生效**（而不是退化成「所有人共用一个桶」）。
    后者会让一个读不到 IP 的环境把整站锁死 —— 而那看起来像「申请功能忽然坏了」。
    服务器那一档仍在，所以没有完全裸奔。
  */
  if (identity.clientIp) {
    checks.push({
      scope: "ip",
      bucket: rateLimitBucket("linker-apply", "ip", identity.clientIp),
      limit: LINKER_APPLY_IP_LIMIT,
    });
  }

  checks.push({
    scope: "server",
    bucket: rateLimitBucket("linker-apply", "server", "all"),
    limit: LINKER_APPLY_SERVER_LIMIT,
  });

  let worst: { scope: "ip" | "server"; verdict: { resetAt: Date } } | null = null;

  for (const check of checks) {
    const verdict = await consumeRateLimit({
      bucketKey: check.bucket,
      limit: check.limit,
      windowMs: LINKER_APPLY_WINDOW_MS,
    });

    if (verdict.allowed) continue;

    /*
      两道都超时，报**等得更久**的那一道 —— 那才是真正的解禁时间。
      报一个偏小的数会让提交方等一会儿再来、然后又被拒，而那比一开始就说实话更烦。
    */
    if (worst === null || verdict.resetAt > worst.verdict.resetAt) {
      worst = { scope: check.scope, verdict };
    }
  }

  if (worst === null) return { allowed: true };

  const retryAfterSeconds = Math.max(
    1,
    Math.ceil((worst.verdict.resetAt.getTime() - Date.now()) / 1000),
  );

  return { allowed: false, scope: worst.scope, retryAfterSeconds };
}

/**
 * 给界面看的那句话。
 *
 * ⚠️ **两档用同一句。** 「换个网络再试」对提交方是一句办不到的建议 ——
 * 他要么在 NAT 后面（换不了），要么根本不知道那是什么意思。
 * 所以只说他能做的事：等一会儿。
 *
 * 📌 与 `docs-spec.md` 那条一致：只讲「可以做什么」，不解释内部机制。
 */
export function linkerRateLimitedMessage(retryAfterSeconds: number): string {
  const minutes = Math.max(1, Math.ceil(retryAfterSeconds / 60));

  return `提交得太频繁了，请等 ${minutes} 分钟后再试。`;
}
