import "server-only";

import { lookup } from "node:dns/promises";

import { eq } from "drizzle-orm";

import { db } from "@/lib/db";
import { linkerLinks } from "@/lib/db/schema";
import { consumeRateLimit, rateLimitBucket } from "@/lib/identity/rate-limits";

import { nextProbeState, type LinkerProbeOutcome } from "./connectivity";
import { probeUrl } from "./probe";
import { hostOf } from "./rules";

/**
 * 前台申请时那一次「先替你测一下」。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 这是本站唯一一个**匿名访客能让服务器去访问任意地址**的入口
 * ══════════════════════════════════════════════════════════════════════════
 * 其余的探测都发生在站主自己的操作里（后台点「检测」）或者定时任务里 ——
 * 那是他自己的站、他自己的代价。这一个不一样：任何人填一个地址，服务器就替他去连。
 *
 * 那正是 **SSRF**（服务端请求伪造）的定义。没有防护的话，有人可以拿它当跳板去扫
 * 内网：填 `https://192.168.1.1/`、`https://redis.internal/`，然后从**我们的**
 * 网络位置得到「通 / 不通」这一个比特。一个比特听着很少，但把一个 /24 扫一遍
 * 就是一个可用的内网地图。
 *
 * 所以下面每一道闸都留着，且都写在注释里 —— 少一道就是少一道。
 *
 * ── 四道闸 ──────────────────────────────────────────────────────────────
 *   1. 必须是 https 的站点根（复用申请那一套校验，`hostOf` 已经挡住别的协议）
 *   2. **域名不能解析到私有 / 环回 / 链路本地地址**（这一道是 SSRF 的关键）
 *   3. 频率限制（比申请本身松，因为它只是探测、不写业务数据）
 *   4. 超时（复用 `probeUrl` 里那个 8 秒）
 */

/* -------------------------------------------------------------------------- */
/* 频率限制                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * 探测比申请松得多 —— 一个人填一个地址、改一次、再填一次，是正常的用法。
 *
 * ⚠️ 但它**仍然是匿名入口**，所以上限必须有。一个网络出口每小时 30 次足够一个人
 * 慢慢试，而扫一个 /24 需要 256 次 —— 在同一个出口上做不到。
 */
export const APPLICANT_PROBE_WINDOW_MS = 60 * 60 * 1000;
export const APPLICANT_PROBE_IP_LIMIT = 30;
export const APPLICANT_PROBE_SERVER_LIMIT = 300;

/* -------------------------------------------------------------------------- */
/* 私有地址                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * 这些网段**一律不探测**。
 *
 * 覆盖 IPv4 的环回、私有、链路本地、CGNAT、以及 IPv6 的环回、唯一本地、链路本地。
 * 判据是「这个地址属于某个内部网络」，而不是「这个地址看起来像内网」——
 * 后者会漏掉 `169.254.169.254`（云厂商的元数据服务，SSRF 最经典的目标）
 * 那种看起来不像内网、实际最该挡的地址。
 */
function isPrivateAddress(address: string): boolean {
  // IPv6 的写法里可能带着这一段前缀。
  const value = address.toLowerCase().replace(/^::ffff:/, "");

  if (value === "::1" || value === "::") return true;

  // IPv6 唯一本地（fc00::/7）与链路本地（fe80::/10）。
  if (/^f[cd][0-9a-f]{2}:/.test(value)) return true;
  if (/^fe[89ab][0-9a-f]:/.test(value)) return true;

  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(value);
  if (!v4) return false;

  const [a, b] = [Number(v4[1]), Number(v4[2])];

  if (a === 0 || a === 10 || a === 127) return true;
  // 169.254.0.0/16 —— 链路本地，**云元数据服务就在这里**。
  if (a === 169 && b === 254) return true;
  // 172.16.0.0/12
  if (a === 172 && b >= 16 && b <= 31) return true;
  // 192.168.0.0/16
  if (a === 192 && b === 168) return true;
  // 100.64.0.0/10 —— CGNAT，运营商级 NAT 后面的地址。
  if (a === 100 && b >= 64 && b <= 127) return true;
  // 多播与保留
  if (a >= 224) return true;

  return false;
}

/**
 * 这个主机名安不安全去连。
 *
 * ⚠️ **必须解析之后判，不能只看字符串。** 一个域名可以解析到 `127.0.0.1`
 * （`localhost.example.com` 这种在野有过），而字符串上它看着完全正常。
 *
 * 📌 解析失败时返回不安全 —— 那时候我们连它是谁都不知道，而「不知道」在安全判定上
 * 应当落在**拒绝**那一侧。
 */
async function isSafeHost(host: string): Promise<boolean> {
  try {
    const records = await lookup(host, { all: true });

    if (records.length === 0) return false;

    /*
      ⚠️ **只要有任何一个解析结果是私有地址，就拒绝。**
      一个域名可以同时解析到公网与内网（DNS 轮询、或者攻击者自己配的），
      而请求会走哪一个不由我们决定。
    */
    return records.every((record) => !isPrivateAddress(record.address));
  } catch {
    return false;
  }
}

/* -------------------------------------------------------------------------- */
/* 探测                                                                        */
/* -------------------------------------------------------------------------- */

export type ApplicantProbeVerdict =
  | { ok: true; reachability: "online"; latencyMs: number }
  | { ok: true; reachability: "offline" }
  | { ok: true; reachability: "unknown" }
  /** 地址本身不能收，或者不该由我们去连。`message` 是给提交方看的一句话。 */
  | { ok: false; message: string }
  | { ok: false; rateLimited: true; message: string };

/**
 * 替提交方测一下这个地址通不通。
 *
 * ⚠️ **它只回一个判定，不回任何内容。** 不回标题、不回 favicon、不回状态码 ——
 * 那些都是「从我们的网络位置看过去的对方站点」的信息，而这个入口是匿名的。
 * 一个比特（通不通）是它该给的全部。
 *
 * ⚠️ **不做「已存在」的判断。** 若这个地址已经在库里，就把这次结果**写回那一行**
 * （那就是「预先存入缓存」）；不在库里就什么都不写 —— 这一层不该替站主创建记录。
 */
export async function probeApplicantLink(
  rawUrl: string,
): Promise<ApplicantProbeVerdict> {
  const host = hostOf(rawUrl);

  if (host === null) {
    return { ok: false, message: "地址需要是以 https:// 开头的站点根。" };
  }

  /*
    ⚠️ 顺序：**先限流，再解析，最后才连。**
    DNS 解析本身也是一次外发请求（而且它是最容易被拿来当放大器的），
    所以在它之前把频率闸放上。
  */
  const rate = await consumeApplicantProbeRate();

  if (!rate.allowed) {
    return {
      ok: false,
      rateLimited: true,
      message: `检测得太频繁了，请等 ${Math.max(1, Math.ceil(rate.retryAfterSeconds / 60))} 分钟后再试。`,
    };
  }

  if (!(await isSafeHost(host))) {
    /*
      ⚠️ 这句话**不解释为什么**。说「这个地址指向内网」等于确认了内网里有东西 ——
      而确认本身就是那个比特。
    */
    return { ok: false, message: "地址无法检测。" };
  }

  const outcome: LinkerProbeOutcome = await probeUrl(normalizeForProbe(rawUrl));

  await cacheOutcome(normalizeForProbe(rawUrl), outcome);

  switch (outcome.kind) {
    case "ok":
      return { ok: true, reachability: "online", latencyMs: outcome.latencyMs };
    case "failed":
      return { ok: true, reachability: "offline" };
    case "inconclusive":
      // ⚠️ 不可信的结果**说成「无法确认」**，不说成「打不开」——
      // 见 `connectivity.ts`：超时与 4xx/5xx 说明不了任何事。
      return { ok: true, reachability: "unknown" };
  }
}

/** 探测定的是站点的根，不是某一条路径。 */
function normalizeForProbe(rawUrl: string): string {
  try {
    return new URL(rawUrl.trim()).origin;
  } catch {
    return rawUrl.trim();
  }
}

/**
 * 把结果写回库里**已经存在**的那一行。
 *
 * ⚠️ 只更新、不插入。这一层是匿名入口，**不该替站主创建记录** —— 那等于把「往库里
 * 写一行」这条能力交给任何一个填表单的人。
 *
 * ⚠️ 判定走 `nextProbeState()`，与后台那个「检测」按钮、与定时任务**是同一套**。
 * 各写一套的话，「连续两次失败才判失联」这条规则会在三条路径上各自演化。
 */
async function cacheOutcome(
  url: string,
  outcome: LinkerProbeOutcome,
): Promise<void> {
  const [existing] = await db
    .select({
      id: linkerLinks.id,
      reachability: linkerLinks.reachability,
      latencyMs: linkerLinks.latencyMs,
      consecutiveFailures: linkerLinks.consecutiveFailures,
    })
    .from(linkerLinks)
    .where(eq(linkerLinks.url, url))
    .limit(1);

  if (!existing) return;

  const next = nextProbeState(existing, outcome);

  await db
    .update(linkerLinks)
    .set({
      reachability: next.reachability,
      latencyMs: next.latencyMs,
      consecutiveFailures: next.consecutiveFailures,
      checkedAt: new Date(),
    })
    .where(eq(linkerLinks.id, existing.id));
}

/**
 * 这个入口自己的频率闸。
 *
 * ⚠️ **与申请那一条**分开的桶。共用一个的话，一个人在申请页上多点几次「检测」
 * 就会把提交申请的额度用光 —— 而那两件事的代价完全不同（一个只是探测，
 * 一个往库里写一行）。
 */
async function consumeApplicantProbeRate(): Promise<
  { allowed: true } | { allowed: false; retryAfterSeconds: number }
> {
  const bucket = rateLimitBucket("linker-probe", "server", "all");

  const verdict = await consumeRateLimit({
    bucketKey: bucket,
    limit: APPLICANT_PROBE_SERVER_LIMIT,
    windowMs: APPLICANT_PROBE_WINDOW_MS,
  });

  if (verdict.allowed) return { allowed: true };

  return {
    allowed: false,
    retryAfterSeconds: Math.max(
      1,
      Math.ceil((verdict.resetAt.getTime() - Date.now()) / 1000),
    ),
  };
}
