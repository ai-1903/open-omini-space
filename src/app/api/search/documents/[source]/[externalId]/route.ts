import type { NextResponse } from "next/server";

import { resolvePluginSource } from "@/lib/search/plugin-auth";
import {
  EXTERNAL_ID_PATTERN,
  deletePluginDocument,
} from "@/lib/search/plugin-documents";

import { failure, okJson } from "../../../http";

/**
 * 插件删除检索文档。
 *
 * 路径里的 source 必须与 Bearer 令牌推出的 source 一致，否则拒绝：令牌只能操作同
 * source 的记录。令牌缺失或站点未配置插件令牌时一律拒绝。重复删除返回 deleted:false，
 * 不当作错误。
 */

export const dynamic = "force-dynamic";

export async function DELETE(
  request: Request,
  context: { params: Promise<{ source: string; externalId: string }> },
): Promise<NextResponse> {
  const caller = resolvePluginSource(request);

  if (caller === null) {
    return failure(401, "unauthorized", "缺少有效的插件令牌。");
  }

  const { source, externalId } = await context.params;

  if (source !== caller) {
    return failure(403, "forbidden", "令牌与路径中的 source 不一致。");
  }

  if (!EXTERNAL_ID_PATTERN.test(externalId)) {
    return failure(400, "invalid-request", "external_id 格式无效。");
  }

  const deleted = await deletePluginDocument(caller, externalId);

  return okJson({ source: caller, externalId, deleted });
}
