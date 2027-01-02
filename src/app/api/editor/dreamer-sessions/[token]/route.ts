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
  getDreamerSession,
  updateDreamerSession,
  type DreamerSessionFailureCode,
} from "@/lib/services/dreamer-editor-session";

/**
 * 读取与更新 `/dreamereditor/[token]` 临时编辑会话。
 *
 * - GET：取回会话（绑定的 pageId/blockId/content/revision/过期时间）。
 * - PUT：带 `expectedRevision` 更新 content；版本不一致返回 409 并在
 *   `error.current` 附当前版本，由客户端合并或重试。
 *
 * 两者均须管理员会话，并且只能操作本人创建的会话。
 */

export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = DREAMER_SESSION_MAX_CONTENT_LENGTH + 64 * 1024;

const updateSchema = z.object({
  content: z.string().max(DREAMER_SESSION_MAX_CONTENT_LENGTH),
  expectedRevision: z.number().int().min(1),
});

const STATUS_BY_CODE: Record<DreamerSessionFailureCode, number> = {
  validation: 400,
  forbidden: 403,
  "not-found": 404,
  conflict: 409,
  expired: 410,
  storage: 500,
};

export async function GET(
  _request: Request,
  context: { params: Promise<{ token: string }> },
) {
  const auth = await requireEditorApi();
  if (!auth.ok) return auth.response;

  const { token } = await context.params;

  const result = await getDreamerSession({
    token,
    adminId: auth.adminId,
  });

  if (!result.ok) {
    return apiError(STATUS_BY_CODE[result.code], result.code, result.message);
  }

  return NextResponse.json(
    { ok: true, data: { session: result.data } },
    { headers: API_NO_STORE },
  );
}

export async function PUT(
  request: Request,
  context: { params: Promise<{ token: string }> },
) {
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

  const parsed = updateSchema.safeParse(body.value);

  if (!parsed.success) {
    return apiError(
      400,
      "invalid-request",
      "content 必须是字符串，expectedRevision 必须是正整数。",
    );
  }

  const { token } = await context.params;

  const result = await updateDreamerSession({
    token,
    adminId: auth.adminId,
    content: parsed.data.content,
    expectedRevision: parsed.data.expectedRevision,
  });

  if (!result.ok) {
    return apiError(
      STATUS_BY_CODE[result.code],
      result.code,
      result.message,
      result.current === undefined ? undefined : { current: result.current },
    );
  }

  return NextResponse.json(
    { ok: true, data: { session: result.data } },
    { headers: API_NO_STORE },
  );
}
