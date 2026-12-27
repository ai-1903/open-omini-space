/**
 * 连接检测的**判定** —— 纯函数，不碰网络也不碰库。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么这一块值得单独做
 * ══════════════════════════════════════════════════════════════════════════
 * 友链这个功能真正的价值是「**链出去的那些站还活着吗**」。一个不做连通性检测的
 * 友链页，三个月后就是一堆死链 —— 而站主不会知道，因为死链看起来和活链一模一样。
 *
 * 参考实现有一整套（并发 Ping + 四级延迟状态机 + 19 分钟自动缓存），
 * 这一块照它的思路做。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 一次探测失败**不等于**「失联」
 * ══════════════════════════════════════════════════════════════════════════
 * 这是这一块最容易做错的地方，而它的代价落在站主身上：**他会去处理一批其实好着的站**。
 *
 * 所以判定分三档，而不是两档：
 *
 *   `online`   拿到了正常响应。
 *   `offline`  **连续**两次确定的失败（域名解析不了、连接被拒）。
 *   `unknown`  探测了，但**结果不可信**（超时、TLS 出错、对方回了 4xx/5xx）。
 *
 * 第三档是重点：超时可能只是那一刻网络抖了，而 4xx/5xx 说明**那台机器活着**、
 * 只是这一条请求没成 —— 把它判成「失联」会让站主删掉一个正常的友链。
 *
 * 📌 **「不知道」必须在界面上画成「不知道」。** 把它画成「失联」，
 * 等于把这一档删掉。
 */

import type { LinkerReachability } from "./model";

/* -------------------------------------------------------------------------- */
/* 延迟档位                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * 四级延迟状态机。
 *
 * ⚠️ 它**不参与**「通不通」的判定 —— 一个 5 秒才回应的站是**活着**的。
 * 它只回答「有多慢」，用于界面上的分级显示与「这个站要不要再看一眼」。
 *
 * 把两者合成一档（比如「超过 3 秒算失联」）是最省事的做法，也是最糟的：
 * 一个慢站会被判死，而站主没有任何办法知道那是慢而不是没了。
 */
export const LINKER_LATENCY_TIERS = [
  { id: "fast", label: "很快", maxMs: 300 },
  { id: "normal", label: "正常", maxMs: 1000 },
  { id: "slow", label: "偏慢", maxMs: 3000 },
  { id: "verySlow", label: "很慢", maxMs: Number.POSITIVE_INFINITY },
] as const;

export type LinkerLatencyTier = (typeof LINKER_LATENCY_TIERS)[number]["id"];

export function latencyTierOf(latencyMs: number): LinkerLatencyTier {
  for (const tier of LINKER_LATENCY_TIERS) {
    if (latencyMs <= tier.maxMs) return tier.id;
  }

  // 上面最后一档的 `maxMs` 是无穷大，走不到这里。写出来是为了让类型收得住。
  return "verySlow";
}

/* -------------------------------------------------------------------------- */
/* 一次探测的结果                                                              */
/* -------------------------------------------------------------------------- */

/**
 * 一次探测的三种结局。
 *
 * ⚠️ **`inconclusive` 与 `failed` 的分开是这一块的要点**，见文件头。
 */
export type LinkerProbeOutcome =
  | { kind: "ok"; latencyMs: number; status: number }
  /** 确定的失败：域名解析不了、连接被拒、证书链断裂。 */
  | { kind: "failed"; reason: string }
  /** 结果不可信：超时、对方回了 4xx/5xx、以及其它说不清的情况。 */
  | { kind: "inconclusive"; reason: string };

/**
 * 连续失败多少次才判「失联」。
 *
 * 两次而不是一次：一次失败可能只是那一刻网络抖了，而「失联」这个结论一旦写下去，
 * 站主就会去处理一个其实好着的站。也不能太高 —— 三次意味着一个真的挂了的站
 * 要过三个检测周期才被发现，而在那之前它在前台看起来完全正常。
 */
export const OFFLINE_AFTER_FAILURES = 2;

/**
 * 探测结果的存放状态 —— 判定要用到的那几个字段。
 */
export type LinkerProbeState = {
  reachability: LinkerReachability;
  latencyMs: number | null;
  consecutiveFailures: number;
};

/**
 * 一次探测之后，这几个字段该变成什么。
 *
 * ⚠️ **纯函数、不改输入。** 探测那一侧只管把结果递进来，所有「所以它现在算不算
 * 失联」的判断都在这里 —— 于是这一段可以在探针里逐条钉住，而不必真的去连一个
 * 挂了的站。
 */
export function nextProbeState(
  previous: LinkerProbeState,
  outcome: LinkerProbeOutcome,
): LinkerProbeState {
  switch (outcome.kind) {
    case "ok":
      /*
        通了 —— 计数清零、延迟记下来。
        ⚠️ 清零而不是保留：`consecutiveFailures` 的名字就是「**连续**失败」，
        保留一个历史总数会让它变成另一回事（而那个数没有任何地方要用）。
      */
      return {
        reachability: "online",
        latencyMs: outcome.latencyMs,
        consecutiveFailures: 0,
      };

    case "failed": {
      const failures = previous.consecutiveFailures + 1;

      return {
        reachability: failures >= OFFLINE_AFTER_FAILURES ? "offline" : "unknown",
        /*
          ⚠️ 延迟**清掉**。上一次的 200ms 配着现在的「失联」显示会让人以为
          那个站是「慢到失联」，而事实是这一次它根本没回。
        */
        latencyMs: null,
        consecutiveFailures: failures,
      };
    }

    case "inconclusive":
      /*
        ⚠️ **不动 `consecutiveFailures`，也不动 `reachability`。**

        超时可能是网络抖动，4xx/5xx 说明对方活着 —— 两种都不该让计分往前走。
        而把当前状态改成 `unknown` 也不行：一个昨天确认能连上的站，今天超时一次
        就变成「不知道」，比保留「可访问」更没信息量。

        📌 结果就是：**这一档不产生新信息，只是不推翻旧的。** 界面上那一档留给
        「从来没探测过」（`unknown` 的初值）。
      */
      return previous;
  }
}

/* -------------------------------------------------------------------------- */
/* 错误分类                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * 这几种错误码说明「这个域名/这台机器现在不在了」——**确定的失败**。
 *
 * ⚠️ 这张名单之外的**一律归「不可信」**。这个方向是刻意的：一张过宽的名单
 * （比如「凡是错误码里带 ERR 的都算失败」）会把 TLS 出错、代理问题这些
 * 「我们说不清」的情况算成对方挂了，而那正是要防的事。
 */
const DEFINITE_FAILURE_CODES = [
  "ENOTFOUND",
  "EAI_AGAIN",
  "ECONNREFUSED",
  "ECONNRESET",
  "EHOSTUNREACH",
  "ERR_INVALID_URL",
];

/**
 * 一次 `fetch` 抛出来的错误该怎么归类。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 这个函数存在的理由：**分错类的那一步，判定那一侧看不见**
 * ══════════════════════════════════════════════════════════════════════════
 * `nextProbeState()` 收到的是**已经分好类的结果** —— 所以它的探针再全，
 * 也拦不住「一个不存在的域名被分到 `inconclusive`」这种错。而那一档的语义是
 * 「什么都不改」，后果是**死掉的站永远不会被标成失联**，也就是这一整块没有作用。
 *
 * 这不是假设：第一版在 `probe.ts` 里就地用正则测 `error.message`，
 * 而 Node 的 `fetch`（undici）把底层错误包了一层 —— `message` 永远是
 * `"fetch failed"`，真实原因（`ENOTFOUND`）在 `error.cause` 里。
 * 于是每一个不存在的域名都落进了 `inconclusive`。**冒烟测试跑了三个真实地址才抓到。**
 *
 * 所以分类这一步提到纯函数里来，有它自己的断言。调用方（`probe.ts`）负责
 * 把 `error.cause` 里的 `code` 与消息都取出来递给它 —— 那一段的坑写在它的注释里。
 *
 * @param detail **合并之后**的错误描述（错误码 + 两层消息）。见上面那段：
 *   只传 `error.message` 会让这个函数永远返回 `inconclusive`。
 */
export function classifyProbeError(
  detail: string,
): "failed" | "inconclusive" {
  return DEFINITE_FAILURE_CODES.some((code) => detail.includes(code))
    ? "failed"
    : "inconclusive";
}

/* -------------------------------------------------------------------------- */
/* 缓存                                                                        */
/* -------------------------------------------------------------------------- */

/**
 * 一次探测多久算新鲜。
 *
 * ⚠️ **它是「多久重测一遍」，不是「结果缓存多久」。** 判据是「这一行该不该重新
 * 探测」，不是「这个值还能不能用」—— 后者会让界面上显示一个已知过期的值，
 * 而站主看不出来。
 *
 * 19 分钟这个数来自参考实现。为什么不是整二十分钟：整数的周期会和别的定时任务
 * （缓存失效、日志轮转）对齐，于是一堆事情挤在同一分钟里做。19 是一个质数，
 * 长期跑下来会自然地错开。
 */
export const LINKER_PROBE_TTL_MS = 19 * 60 * 1000;

/** 这一行现在该不该重新探测。 */
export function needsProbe(
  checkedAt: Date | null,
  now: number,
  ttlMs: number = LINKER_PROBE_TTL_MS,
): boolean {
  // 从来没测过 —— 当然要测。
  if (checkedAt === null) return true;

  return now - checkedAt.getTime() >= ttlMs;
}

/**
 * 一次探测的超时。
 *
 * ⚠️ 它比 `LINKER_PROBE_TTL_MS` 小三个数量级，这不是巧合：探测必须**远早于**
 * 下一轮开始之前全部结束，否则两轮会叠在一起，而叠起来的后果是所有请求同时发出、
 * 整个站变慢 —— 那正是「加了一个后台任务之后站点开始卡」的典型成因。
 */
export const LINKER_PROBE_TIMEOUT_MS = 8000;

/**
 * 同时最多探测几个。
 *
 * 为什么要有上限：链接多的时候（几十上百条）一次全发出去会占满出站连接，
 * 而那是**与前台访客抢同一份资源**。串行则太慢（100 条 × 8 秒超时 = 13 分钟）。
 */
export const LINKER_PROBE_CONCURRENCY = 6;
