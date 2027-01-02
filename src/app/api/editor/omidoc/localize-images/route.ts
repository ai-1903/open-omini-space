import { lookup } from "node:dns/promises";
import {
  request as httpRequest,
  type IncomingMessage,
  type RequestOptions,
} from "node:http";
import { request as httpsRequest } from "node:https";
import { isIP, type LookupFunction } from "node:net";

import { NextResponse } from "next/server";
import { z } from "zod";

import {
  API_NO_STORE,
  apiError,
  requireEditorApi,
} from "@/lib/editor/api-response";
import { readJsonBody } from "@/lib/editor/read-json-body";
import { isFetchableTarget, isPublicAddress } from "@/lib/link-card/target";
import type { OutboundDecision } from "@/lib/outbound-link";
import { decideOutboundFor } from "@/lib/outbound-policy";
import { saveAndRegister, type UploadOutcome } from "@/lib/services/media-upload";
import { resolveMediaPolicy, type MediaPolicy } from "@/lib/services/media-policy";
import { ALBUM_COLLECTION } from "@/lib/settings/content";
import { filenameFromUrl } from "@/lib/validation/media";

/**
 * `.omidoc` 外链图片转存接口。
 *
 * 接收最多 20 个外链图片地址，逐个经出站安全校验后流式抓取（大小上限来自相册的
 * 已发布上传策略，读取过程中生效），写入媒体库并返回「旧地址到新站内地址」映射。
 * 每个地址独立成败：部分失败时整体仍返回 200，失败明细单独列出。
 *
 * 安全链：
 *   1. 管理员会话（`requireEditor`）；
 *   2. 协议与主机名白名单（`isFetchableTarget`）——只收公网 http(s)；
 *   3. 出站策略（`decideOutboundFor`，已发布设置），每一跳重定向都重新判定；
 *   4. DNS 解析结果全部为公网地址（`isPublicAddress`），并把已校验的 IP 通过
 *      自定义 `lookup` 钉进实际连接（不交给 `fetch` 二次解析），封住 DNS 重绑定；
 *   5. 重定向手动跟随、最多 3 跳，每一跳重新解析并重新钉住；
 *   6. 响应体按块累加，超过上限立即中断；文件头识别真实类型后再交给上传策略。
 */

export const dynamic = "force-dynamic";

const MAX_URLS = 20;
const MAX_URL_LENGTH = 2048;
const MAX_BODY_BYTES = 64 * 1024;
const MAX_REDIRECTS = 3;
const FETCH_TIMEOUT_MS = 15_000;
const CONCURRENCY = 4;

const requestSchema = z.object({
  urls: z
    .array(z.string().trim().min(1).max(MAX_URL_LENGTH))
    .min(1)
    .max(MAX_URLS),
});

type LocalizeSuccess = {
  url: string;
  ok: true;
  mediaId: string;
  mediaUrl: string;
  mimeType: string;
  sizeBytes: number;
};

type LocalizeFailure = {
  url: string;
  ok: false;
  code: string;
  message: string;
};

type LocalizeResult = LocalizeSuccess | LocalizeFailure;

function invalidRequest(message: string): NextResponse {
  return apiError(400, "invalid-request", message);
}

function failure(
  url: string,
  code: string,
  message: string,
): LocalizeFailure {
  return { url, ok: false, code, message };
}

/** 文件头识别真实图片类型；认不出来返回 null，不信任远端 `Content-Type`。 */
function sniffImageMime(bytes: Uint8Array): string | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }

  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return "image/png";
  }

  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return "image/webp";
  }

  const avif = sniffAvifBrand(bytes);
  if (avif) return "image/avif";

  if (
    bytes.length >= 6 &&
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x38 &&
    (bytes[4] === 0x37 || bytes[4] === 0x39) &&
    bytes[5] === 0x61
  ) {
    return "image/gif";
  }

  return null;
}

function sniffAvifBrand(bytes: Uint8Array): boolean {
  if (bytes.length < 12) return false;
  if (bytes[4] !== 0x66 || bytes[5] !== 0x74 || bytes[6] !== 0x79 || bytes[7] !== 0x70) {
    return false;
  }

  /*
    只在文件头前 128 字节里找 avif/avis 品牌：主品牌常见是 avif，也有封装把
    avif 放在 compatible brands 里；同时避免把普通 mp4 误认成图片。
  */
  const limit = Math.min(bytes.length - 4, 128);
  for (let index = 8; index <= limit; index += 1) {
    if (
      bytes[index] === 0x61 &&
      bytes[index + 1] === 0x76 &&
      bytes[index + 2] === 0x69 &&
      (bytes[index + 3] === 0x66 || bytes[index + 3] === 0x73)
    ) {
      return true;
    }
  }

  return false;
}

type FetchImageResult =
  | { ok: true; bytes: Uint8Array; mimeType: string }
  | { ok: false; code: string; message: string };

function stripBrackets(host: string): string {
  return host.startsWith("[") && host.endsWith("]") ? host.slice(1, -1) : host;
}

type ResolvedAddress = { address: string; family: 4 | 6 };

/** 放掉响应体，避免不读的响应一直占着连接直到超时。 */
function discardResponse(response: IncomingMessage): void {
  response.destroy();
}

function addressFamily(address: string): 4 | 6 {
  return address.includes(":") ? 6 : 4;
}

async function resolvesToPublic(hostname: string): Promise<
  | { ok: true; addresses: ResolvedAddress[] }
  | { ok: false; code: string; message: string }
> {
  const host = stripBrackets(hostname);

  let addresses: Array<{ address: string }>;
  try {
    addresses = await lookup(host, { all: true });
  } catch {
    return { ok: false, code: "dns-failed", message: "无法解析图片地址的主机名。" };
  }

  if (addresses.length === 0) {
    return { ok: false, code: "unsafe-address", message: "图片地址未解析到任何有效地址。" };
  }

  const pinned: ResolvedAddress[] = [];
  for (const entry of addresses) {
    if (!isPublicAddress(entry.address)) {
      return {
        ok: false,
        code: "unsafe-address",
        message: "图片地址指向私有或保留网段，已拒绝抓取。",
      };
    }
    pinned.push({ address: entry.address, family: addressFamily(entry.address) });
  }

  return { ok: true, addresses: pinned };
}

/**
 * 将已校验的地址固定至连接层：`net.connect` 调用该 `lookup` 时直接取得解析结果，
 * 不再向系统解析器二次查询，因此校验后即便记录变更为内网地址亦无法生效。
 */
function createPinnedLookup(addresses: ResolvedAddress[]): LookupFunction {
  return (_hostname, options, callback) => {
    const entries = addresses.map((entry) => ({
      address: entry.address,
      family: entry.family,
    }));

    if (options.all) {
      callback(null, entries);
      return;
    }

    const first = entries[0];
    if (first === undefined) {
      callback(new Error("no pinned address"), "", 0);
      return;
    }

    callback(null, first.address, first.family);
  };
}

/** 发起一次只连接已校验 IP 的请求；保留原始 Host 头与 TLS SNI。 */
function requestPinned(
  target: URL,
  addresses: ResolvedAddress[],
  signal: AbortSignal,
): Promise<IncomingMessage> {
  const host = stripBrackets(target.hostname);
  const isHttps = target.protocol === "https:";
  const port =
    target.port !== "" ? Number(target.port) : isHttps ? 443 : 80;

  const options: RequestOptions & { servername?: string } = {
    method: "GET",
    hostname: host,
    port,
    path: `${target.pathname}${target.search}`,
    // 每次新建连接，避免复用连接池里由别处建立的套接字绕开本次钉住。
    agent: false,
    signal,
    lookup: createPinnedLookup(addresses),
    headers: {
      host: target.host,
      accept: "image/avif,image/webp,image/png,image/jpeg,image/gif,image/*;q=0.8",
      "user-agent": "iCerya-Space-Omidoc-Importer/1.0",
    },
  };

  // IP 字面量不能作为 SNI；域名则必须保留原域名，否则证书校验会失败。
  if (isHttps && isIP(host) === 0) {
    options.servername = host;
  }

  return new Promise<IncomingMessage>((resolve, reject) => {
    const request = (isHttps ? httpsRequest : httpRequest)(options, resolve);
    request.on("error", reject);
    request.end();
  });
}

function isTimeoutError(signal: AbortSignal, error: unknown): boolean {
  if (error instanceof Error && error.name === "TimeoutError") return true;
  return (
    signal.aborted &&
    signal.reason instanceof Error &&
    signal.reason.name === "TimeoutError"
  );
}

async function readCappedBody(
  response: IncomingMessage,
  maxBytes: number,
  signal: AbortSignal,
): Promise<
  | { ok: true; bytes: Uint8Array }
  | { ok: false; code: string; message: string }
> {
  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    for await (const chunk of response) {
      const value = chunk as Uint8Array;
      total += value.byteLength;

      if (total > maxBytes) {
        discardResponse(response);
        return {
          ok: false,
          code: "too-large",
          message: "图片超过了上传通道允许的大小上限。",
        };
      }

      chunks.push(value);
    }
  } catch (error) {
    if (isTimeoutError(signal, error)) {
      return { ok: false, code: "timeout", message: "抓取图片超时。" };
    }

    return { ok: false, code: "network", message: "读取图片数据失败。" };
  }

  // for-await 可能提前退出（超限后 destroy），仍在迭代时释放底层句柄。
  if (!response.destroyed) {
    response.destroy();
  }

  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }

  return { ok: true, bytes };
}

async function fetchImage(url: URL, policy: MediaPolicy): Promise<FetchImageResult> {
  let current = url;
  const signal = AbortSignal.timeout(FETCH_TIMEOUT_MS);

  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    if (!isFetchableTarget(current)) {
      return {
        ok: false,
        code: "unsafe-address",
        message: "只允许抓取公网 http(s) 图片地址。",
      };
    }

    let decision: OutboundDecision;
    try {
      decision = await decideOutboundFor(current.href, "content");
    } catch {
      return {
        ok: false,
        code: "outbound-unavailable",
        message: "无法读取出站安全策略。",
      };
    }

    if (decision.kind === "block") {
      return {
        ok: false,
        code: "blocked-outbound",
        message: "该地址被出站安全策略拦截。",
      };
    }

    if (
      decision.kind === "internal" ||
      decision.kind === "native" ||
      decision.kind === "system"
    ) {
      return {
        ok: false,
        code: "unsafe-address",
        message: "只允许抓取站外 http(s) 图片地址。",
      };
    }

    const resolved = await resolvesToPublic(current.hostname);
    if (!resolved.ok) {
      return { ok: false, code: resolved.code, message: resolved.message };
    }

    // 用本次解析并校验过的 IP 建连，避免 fetch 内部重新解析导致 DNS 重绑定。
    let response: IncomingMessage;
    try {
      response = await requestPinned(current, resolved.addresses, signal);
    } catch (error) {
      if (isTimeoutError(signal, error)) {
        return { ok: false, code: "timeout", message: "抓取图片超时。" };
      }

      return { ok: false, code: "network", message: "无法连接图片地址。" };
    }

    const status = response.statusCode ?? 0;

    if (status >= 300 && status < 400) {
      const locationHeader = response.headers.location;
      const location = Array.isArray(locationHeader)
        ? locationHeader[0]
        : locationHeader;
      discardResponse(response);

      if (location === undefined || location === "") {
        return {
          ok: false,
          code: "http-status",
          message: `远端返回重定向（HTTP ${status}），但未提供目标地址。`,
        };
      }

      try {
        current = new URL(location, current);
      } catch {
        return { ok: false, code: "http-status", message: "远端重定向地址无效。" };
      }

      continue;
    }

    if (status < 200 || status >= 300) {
      discardResponse(response);
      return {
        ok: false,
        code: "http-status",
        message: `远端返回 HTTP ${status}。`,
      };
    }

    const contentTypeHeader = response.headers["content-type"];
    const contentType = (
      (Array.isArray(contentTypeHeader) ? contentTypeHeader[0] : contentTypeHeader) ??
      ""
    )
      .split(";")[0]
      ?.trim()
      .toLowerCase() ?? "";

    if (
      contentType !== "" &&
      contentType !== "application/octet-stream" &&
      contentType !== "binary/octet-stream" &&
      !contentType.startsWith("image/")
    ) {
      discardResponse(response);
      return {
        ok: false,
        code: "unsupported-type",
        message: "远端返回的内容不是图片。",
      };
    }

    if (contentType === "image/svg+xml") {
      discardResponse(response);
      return {
        ok: false,
        code: "unsupported-type",
        message: "不转存远端的 SVG 图片。",
      };
    }

    const contentLengthHeader = response.headers["content-length"];
    const contentLength = Array.isArray(contentLengthHeader)
      ? contentLengthHeader[0]
      : contentLengthHeader;
    const declared = Number(contentLength ?? "");

    if (Number.isFinite(declared) && declared > policy.maxBytes) {
      discardResponse(response);
      return {
        ok: false,
        code: "too-large",
        message: `图片超过了 ${policy.maxLabel} 的大小上限。`,
      };
    }

    const body = await readCappedBody(response, policy.maxBytes, signal);
    if (!body.ok) return { ok: false, code: body.code, message: body.message };

    const mimeType = sniffImageMime(body.bytes);

    if (mimeType === null) {
      return {
        ok: false,
        code: "unsupported-type",
        message: "无法识别图片格式。",
      };
    }

    if (!policy.types.has(mimeType)) {
      return {
        ok: false,
        code: "unsupported-type",
        message: `图片类型不在允许范围内（支持 ${policy.formatsLabel}）。`,
      };
    }

    return { ok: true, bytes: body.bytes, mimeType };
  }

  return {
    ok: false,
    code: "too-many-redirects",
    message: `远端重定向超过 ${MAX_REDIRECTS} 跳。`,
  };
}

function localizedFilename(url: string, extension: string): string {
  const fromUrl = filenameFromUrl(url);
  const withoutExtension = fromUrl.replace(/\.[A-Za-z0-9]{1,10}$/, "").trim();
  const base = withoutExtension === "" ? "image" : withoutExtension;
  return `${base.slice(0, 100)}.${extension}`;
}

async function localizeOne(
  rawUrl: string,
  policy: MediaPolicy,
  uploadedBy: string,
): Promise<LocalizeResult> {
  const url = rawUrl.trim();

  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return failure(url, "invalid-url", "不是合法的 URL。");
  }

  if (!/^https?:\/\//i.test(url)) {
    return failure(url, "invalid-url", "只支持 http(s) 图片地址。");
  }

  if (parsed.username !== "" || parsed.password !== "") {
    return failure(url, "invalid-url", "图片地址不能包含认证信息。");
  }

  let fetched: FetchImageResult;
  try {
    fetched = await fetchImage(parsed, policy);
  } catch {
    return failure(url, "fetch-failed", "抓取图片失败。");
  }

  if (!fetched.ok) {
    return failure(url, fetched.code, fetched.message);
  }

  const extension = policy.types.get(fetched.mimeType);
  if (extension === undefined) {
    return failure(
      url,
      "unsupported-type",
      `图片类型不在允许范围内（支持 ${policy.formatsLabel}）。`,
    );
  }

  const buffer = new ArrayBuffer(fetched.bytes.byteLength);
  new Uint8Array(buffer).set(fetched.bytes);

  const file = new File(
    [buffer],
    localizedFilename(url, extension),
    { type: fetched.mimeType },
  );

  let uploaded: UploadOutcome;
  try {
    uploaded = await saveAndRegister({
      kind: "image",
      collectionSlug: ALBUM_COLLECTION,
      file,
      uploadedBy,
      mimeTypeOverride: fetched.mimeType,
      privileged: true,
    });
  } catch {
    return failure(url, "upload-failed", "保存到媒体库失败。");
  }

  if (!uploaded.ok) {
    return failure(url, "upload-failed", uploaded.message);
  }

  return {
    url,
    ok: true,
    mediaId: uploaded.media.id,
    mediaUrl: uploaded.media.url,
    mimeType: uploaded.media.mimeType,
    sizeBytes: uploaded.media.sizeBytes,
  };
}

export async function POST(request: Request) {
  const auth = await requireEditorApi();
  if (!auth.ok) return auth.response;

  const body = await readJsonBody(request, { maxBytes: MAX_BODY_BYTES });

  if (!body.ok) {
    return apiError(
      body.code === "payload-too-large" ? 413 : 400,
      body.code,
      body.message,
    );
  }

  const parsedBody = requestSchema.safeParse(body.value);

  if (!parsedBody.success) {
    const issue = parsedBody.error.issues[0];
    const path = issue?.path.join(".") ?? "";
    return invalidRequest(
      path === "urls"
        ? `urls 必须是 1–${MAX_URLS} 个非空地址，单个地址不超过 ${MAX_URL_LENGTH} 个字符。`
        : "请求体格式无效。",
    );
  }

  const uniqueUrls: string[] = [];
  const seen = new Set<string>();
  for (const item of parsedBody.data.urls) {
    const url = item.trim();
    if (seen.has(url)) continue;
    seen.add(url);
    uniqueUrls.push(url);
  }

  let policy: MediaPolicy;
  try {
    policy = await resolveMediaPolicy("album", "image", { privileged: true });
  } catch {
    return apiError(503, "service-unavailable", "无法读取上传策略。");
  }

  const results = new Array<LocalizeResult>(uniqueUrls.length);
  let cursor = 0;

  const worker = async (): Promise<void> => {
    for (;;) {
      const index = cursor;
      cursor += 1;

      if (index >= uniqueUrls.length) return;

      const url = uniqueUrls[index];
      if (url === undefined) return;

      results[index] = await localizeOne(url, policy, auth.adminId);
    }
  };

  await Promise.all(
    Array.from({ length: Math.min(CONCURRENCY, uniqueUrls.length) }, () => worker()),
  );

  const succeeded = results.filter((item) => item.ok).length;
  const failed = results.length - succeeded;

  return NextResponse.json(
    {
      ok: true,
      data: {
        results,
        succeeded,
        failed,
      },
    },
    { headers: API_NO_STORE },
  );
}
