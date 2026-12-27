import { NextResponse } from "next/server";

import { requireEditor } from "@/lib/auth/guard";
import { readAppOriginId } from "@/lib/cloud/app-id";
import type { LocationMapQuery } from "@/lib/location/map";
import { queryMap } from "@/lib/services/cloud/map";

/**
 * 地图查询代理。
 *
 * 位置网关（`lib/location/gateway.ts`）是唯一调用方。请求头必须携带来源 App ID：
 * 缺失或认不出时拒绝，不退回默认 App —— 否则伪造来源会被当成合法调用。
 *
 * 密钥与上游地址只在服务端出现；响应只含规范化后的地点列表。
 */
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const auth = await requireEditor();

  if (!auth.ok) {
    return NextResponse.json(
      { ok: false, code: "forbidden", message: "无权访问。" },
      { status: 401 },
    );
  }

  const appId = readAppOriginId(request.headers);

  if (appId === null) {
    return NextResponse.json(
      { ok: false, code: "invalid-request", message: "缺少来源 App 标识。" },
      { status: 400 },
    );
  }

  let body: unknown;

  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { ok: false, code: "invalid-request", message: "请求体不是合法 JSON。" },
      { status: 400 },
    );
  }

  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return NextResponse.json(
      { ok: false, code: "invalid-request", message: "请求体格式无效。" },
      { status: 400 },
    );
  }

  const result = await queryMap(body as LocationMapQuery);

  if (!result.ok) {
    const status =
      result.code === "invalid-request"
        ? 400
        : result.code === "not-enabled" ||
            result.code === "not-configured" ||
            result.code === "missing-security-key"
          ? 409
          : result.code === "timeout"
            ? 504
            : 502;

    return NextResponse.json(
      { ok: false, code: result.code, message: result.message },
      { status },
    );
  }

  return NextResponse.json(
    { ok: true, data: result.data },
    { headers: { "cache-control": "no-store" } },
  );
}
