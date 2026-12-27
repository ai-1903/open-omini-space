import { requireEditor, requireUser } from "@/lib/auth/guard";
import {
  isReservedPaidResource,
  readPaidDownloadTicket,
  resolvePaidDownload,
} from "@/lib/modules/commerce-core-seam";
import { logSystem } from "@/lib/logs/write";
import { resolvePublicMediaUrlForStorageKey } from "@/lib/services/media";
import { openObject, statObject, type StoredObject } from "@/lib/services/storage";
import { storageFailureResponse } from "@/lib/storage-failure";

/**
 * 把运行时上传的文件端出去。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  这个文件**必须存在**，原因不是「多一层转发」
 * ══════════════════════════════════════════════════════════════════════════
 * 文件原先放在 `public/uploads/`，靠 Next 的静态资源服务端出去。**那在正式构建下是
 * 坏的**：`next build` 出来的服务器在启动那一刻把 `public/` 扫成一张快照表，之后只认
 * 表里的路径 —— 启动之后上传的文件一律 404，而**开发环境完全正常**（dev server 每次
 * 请求现查文件系统）。站主撞上的正是这个：四种上传入口全部「成功」、文件确实躺在磁盘
 * 上、就是取不回来。
 *
 * 所以运行时数据不能走 `public/`，只能自己端。落盘位置与完整的来龙去脉在
 * `lib/services/storage.ts` 顶部 —— 尤其那句「`public/` 只放构建时已知的静态资源」。
 *
 * ── 它不进 `site-routes.ts` ─────────────────────────────────────────────
 * 与 `app/api/link-card/route.ts` 同一条理由：那张表管的是**页面**（`check-routes.ts`
 * 扫的是 `page.tsx`），`sitemap.ts` 管的是「哪些页面该被搜索引擎收录」。这个地址是一条
 * 二进制接口，两者都不是。
 *
 * ── 安全响应头来自 `next.config.ts` ─────────────────────────────────────
 * `/uploads/:path*` 上挂着 `Content-Security-Policy: sandbox` 与
 * `X-Content-Type-Options: nosniff`（防的是「直连一个上传上来的 SVG」那条存储型 XSS）。
 * 那两条是**按路径**下发的，与由谁端出这个响应无关 —— 这个 handler 因此不必自己再写一遍。
 * 它连带决定了下面那件事：**`content-type` 必须报准**，报错的文件在 `nosniff` 下会被
 * 浏览器直接拒绝渲染，而不会退回去猜。
 */

/**
 * 缓存。
 *
 * 文件名是 16 字节随机 hex（`storage.ts` 的 `putObject` 生成），内容永不变 —— 同一地址
 * 对应的字节从写下的那一刻起就是那样，删除也只是让地址失效、不会被复用。所以给
 * `immutable` 是安全的，不是乐观：**没有「同一个地址内容变了」这种情形**，也就没有
 * 「浏览器拿着过期副本」的风险。
 *
 * 这是站主 2026-09-11 定的口径「缓存不是禁区，但用哪一套要说清」下的一次选择。
 */
const CACHE_CONTROL = "public, max-age=31536000, immutable";

export async function GET(
  request: Request,
  /** Next 16 里 `params` 是 Promise。 */
  { params }: { params: Promise<{ key: string[] }> },
): Promise<Response> {
  const { key } = await params;
  const objectKey = key.join("/");
  const paidResource = isReservedPaidResource(objectKey);
  let downloadFilename: string | null = null;
  if (paidResource) {
    const claims = await readPaidDownloadTicket(objectKey, new URL(request.url).searchParams.get("ticket"));
    if (!claims) return notFound();
    const auth = claims.scope === "management" ? await requireEditor() : await requireUser();
    if (!auth.ok || auth.data.id !== claims.userId) return notFound();
    const resource = await resolvePaidDownload(claims);
    if (!resource) return notFound();
    downloadFilename = resource.filename.replace(/[^A-Za-z0-9._ -]/g, "_") || "download";
  }

  /*
    公有读存储目标上的对象直接重定向到稳定地址（CDN 优先，未配置 CDN 时用对象
    服务地址），省掉一次经本站的转发。判据来自媒体行记录的 backendId，不按地址
    形状猜测目标；本机、私有目标与查不到媒体行的键继续按下面的方式端出字节。

    解析失败时退回直接端出：重定向只是传输路径的优化，取不到映射不代表对象
    取不到，不该让一次数据库抖动变成全站图片 503。
  */
  let publicUrl: string | null = null;

  try {
    if (!paidResource) publicUrl = await resolvePublicMediaUrlForStorageKey(objectKey);
  } catch (error) {
    await logSystem({
      level: "error",
      event: "storage.redirect-resolve-failed",
      message: "解析公有读媒体地址失败，改为直接端出对象。",
      detail: {
        key: objectKey,
        reason: error instanceof Error ? error.message : String(error),
      },
    });
  }

  /*
    SVG 不重定向到 CDN。

    对象存储上的老对象可能仍是 application/octet-stream（此前上传没写 Content-Type），
    而浏览器拿 octet-stream 的 SVG 不会当图片渲染 —— 后台预览与前台 <img> 都会裂。
    改由本站读取端点端出：类型由键的扩展名重新推出（image/svg+xml），旧对象不必重传。
    代价是该类型少一次 CDN 直连，换来的是任何一次历史上传都能正确显示。
  */
  const isSvg = objectKey.toLowerCase().endsWith(".svg");

  if (publicUrl !== null && !isSvg) return publicObjectRedirect(publicUrl);

  /*
    先问元信息。它一次挡掉三件事：不是本模块生成的键、文件不在了、目标是个目录 ——
    都在还来得及返回一个干净 404 的时候结束（理由见 `openObject` 的注释）。
  */
  let object: StoredObject | null;

  try {
    object = await statObject(objectKey);
  } catch (error) {
    return storageFailureResponse(error);
  }

  if (object === null) return notFound();

  const range = parseRange(request.headers.get("range"), object.size);
  if (range === "invalid") {
    /*
      416 要带上 `Content-Range`，它告诉客户端「这个资源一共多长」—— 少了它，浏览器
      按规范只能放弃，而带上之后它会退回请求整个文件。
    */
    return new Response(null, {
      status: 416,
      headers: {
        "content-range": `bytes */${object.size}`,
        "accept-ranges": "bytes",
        "cache-control": "no-store",
      },
    });
  }

  let body: ReadableStream<Uint8Array> | null;

  try {
    body = await openObject(objectKey, range ?? undefined);
  } catch (error) {
    return storageFailureResponse(error);
  }

  if (body === null) return notFound();

  const common = {
    "content-type": paidResource ? "application/octet-stream" : object.contentType,
    ...(paidResource ? { "content-disposition": `attachment; filename="${downloadFilename}"`, "referrer-policy": "no-referrer" } : {}),
    // 声明支持分段，播放器才会用 Range 来拖进度。
    "accept-ranges": "bytes",
    "cache-control": paidResource ? "private, no-store" : CACHE_CONTROL,
  };

  if (range === null) {
    return new Response(body, {
      headers: { ...common, "content-length": String(object.size) },
    });
  }

  return new Response(body, {
    status: 206,
    headers: {
      ...common,
      "content-length": String(range.end - range.start + 1),
      "content-range": `bytes ${range.start}-${range.end}/${object.size}`,
    },
  });
}

/**
 * 公有读对象的稳定地址重定向。
 *
 * 用 302 而不是 301/308：CDN 基址与对象服务地址由站主修改，永久重定向会被浏览器
 * 长期记住，改完之后仍把访客送到旧地址。缓存上限取五分钟，配置变更的生效延迟因此
 * 有界。
 *
 * 地址由 `publicObjectUrlFor` 依据库里的存储配置拼出，并已校验为 http(s) 绝对地址；
 * 不接受请求参数里给出的地址，因此不存在开放重定向。
 */
function publicObjectRedirect(location: string): Response {
  return new Response(null, {
    status: 302,
    headers: {
      location,
      "cache-control": "public, max-age=300",
    },
  });
}

function notFound(): Response {
  return new Response(null, {
    status: 404,
    // 失败不缓存：一次读盘抖动的 404 不该被浏览器记一整天。
    headers: { "cache-control": "no-store" },
  });
}

/**
 * 解析 `Range` 头，返回**闭区间**的字节范围。
 *
 * 三种返回值：`null`（没有这个头 —— 照常返回整个文件）、`"invalid"`（有，但满足不了）、
 * 以及范围本身。
 *
 * ── 只支持 `bytes=` 的单区间 ─────────────────────────────────────────────
 * 规范允许 `bytes=0-99,200-299` 这样的多区间请求，响应要用 `multipart/byteranges`
 * 拼起来。浏览器播放音视频时**只会**发单区间，所以这里不为一个不会发生的请求写那段
 * 拼装逻辑 —— 见到逗号就当满足不了（416），而客户端的退路是重新请求整个文件，
 * 那正是它本来就在做的事。
 */
function parseRange(
  header: string | null,
  size: number,
): { start: number; end: number } | "invalid" | null {
  if (header === null) return null;

  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (match === null) return "invalid";

  const [, rawStart, rawEnd] = match;
  if (rawStart === "" && rawEnd === "") return "invalid";

  if (rawStart === "") {
    // 后缀式 `bytes=-500`：最后 500 个字节。
    const suffix = Number(rawEnd);
    if (suffix === 0) return "invalid";
    return { start: Math.max(0, size - suffix), end: size - 1 };
  }

  const start = Number(rawStart);
  if (start >= size) return "invalid";

  // `bytes=100-` 是「从 100 到最后」，末尾越界则截到最后一个字节（规范如此）。
  const end = rawEnd === "" ? size - 1 : Math.min(Number(rawEnd), size - 1);
  if (end < start) return "invalid";

  return { start, end };
}

/*
  强制动态。

  它读请求头（`Range`）与文件系统，本来就不该被静态化 —— 写出来是为了**明确**。
  Route handler 能不能被静态化在几个 Next 版本之间来回变过，而这里一旦被静态化，
  症状是「所有人都拿到第一次构建时的那个文件」。
*/
export const dynamic = "force-dynamic";
