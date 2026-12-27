import "server-only";

import { lookup } from "node:dns/promises";

import { parseCard } from "@/lib/link-card/parse";
import { isFetchableTarget, isPublicAddress } from "@/lib/link-card/target";
import type { LinkCard } from "@/lib/link-card/types";

/**
 * 去外站抓一张卡片要的那点元数据。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  这是一个**服务器去访问任意外站**的地方，全部风险集中在这里
 * ══════════════════════════════════════════════════════════════════════════
 * 地址的判断（协议、字面量、解析结果）在 `target.ts`，那里也写了三道防线各挡什么、以及
 * **它挡不住什么**（DNS rebinding）。这个文件负责把那些判断**用在每一跳上**，并给这次
 * 出站请求套上四个上限。
 *
 * 把 HTML 读成一张卡片那一段不在这里，在 `parse.ts` —— 那一段是纯函数，因此探针能直接
 * 拿写死的 HTML 盯住它。这里剩下的是**只有联网才能验**的那部分。
 *
 * ── 四个上限，缺一个都能被拿来消耗这台机器 ──────────────────────────────
 *
 *   超时       `AbortSignal.timeout`。一个永远不返回的地址会让这次请求一直挂着，
 *              而它占的是一条连接与一份内存。
 *   重定向     最多 3 跳，**而且每一跳都重新过一遍地址判断**。见下面 `fetchDocument`
 *              里那段 —— 这是最容易漏的一处。
 *   响应体     最多 1 MB。我们只要 `<head>`，而一个不设上限的读取会被一个无限流的
 *              地址拖到把内存吃光。
 *   长度       标题与摘要的截断在 `parse.ts` 里。
 *
 * ── 缓存分两层，各管各的 ────────────────────────────────────────────────
 *
 * **浏览器那一层**在 `app/api/link-card/route.ts` 的响应头上（`cache-control`），那是
 * 免费的一层：同一个读者第二次看到同一个地址时，请求根本不出浏览器。这一层不需要我们
 * 维护任何东西，所以能用就用。
 *
 * **服务端这一层**是下面这个带 TTL 的 `Map`。用它是**权衡后的选择，不是「项目里没这么
 * 干过」**：站主 2026-09-11 说过「以前没有不代表现在不能有，方便就直接做」，所以规矩
 * 不是「不许引入缓存」，而是**用哪一套要说得清**。
 *
 * 这里没用 `"use cache"` / `unstable_cache` 的具体理由只有一条：**这一份数据不值得一套
 * 新的失效模型**。它是页面上一小块装饰，陈旧了没有任何后果（一个站点的标题改了，卡片
 * 一天后跟上完全够）。而框架缓存会带来一个全站性的问题 ——「哪些东西被缓存了、什么时候
 * 失效、谁能失效它」，`lib/cache-tags.ts` 里那两条记录（`SETTINGS_TAG` 与
 * `ARTICLES_TAG` 先后被删）说的正是这个问题有多容易答错。
 *
 * 换句话说：**哪天这张卡片变成了不该陈旧的东西**（比如它要参与权限判断、或者要跟着
 * 站主的修改立即变），那就该换成能按标签失效的那一套，而不是把这里的 TTL 调短。TTL 调短
 * 只是让「陈旧」变得更少见，不是让它消失。
 *
 * 这个 `Map` 跟着进程生灭，够用：一次失败的抓取在十分钟内不再重试（负面缓存 —— 没有它，
 * 一个挂掉的地址会在每次页面打开时被重打一遍），成功的结果留一天。多进程部署时每个进程
 * 各有一份，代价是同一个地址可能被抓两次 —— 相对引入一套分布式缓存，这个代价小得多。
 */

/** 单次请求的超时。够慢站的首页吐完 `<head>`，又不至于让一个挂住的地址拖住渲染。 */
const TIMEOUT_MS = 6000;

/** 最多 1 MB。meta 标签在 `<head>` 里，用不到更多。 */
const MAX_BYTES = 1024 * 1024;

/** 最多 3 跳。正常站点一次跳转到头，多的多半是在绕。 */
const MAX_REDIRECTS = 3;

/** 成功结果的存活时间。站点的标题不会一天变好几次。 */
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;

/** 失败结果的存活时间。短一些，但足以挡住「每次刷新都重打一遍」。 */
const FAILURE_TTL_MS = 10 * 60 * 1000;

/** 缓存条目上限。超了就丢最久没被用到的那个。 */
const CACHE_MAX = 500;

/**
 * 出站请求的 User-Agent。
 *
 * 说清自己是谁、以及它在干什么。伪装成一个浏览器去骗过那些「挡住爬虫」的站点是**故意
 * 不做**的：这个站点用自己的名字去要一张预览图，对方不愿意给就算了（卡片退化成一行
 * 普通链接）。
 */
const USER_AGENT =
  "Mozilla/5.0 (compatible; link-preview/1.0; +https://github.com/)";

type CacheEntry = {
  at: number;
  /** `null` 表示上次抓取失败了 —— 那是负面缓存，不是「没查过」。 */
  card: LinkCard | null;
};

const cache = new Map<string, CacheEntry>();

function cacheGet(key: string): CacheEntry | null {
  const entry = cache.get(key);
  if (!entry) return null;

  const ttl = entry.card === null ? FAILURE_TTL_MS : CACHE_TTL_MS;
  if (Date.now() - entry.at > ttl) {
    cache.delete(key);
    return null;
  }

  /*
    重新插入一次，让它排到 Map 的末尾。

    `Map` 保持插入顺序，而淘汰（下面）丢的是最前面那个 —— 所以「用过一次就挪到末尾」
    正好就是 LRU，不需要另写一个链表。这一步很容易被当成多余的写操作删掉，删掉之后
    淘汰就变成了「丢最早抓到的那个」，而热点地址会被冷地址挤出去。
  */
  cache.delete(key);
  cache.set(key, entry);

  return entry;
}

function cacheSet(key: string, card: LinkCard | null): void {
  cache.delete(key);
  cache.set(key, { at: Date.now(), card });

  while (cache.size > CACHE_MAX) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
}

/* -------------------------------------------------------------------------- */
/*   出站请求                                                                   */
/* -------------------------------------------------------------------------- */

/** 一次抓取的结果：正文（已解码）与**最终**地址（重定向之后的）。 */
type Document = {
  html: string;
  finalUrl: URL;
};

/**
 * 这个主机名解析出来的每一个地址都是公网地址。
 *
 * `all: true` 取全部记录而不是第一条：一个域名可以同时有 A 与 AAAA，只看第一条的话
 * 「第一条干净、第二条指向内网」这种配置会漏过去。**每一条都得干净**。
 *
 * IP 字面量也会走这里 —— `dns.lookup("127.0.0.1")` 原样返回它自己，所以不必在调用前
 * 单独分辨「这是不是字面量」。
 */
async function assertResolvesPublic(hostname: string): Promise<void> {
  const addresses = await lookup(hostname, { all: true });

  if (addresses.length === 0) {
    throw new Error(`link-card: ${hostname} 没有解析出任何地址`);
  }

  for (const entry of addresses) {
    if (!isPublicAddress(entry.address)) {
      throw new Error(`link-card: ${hostname} 解析到非公网地址 ${entry.address}`);
    }
  }
}

/**
 * 从响应头或正文开头猜字符集。
 *
 * ── 为什么非要猜 ────────────────────────────────────────────────────────
 * 中文站点里 GBK 系仍然不少，而 `Response.text()` **总是**按 UTF-8 解码。对一份 GBK
 * 的页面，那一步不会报错 —— 它会把标题解成一片乱码，而乱码的标题看起来像那个站自己的
 * 问题（「它的标题就是这样吧」），不像我们解错了。
 *
 * 声明的位置按优先级：HTTP 头（权威）→ 正文里最早的 `<meta charset>`。两处都没有就
 * 按 UTF-8。
 */
function detectCharset(contentType: string | null, bytes: Uint8Array): string {
  const fromHeader = /charset=["']?([\w-]+)/i.exec(contentType ?? "")?.[1];
  if (fromHeader) return fromHeader;

  /*
    只在开头这段 ASCII 里找。两个理由：`<meta charset>` 按规范必须在文档最前面（前
    1024 字节内），以及 —— 更重要 —— 这里拿到的是**字节**，而正文本身可能不是 ASCII，
    用文本正则去扫整段还要先决定按什么解码，那就成了先有鸡还是先有蛋。

    按 latin1 读是为了让每个字节原样变成一个字符：这一段里要匹配的 `charset=` 是纯
    ASCII，而 latin1 不会因为遇到非 ASCII 字节就抛错或替换掉它们。
  */
  const head = Buffer.from(bytes.subarray(0, 2048)).toString("latin1");
  const fromMeta =
    /<meta[^>]+charset=["']?([\w-]+)/i.exec(head)?.[1] ??
    /<meta[^>]+content=["'][^"']*charset=([\w-]+)/i.exec(head)?.[1];

  return fromMeta ?? "utf-8";
}

function decode(bytes: Uint8Array, charset: string): string {
  try {
    return new TextDecoder(charset).decode(bytes);
  } catch {
    // 认不出来的编码名（或者这个运行时没带那个编码表）就退回 UTF-8，而不是让整次抓取失败。
    return new TextDecoder("utf-8").decode(bytes);
  }
}

/**
 * 读响应体，最多 `MAX_BYTES`。
 *
 * 读满了就**停下并保留已经读到的部分**，不报错 —— meta 标签在 `<head>` 里，一份被截断
 * 到 1 MB 的页面照样能解析出标题。报错反而会让一个巨大的页面（图片全内联的那种）失去
 * 卡片，而它本来是可以有卡片的。
 */
async function readCapped(response: Response): Promise<Uint8Array> {
  const body = response.body;
  if (!body) return new Uint8Array(0);

  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;

      total += value.byteLength;
      chunks.push(value);

      if (total >= MAX_BYTES) {
        await reader.cancel();
        break;
      }
    }
  } finally {
    reader.releaseLock();
  }

  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }

  return merged;
}

/**
 * 抓一份文档，**每一跳都重新做一次地址判断**。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么手动跟重定向，而不是让 `fetch` 自己跟
 * ══════════════════════════════════════════════════════════════════════════
 * `redirect: "follow"` 只保证**最初那个地址**通过了检查。一个公网地址回一个 302 指向
 * `http://127.0.0.1:8080/admin` 是完全合法的 HTTP，而 `fetch` 会照做 —— 校验做在它之前
 * 的话，那一跳整个是盲区。
 *
 * 所以这里是 `redirect: "manual"`：自己看状态码、自己读 `Location`、自己把它解析成
 * 绝对地址（`new URL(location, current)` —— `Location` 允许是相对路径），然后**从头
 * 再走一遍全部判断**，包括 DNS 解析。
 *
 * 跳数用尽仍要跳的，当作失败：一个绕了四跳还没到的地方，多半在故意绕开那些「只看最初
 * 地址」的检查。
 */
async function fetchDocument(start: URL): Promise<Document> {
  let current = start;

  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    if (!isFetchableTarget(current)) {
      throw new Error(`link-card: 地址不允许抓取 ${current.href}`);
    }

    await assertResolvesPublic(current.hostname);

    const response = await fetch(current, {
      redirect: "manual",
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: {
        "user-agent": USER_AGENT,
        accept: "text/html,application/xhtml+xml",
        // 让对方的 CDN 直接给压缩过的 —— 我们反正要解码。
        "accept-encoding": "gzip, deflate, br",
        "accept-language": "zh-CN,zh;q=0.9,en;q=0.8",
      },
    });

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location");
      /*
        把响应体放掉。不读也不取消的话，这条连接会一直挂到超时 —— 三跳之后就是三条。
      */
      await response.body?.cancel();

      if (!location) {
        throw new Error(`link-card: ${current.href} 重定向但没有 Location`);
      }

      current = new URL(location, current);
      continue;
    }

    if (!response.ok) {
      await response.body?.cancel();
      throw new Error(`link-card: ${current.href} 返回 ${response.status}`);
    }

    const bytes = await readCapped(response);
    const charset = detectCharset(response.headers.get("content-type"), bytes);

    return { html: decode(bytes, charset), finalUrl: current };
  }

  throw new Error(`link-card: ${start.href} 重定向超过 ${MAX_REDIRECTS} 跳`);
}

/* -------------------------------------------------------------------------- */
/*   对外                                                                       */
/* -------------------------------------------------------------------------- */

/**
 * 抓一张卡片。失败一律返回 `null`，不抛。
 *
 * ── 为什么把失败吞掉 ────────────────────────────────────────────────────
 * 这一整条路的产物是**页面上的一块装饰**。对方的站点挂了、改了结构、把我们挡了、证书
 * 过期 —— 每一种都会让一次抓取失败，而它们没有一种意味着「这条瞬息有问题」。让它们
 * 变成异常，等于让一条外站故障把自己的页面变成 500。
 *
 * 失败的形态被定义成「卡片不存在」，渲染那一侧于是自然地退回**一行普通的链接** ——
 * 作者写的那个地址仍然在页面上、仍然可点。这是有意的：地址行已经被从正文里摘出去了，
 * 卡片渲染不出来而地址也不显示的话，作者写的东西就凭空消失了。
 *
 * 失败会进负面缓存（10 分钟），所以一个挂掉的地址不会在每次页面打开时被重打一遍。
 */
export async function fetchLinkCard(rawUrl: string): Promise<LinkCard | null> {
  let start: URL;
  try {
    start = new URL(rawUrl.trim());
  } catch {
    return null;
  }

  if (!isFetchableTarget(start)) return null;

  const key = start.href;
  const cached = cacheGet(key);
  if (cached) return cached.card;

  try {
    const document = await fetchDocument(start);
    const card = parseCard(document.html, document.finalUrl);

    cacheSet(key, card);
    return card;
  } catch (error) {
    /*
      失败本身不往外抛，但要留下痕迹 —— 否则「所有卡片都不显示」会完全没有线索，而那种
      症状最容易被归到前端渲染上去。`console.warn` 而不是 `error`：这不是异常，是预期
      内的一种结果（对方站点的问题）。
    */
    console.warn(
      `[link-card] 抓取失败 ${key}：`,
      error instanceof Error ? error.message : error,
    );

    cacheSet(key, null);
    return null;
  }
}
