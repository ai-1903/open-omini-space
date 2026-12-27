import "server-only";

import { eq, inArray } from "drizzle-orm";

import { db } from "@/lib/db";
import { linkerLinks, type LinkerLink } from "@/lib/db/schema";

import {
  classifyProbeError,
  LINKER_PROBE_CONCURRENCY,
  LINKER_PROBE_TIMEOUT_MS,
  LINKER_PROBE_TTL_MS,
  needsProbe,
  nextProbeState,
  type LinkerProbeOutcome,
} from "./connectivity";
import { hostOf } from "./rules";

/**
 * 连接检测 —— **真的去连一下**的那一半。
 *
 * 判定（「所以它现在算不算失联」）在 `connectivity.ts`，是纯函数、有探针。
 * 这里只做两件事：发一个请求、按判定写回库。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它在服务端，这一点没有商量
 * ══════════════════════════════════════════════════════════════════════════
 * 参考实现把校验整段写在浏览器里（`js/inCheck.js`），我们不能那样：前台只是状态，
 * 闸在服务端。检测同理 —— 让访客的浏览器去 ping 十几个站，等于把站主的友链名单
 * 与访客的 IP 一起送出去，而且每个人看到的结论还不一样。
 */

/**
 * 探测一个地址。
 *
 * ── 为什么不是 `HEAD` ────────────────────────────────────────────────────
 * 不少站对 `HEAD` 返回 405 甚至直接断连，而它们对 `GET` 是正常的。用 `HEAD`
 * 会让一批好站被判成不可访问 —— 而那正是这一块最不能出的错。
 *
 * ── 为什么**不带** `redirect: "follow"` ───────────────────────────────────
 * 跟随重定向会一路把请求带到最终地址，而那个地址可能与我们记录的完全无关
 * （对方把整站跳去了别处）。检测要回答的是「**我们记的这个地址**还活着吗」，
 * 所以让它停在第一跳：3xx 是一个有效的、说明对方活着的回应。
 *
 * ⚠️ 只管到这里为止，**不读 body**。读了要么浪费流量，要么需要处理一个
 * 无限大小的响应 —— 而我们对内容没有任何用途。
 */
export async function probeUrl(url: string): Promise<LinkerProbeOutcome> {
  const host = hostOf(url);

  /*
    ⚠️ 库里存的是归一化之后的 origin（见 `createLink`），所以解析不了意味着
    **库里有脏数据**（手工改库、或者更早的版本写的）。那是「不可信」而不是
    「失败」—— 判成失败会让站主看到一个他改不动的失联。
  */
  if (host === null) {
    return { kind: "inconclusive", reason: "地址解析不了" };
  }

  const startedAt = Date.now();

  try {
    const response = await fetch(url, {
      method: "GET",
      redirect: "manual",
      /*
        ⚠️ `AbortSignal.timeout()` 的定时器是 **unref** 的（见 `co-work.md` 坑 20）——
        它不会自己拖住事件循环。这在短命进程里是好事（脚本能正常退出），
        但意味着**必须 `await` 到底**，不能 fire-and-forget。
      */
      signal: AbortSignal.timeout(LINKER_PROBE_TIMEOUT_MS),
      headers: {
        /*
          ⚠️ 带上一个说明身份的 UA。不带的话，一部分站会把我们当成爬虫直接断连 ——
          而那时得到的结论是「失联」，与事实相反。这个字符串也让对方在日志里
          看得出这是谁，而不是一个匿名的抓取。
        */
        "user-agent": "iCerya-Space-Linker/1.0 (+friendly-link-reachability-check)",
        accept: "text/html,*/*;q=0.8",
      },
      cache: "no-store",
    });

    const latencyMs = Date.now() - startedAt;

    /*
      2xx 与 3xx 都算活着。
      ⚠️ 3xx 尤其重要：我们**没有**跟随重定向，所以一个正常的 http→https 跳转
      在这里就是一个 301 —— 判成失败会让一大批好站消失。
    */
    if (response.status < 400) {
      return { kind: "ok", latencyMs, status: response.status };
    }

    /*
      4xx / 5xx 归到「不可信」。**那台机器活着** —— 它对我们的请求给了回应，
      只是这一条没成。把它判成失联会让站主删掉一个正常的友链。
      （403 是最常见的：一些站对不带 cookie 的请求一律拒绝。）
    */
    return {
      kind: "inconclusive",
      reason: `对方回了 HTTP ${response.status}`,
    };
  } catch (error) {
    const latencyMs = Date.now() - startedAt;

    /*
      ⚠️ **超时要与别的错误分开。** 超时的意思是「不知道」；而域名解析不了、
      连接被拒是**确定的失败**。混在一起会让一次网络抖动把好站判死。
    */
    if (error instanceof Error && error.name === "TimeoutError") {
      return {
        kind: "inconclusive",
        reason: `超过 ${Math.round(LINKER_PROBE_TIMEOUT_MS / 1000)} 秒没有回应`,
      };
    }

    const message = error instanceof Error ? error.message : String(error);

    /*
      ══════════════════════════════════════════════════════════════════════
      ⚠️ 只看 `error.message` 是**不够的** —— 真实原因在 `error.cause` 里
      ══════════════════════════════════════════════════════════════════════
      Node 的 `fetch`（undici）把底层错误包了一层：域名解析不了时，
      `error.message` 永远是那句 `"fetch failed"`，而 `ENOTFOUND` 躺在
      `error.cause.code` 里。

      第一版只测了 `message`，于是**每一个不存在的域名都落进了 `inconclusive`**
      —— 而那一档的语义是「结果不可信、不改变状态」。后果是：
      **一个死掉的站永远不会被标成失联**，也就是这一整块功能没有作用。
      而且它不报错、不留日志，只是那个站一直显示「可访问」。

      📌 这是真连一次才发现的（冒烟测试跑了三个真实地址）—— 判定那一侧的探针
      全绿，因为它喂进去的是**已经分好类的结果**，而分错类的那一步在它上游。
    */
    const cause: unknown =
      error instanceof Error && error.cause instanceof Error
        ? error.cause
        : error;

    const causeMessage =
      cause instanceof Error ? cause.message : String(cause ?? "");

    const code =
      (cause as NodeJS.ErrnoException).code ??
      (error as NodeJS.ErrnoException).code ??
      "";

    const detail = [code, causeMessage, message].filter(Boolean).join(" / ");

    void latencyMs;

    /*
      分类这一步在 `connectivity.ts` 里（纯函数、有断言）—— 它**必须**能单独测，
      因为判定的探针喂进去的是已经分好类的结果，看不见这一步。
      这个函数的参数是**合并之后**的描述，理由见它自己的注释。
    */
    return classifyProbeError(detail) === "failed"
      ? { kind: "failed", reason: detail }
      : { kind: "inconclusive", reason: detail };
  }
}

/* -------------------------------------------------------------------------- */
/* 一轮检测                                                                    */
/* -------------------------------------------------------------------------- */

export type ProbeRunSummary = {
  /** 本轮真的去连了几个。 */
  probed: number;
  /** 因为还没到 TTL 而跳过的。 */
  skipped: number;
  online: number;
  offline: number;
  unknown: number;
  /** 有些站上一轮还是通的，这一轮变成不通了 —— 界面要标出来。 */
  wentOffline: number;
};

/**
 * 跑一轮检测：把**过期了的**那些链接各连一次，写回库。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 三件关于「别拖垮站点」的事
 * ══════════════════════════════════════════════════════════════════════════
 *   1. **只测过期的。** `needsProbe()` 判，而不是每次全测 —— 否则一个链接多、
 *      周期又短的站点会把出站带宽吃光，而那看起来像「站点突然变慢」。
 *   2. **有并发上限。** 一次全发出去会占满出站连接，那是**与前台访客抢同一份
 *      资源**。上限见 `LINKER_PROBE_CONCURRENCY`。
 *   3. **超时远小于下一轮的间隔。** 否则两轮会叠在一起，后果同上。
 *
 * ── 它不删任何东西 ──────────────────────────────────────────────────────
 * 一个站挂了就只是标成「不可访问」，**不会被删掉、也不会被隐藏**。那是站主的决定
 * （见「链接」那一页的隐藏按钮）—— 自动隐藏会让一次网络故障把整页友链抹掉。
 *
 * @param options.linkIds 只测这几条。不给表示测全部过期的。
 * @param options.force 忽略 TTL，全部重测。
 */
export async function refreshReachability(
  options: { linkIds?: readonly string[]; force?: boolean } = {},
): Promise<ProbeRunSummary> {
  const all = await selectProbeCandidates(options.linkIds);

  const now = Date.now();

  const due = options.force
    ? all
    : all.filter((link) => needsProbe(link.checkedAt, now, LINKER_PROBE_TTL_MS));

  const summary: ProbeRunSummary = {
    probed: 0,
    skipped: all.length - due.length,
    online: 0,
    offline: 0,
    unknown: 0,
    wentOffline: 0,
  };

  if (due.length === 0) return summary;

  const results = await mapWithConcurrency(
    due,
    LINKER_PROBE_CONCURRENCY,
    async (link) => ({ link, outcome: await probeUrl(link.url) }),
  );

  for (const { link, outcome } of results) {
    const next = nextProbeState(
      {
        reachability: link.reachability,
        latencyMs: link.latencyMs,
        consecutiveFailures: link.consecutiveFailures,
      },
      outcome,
    );

    summary.probed += 1;
    if (next.reachability === "online") summary.online += 1;
    else if (next.reachability === "offline") summary.offline += 1;
    else summary.unknown += 1;

    if (link.reachability !== "offline" && next.reachability === "offline") {
      summary.wentOffline += 1;
    }

    await db
      .update(linkerLinks)
      .set({
        reachability: next.reachability,
        latencyMs: next.latencyMs,
        consecutiveFailures: next.consecutiveFailures,
        checkedAt: new Date(),
      })
      .where(eq(linkerLinks.id, link.id));
  }

  return summary;
}

/** 探测要读的那几列 —— **不取整行**，尤其是正文那类用不上的。 */
async function selectProbeCandidates(
  linkIds?: readonly string[],
): Promise<
  Array<
    Pick<
      LinkerLink,
      "id" | "url" | "reachability" | "latencyMs" | "consecutiveFailures" | "checkedAt"
    >
  >
> {
  /*
    ⚠️ **只测「已通过」的。** 待审的、已拒绝的链接去连它们毫无意义 ——
    而一次误伤是真实的：站主还没决定收不收那个站，后台却已经替它发了一堆请求。
  */
  const query = db
    .select({
      id: linkerLinks.id,
      url: linkerLinks.url,
      reachability: linkerLinks.reachability,
      latencyMs: linkerLinks.latencyMs,
      consecutiveFailures: linkerLinks.consecutiveFailures,
      checkedAt: linkerLinks.checkedAt,
    })
    .from(linkerLinks)
    .where(eq(linkerLinks.reviewStatus, "approved"));

  const rows = await query;

  if (!linkIds || linkIds.length === 0) return rows;

  /*
    指定了 id 时在内存里过滤，而不是再发一条 `inArray` —— 上面那条查询本来就要
    跑（它是「approved」这个条件的唯一来源），多一条查询只会让两处的条件有分岔。
  */
  const wanted = new Set(linkIds);
  return rows.filter((row) => wanted.has(row.id));
}

/**
 * 有并发上限的 map。
 *
 * ⚠️ 不用 `Promise.all(items.map(...))` —— 那是**无上限**的，几十上百条链接会
 * 一次全发出去。这个函数的全部意义就是那个上限。
 *
 * 实现是「固定数量的工人各自取下一个」：比按批次（每 6 个一批、等全部回来再发下一批）
 * 快 —— 批次会被最慢的那一个拖住，而工人模型里一个慢的只占住一个工人。
 */
async function mapWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  worker: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let cursor = 0;

  const runners = Array.from(
    { length: Math.min(limit, items.length) },
    async () => {
      for (;;) {
        const index = cursor;
        cursor += 1;

        if (index >= items.length) return;

        results[index] = await worker(items[index]);
      }
    },
  );

  await Promise.all(runners);

  return results;
}

/* -------------------------------------------------------------------------- */
/* 供服务层用的入口                                                             */
/* -------------------------------------------------------------------------- */

/**
 * 一键检测全部链接（忽略 TTL）。
 *
 * 与后台「检测选中」共用同一条实现：每个链接一次探测、并发上限、超时与三档判定都在
 * `probeUrl` 与 `nextProbeState` 里。本层只负责把 id 全集取出来 —— 一次全量检测的
 * 代价是 N 次出站请求，因此界面按钮要有忙状态且服务端仍受并发上限约束。
 */
export async function probeAllLinksNow(): Promise<ProbeRunSummary> {
  const rows = await db.select({ id: linkerLinks.id }).from(linkerLinks);

  return probeLinksNow(rows.map((row) => row.id));
}

/**
 * 探测指定的一批链接（**忽略 TTL**）。
 *
 * 后台那个「立即检测」按钮用它 —— 站主点了就是要现在看，而不是「等到 TTL 到了
 * 再说」。所以它与定时那一轮走的是同一条实现，只是 `force` 不同。
 *
 * ⚠️ **没有频率限制。** 它可以被反复点，每次都真的发一轮请求出去 ——
 * 那是站主自己的操作，代价落在他自己的站上，不像前台的申请入口那样是匿名的。
 * 但界面应当在他点完之后告诉他用了多久。
 */
export async function probeLinksNow(
  linkIds: readonly string[],
): Promise<ProbeRunSummary> {
  if (linkIds.length === 0) {
    return {
      probed: 0,
      skipped: 0,
      online: 0,
      offline: 0,
      unknown: 0,
      wentOffline: 0,
    };
  }

  const rows = await db
    .select({ id: linkerLinks.id, url: linkerLinks.url })
    .from(linkerLinks)
    .where(inArray(linkerLinks.id, [...linkIds]));

  const outcomes = await mapWithConcurrency(
    rows,
    LINKER_PROBE_CONCURRENCY,
    async (row) => ({ row, outcome: await probeUrl(row.url) }),
  );

  const summary: ProbeRunSummary = {
    probed: 0,
    skipped: 0,
    online: 0,
    offline: 0,
    unknown: 0,
    wentOffline: 0,
  };

  for (const { row, outcome } of outcomes) {
    /*
      这里**读回那一行当前的状态**再判 —— 手工触发的一轮同样要遵守
      「连续失败才判失联」，而不是「点一次就重新算」。
    */
    const [current] = await db
      .select({
        reachability: linkerLinks.reachability,
        latencyMs: linkerLinks.latencyMs,
        consecutiveFailures: linkerLinks.consecutiveFailures,
      })
      .from(linkerLinks)
      .where(eq(linkerLinks.id, row.id))
      .limit(1);

    if (!current) continue;

    const next = nextProbeState(current, outcome);

    summary.probed += 1;
    if (next.reachability === "online") summary.online += 1;
    else if (next.reachability === "offline") summary.offline += 1;
    else summary.unknown += 1;

    if (current.reachability !== "offline" && next.reachability === "offline") {
      summary.wentOffline += 1;
    }

    await db
      .update(linkerLinks)
      .set({
        reachability: next.reachability,
        latencyMs: next.latencyMs,
        consecutiveFailures: next.consecutiveFailures,
        checkedAt: new Date(),
      })
      .where(eq(linkerLinks.id, row.id));
  }

  return summary;
}
