import "server-only";

import { NextResponse } from "next/server";

import { requireEditor } from "@/lib/auth/guard";
import { getCurrentUser } from "@/lib/auth/session";

/**
 * 编辑器协议端点的公共响应与鉴权工具。
 *
 * 错误统一为 `{ ok: false, error: { code, message } }`，禁止缓存；鉴权仍走
 * `requireEditor("admin")`，失败时再区分 401（未登录）与 403（已登录但无编辑权限），
 * 与 `/api/search` 同一口径。
 */

export const API_NO_STORE: Record<string, string> = {
  "cache-control": "no-store",
};

export function apiError(
  status: number,
  code: string,
  message: string,
  extra?: Record<string, unknown>,
): NextResponse {
  return NextResponse.json(
    { ok: false, error: { code, message, ...(extra ?? {}) } },
    { status, headers: API_NO_STORE },
  );
}

export async function requireEditorApi(): Promise<
  { ok: true; adminId: string } | { ok: false; response: NextResponse }
> {
  const auth = await requireEditor("admin");

  if (auth.ok) return { ok: true, adminId: auth.data.id };

  const user = await getCurrentUser("admin");

  return {
    ok: false,
    response:
      user === null
        ? apiError(401, "unauthorized", "请先登录。")
        : apiError(403, "forbidden", "当前账号无编辑权限。"),
  };
}
