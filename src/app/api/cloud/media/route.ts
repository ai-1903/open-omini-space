import { NextResponse } from "next/server";

import { requireEditor } from "@/lib/auth/guard";
import { searchMedia } from "@/lib/services/cloud/media";

/**
 * 影视检索。
 *
 * 后台功能管理页的检索框调用；密钥只在服务端读取。查询参数在边界校验：空串与超长
 * 直接返回 400，不进入外部请求。
 */
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const auth = await requireEditor();

  if (!auth.ok) {
    return NextResponse.json(
      { ok: false, code: "forbidden", message: "无权访问。" },
      { status: 401 },
    );
  }

  const url = new URL(request.url);
  const query = (url.searchParams.get("query") ?? "").trim();

  if (query === "" || query.length > 120) {
    return NextResponse.json(
      { ok: false, code: "invalid-request", message: "检索词无效。" },
      { status: 400 },
    );
  }

  const pageRaw = Number(url.searchParams.get("page") ?? "1");
  const page = Number.isInteger(pageRaw) && pageRaw >= 1 && pageRaw <= 20 ? pageRaw : 1;

  const result = await searchMedia({ query, page });

  if (!result.ok) {
    const status =
      result.code === "not-enabled" || result.code === "not-configured"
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
