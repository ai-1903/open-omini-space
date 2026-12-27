import { NextResponse } from "next/server";

import { requireEditor } from "@/lib/auth/guard";
import { getCurrentUser } from "@/lib/auth/session";
import { search } from "@/lib/search/query";
import { consumeSearchRate } from "@/lib/search/rate-limit";

/**
 * 后台检索。
 *
 * 浏览器的搜索页走服务端渲染；本端点服务站内其它客户端与将来的插件对同一份索引的
 * 读取。搜索结果含编辑专属词条，因此鉴权固定按后台管理员。canEdit 在服务端恒为
 * true，不接受查询串覆盖：调用方无权决定「要不要后台词条」。
 *
 * 响应形状与 lib/search/contract.ts 的 SearchResult 一致，hits 直接是 SearchHit，
 * 不另包 DTO。
 *
 * 限流在 search() 之前，与搜索页顺序一致：超限的请求不该真的重建索引并检索。
 */

/** 单页条数。默认值与上限同 query.ts 的 clampLimit，越界由本端点直接拒绝。 */
const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 50;

const SORTS = new Set(["relevance", "recent"]);
const MATCH_SCOPES = new Set(["all", "title", "body"]);

export const dynamic = "force-dynamic";

function failure(
  status: number,
  code: string,
  message: string,
  headers?: Record<string, string>,
): NextResponse {
  return NextResponse.json(
    { ok: false, error: { code, message } },
    {
      status,
      headers: { "cache-control": "no-store", ...headers },
    },
  );
}

/**
 * 鉴权失败分成两种。
 *
 * requireEditor 对「未登录」与「无编辑权限」给同一个 FORBIDDEN，而协议端点要按 HTTP
 * 语义分开：未登录 401，已登录但角色不够 403。只在失败路径上再读一次会话，成功路径
 * 不付第二次查询。
 */
async function authFailure(): Promise<NextResponse> {
  const user = await getCurrentUser("admin");

  return user === null
    ? failure(401, "unauthorized", "请先登录。")
    : failure(403, "forbidden", "当前账号无编辑权限。");
}

export async function GET(request: Request): Promise<NextResponse> {
  const auth = await requireEditor("admin");

  if (!auth.ok) return authFailure();

  const params = new URL(request.url).searchParams;

  const q = (params.get("q") ?? "").trim();

  if (q === "") {
    return failure(400, "invalid-request", "缺少查询词 q。");
  }

  const sort = params.get("sort") ?? "relevance";

  if (!SORTS.has(sort)) {
    return failure(400, "invalid-request", "sort 只接受 relevance 或 recent。");
  }

  /*
    查询串里的 scope 对应 SearchQuery.matchScope：title 只搜标题，其余取值都按
    标题与正文。枚举在入口收窄，避免把任意值透传成第三种语义。
  */
  const scope = params.get("scope") ?? "all";

  if (!MATCH_SCOPES.has(scope)) {
    return failure(400, "invalid-request", "scope 只接受 all、title 或 body。");
  }

  const rawLimit = params.get("limit");
  let limit = DEFAULT_LIMIT;

  if (rawLimit !== null) {
    if (!/^\d+$/.test(rawLimit)) {
      return failure(400, "invalid-request", "limit 必须是正整数。");
    }

    limit = Number(rawLimit);

    if (limit < 1 || limit > MAX_LIMIT) {
      return failure(
        400,
        "invalid-request",
        `limit 取值范围是 1 到 ${MAX_LIMIT}。`,
      );
    }
  }

  const cursor = params.get("cursor");

  if (cursor !== null && cursor !== "" && !/^\d+$/.test(cursor)) {
    return failure(400, "invalid-request", "cursor 不是有效值。");
  }

  /*
    kind 可重复。取值来自查询串，不可信，认不出的由查询层忽略（见 query.ts 的
    normalizeKinds），此处不重复维护类型清单。
  */
  const kinds = params
    .getAll("kind")
    .map((kind) => kind.trim())
    .filter((kind) => kind !== "");

  const rate = await consumeSearchRate();

  if (!rate.allowed) {
    return failure(429, "rate-limited", "搜索过于频繁，请稍后再试。", {
      "retry-after": String(rate.retryAfterSeconds),
    });
  }

  const result = await search({
    q,
    kinds: kinds.length > 0 ? kinds : undefined,
    sort,
    matchScope: scope,
    canEdit: true,
    limit,
    cursor: cursor === "" ? null : cursor,
  });

  return NextResponse.json(
    { ok: true, data: { hits: result.hits, nextCursor: result.nextCursor } },
    { headers: { "cache-control": "no-store" } },
  );
}
