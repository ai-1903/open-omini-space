import { NextResponse } from "next/server";

/**
 * 搜索协议端点的响应外壳。
 *
 * 三处共用同一份形状，避免一个端点改了错误字段而另外两个不动。cache-control 恒为
 * no-store：搜索结果与插件写入都不该被任何一层缓存。
 */

export function failure(
  status: number,
  code: string,
  message: string,
): NextResponse {
  return NextResponse.json(
    { ok: false, error: { code, message } },
    { status, headers: { "cache-control": "no-store" } },
  );
}

export function okJson(data: unknown): NextResponse {
  return NextResponse.json(
    { ok: true, data },
    { headers: { "cache-control": "no-store" } },
  );
}
