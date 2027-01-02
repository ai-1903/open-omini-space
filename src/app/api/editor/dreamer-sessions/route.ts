import { NextResponse } from "next/server";
import { z } from "zod";

import {
  API_NO_STORE,
  apiError,
  requireEditorApi,
} from "@/lib/editor/api-response";
import { readJsonBody } from "@/lib/editor/read-json-body";
import {
  DREAMER_SESSION_MAX_CONTENT_LENGTH,
  createDreamerSession,
} from "@/lib/services/dreamer-editor-session";

/**
 * 创建 `/dreamereditor/[token]` 临时编辑会话。
 *
 * 仅管理员（`requireEditor`）可创建；会话绑定当前管理员、页面与块标识，8 小时过期。
 * 成功返回一次性明文令牌，调用方据此拼出临时编辑地址。
 */

export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = DREAMER_SESSION_MAX_CONTENT_LENGTH + 64 * 1024;

const createSchema = z.object({
  pageId: z.string().trim().min(1).max(128),
  blockId: z.string().trim().min(1).max(128),
  content: z.string().max(DREAMER_SESSION_MAX_CONTENT_LENGTH),
});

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

  const parsed = createSchema.safeParse(body.value);

  if (!parsed.success) {
    return apiError(
      400,
      "invalid-request",
      "pageId、blockId 与 content 不能为空，且不能超过大小上限。",
    );
  }

  const result = await createDreamerSession({
    adminId: auth.adminId,
    pageId: parsed.data.pageId,
    blockId: parsed.data.blockId,
    content: parsed.data.content,
  });

  if (!result.ok) {
    return apiError(
      result.code === "validation" ? 400 : 500,
      result.code,
      result.message,
    );
  }

  return NextResponse.json(
    { ok: true, data: result.data },
    { status: 201, headers: API_NO_STORE },
  );
}
