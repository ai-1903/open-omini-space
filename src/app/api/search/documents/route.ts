import type { NextResponse } from "next/server";

import { resolvePluginSource } from "@/lib/search/plugin-auth";
import {
  EXTERNAL_ID_PATTERN,
  upsertPluginDocument,
  type PluginDocumentInput,
} from "@/lib/search/plugin-documents";

import { failure, okJson } from "../http";

/**
 * 插件上报检索文档。
 *
 * 幂等键是 source 与 external_id，重复上报覆盖同一行。source 由 Bearer 令牌推出
 * （见 lib/search/plugin-auth.ts），请求体不参与来源判定。令牌缺失或站点未配置插件
 * 令牌时一律拒绝，不退回匿名写入。
 *
 * url 必须是站内路径：搜索结果是可点击的条目，外站地址会把读者带离站点。locked 为
 * 真时正文在落库前清空。
 */

const MAX_KIND_LENGTH = 64;
const MAX_TITLE_LENGTH = 500;
const MAX_COVER_LENGTH = 2048;
const MAX_BODY_LENGTH = 200_000;
const MAX_URL_LENGTH = 2048;

/** 请求体上限。超过时读正文之前就拒绝，避免为一个超大载荷分配内存。 */
const MAX_REQUEST_BYTES = 1_000_000;

const SITE_BASE = "https://site.invalid";

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/**
 * 站内路径：单斜杠开头、不带协议、不含空白与控制字符。查询串与 hash 允许，搜索
 * 结果可以带锚点（设置页分块词条即是）。
 */
function isSitePath(value: string): boolean {
  if (value.length === 0 || value.length > MAX_URL_LENGTH) return false;
  if (!value.startsWith("/") || value.startsWith("//")) return false;
  if (/[\s\\\u0000-\u001f]/.test(value)) return false;

  try {
    return new URL(value, SITE_BASE).origin === SITE_BASE;
  } catch {
    return false;
  }
}

/**
 * 可选文本：缺席与空串归一为 null，类型或长度不合法时返回 undefined。
 */
function optionalText(
  value: unknown,
  max: number,
): string | null | undefined {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string" || value.length > max) return undefined;

  const trimmed = value.trim();

  return trimmed === "" ? null : trimmed;
}

type Parsed =
  | { ok: true; value: PluginDocumentInput }
  | { ok: false; message: string };

function parseDocument(payload: Record<string, unknown>): Parsed {
  const externalId = payload.external_id;

  if (typeof externalId !== "string" || !EXTERNAL_ID_PATTERN.test(externalId)) {
    return { ok: false, message: "external_id 缺失或格式无效。" };
  }

  const url = payload.url;

  if (typeof url !== "string" || !isSitePath(url)) {
    return { ok: false, message: "url 必须是站内路径。" };
  }

  const kind = optionalText(payload.kind, MAX_KIND_LENGTH);
  if (kind === undefined) {
    return { ok: false, message: "kind 必须是长度不超过 64 的字符串。" };
  }

  const title = optionalText(payload.title, MAX_TITLE_LENGTH);
  if (title === undefined) {
    return { ok: false, message: "title 必须是长度不超过 500 的字符串。" };
  }

  const cover = optionalText(payload.cover, MAX_COVER_LENGTH);
  if (cover === undefined) {
    return { ok: false, message: "cover 必须是长度不超过 2048 的字符串。" };
  }

  const rawBody = payload.body;

  if (
    rawBody !== undefined &&
    rawBody !== null &&
    typeof rawBody !== "string"
  ) {
    return { ok: false, message: "body 必须是字符串。" };
  }

  const body = typeof rawBody === "string" ? rawBody : "";

  if (body.length > MAX_BODY_LENGTH) {
    return { ok: false, message: "body 超过长度上限。" };
  }

  const rawLocked = payload.locked;

  if (
    rawLocked !== undefined &&
    rawLocked !== null &&
    typeof rawLocked !== "boolean"
  ) {
    return { ok: false, message: "locked 必须是布尔值。" };
  }

  const rawScope = payload.scope;

  if (
    rawScope !== undefined &&
    rawScope !== null &&
    rawScope !== "public" &&
    rawScope !== "editor"
  ) {
    return { ok: false, message: "scope 只接受 public 或 editor。" };
  }

  const rawPublishedAt = payload.published_at;
  let publishedAt: Date | null = null;

  if (rawPublishedAt !== undefined && rawPublishedAt !== null) {
    if (typeof rawPublishedAt !== "string") {
      return { ok: false, message: "published_at 必须是 ISO 8601 字符串。" };
    }

    const parsed = new Date(rawPublishedAt);

    if (Number.isNaN(parsed.getTime())) {
      return { ok: false, message: "published_at 不是有效的时间。" };
    }

    publishedAt = parsed;
  }

  return {
    ok: true,
    value: {
      externalId,
      kind,
      title,
      body,
      url,
      cover,
      locked: rawLocked === true,
      scope: rawScope === "public" ? "public" : "editor",
      publishedAt,
    },
  };
}

export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<NextResponse> {
  const source = resolvePluginSource(request);

  if (source === null) {
    return failure(401, "unauthorized", "缺少有效的插件令牌。");
  }

  const declared = request.headers.get("content-length");

  if (declared !== null && Number(declared) > MAX_REQUEST_BYTES) {
    return failure(413, "payload-too-large", "请求体过大。");
  }

  let payload: unknown;

  try {
    payload = await request.json();
  } catch {
    return failure(400, "invalid-request", "请求体不是有效的 JSON。");
  }

  if (!isPlainObject(payload)) {
    return failure(400, "invalid-request", "请求体必须是 JSON 对象。");
  }

  const parsed = parseDocument(payload);

  if (!parsed.ok) {
    return failure(400, "invalid-request", parsed.message);
  }

  await upsertPluginDocument(source, parsed.value);

  return okJson({ source, externalId: parsed.value.externalId });
}
