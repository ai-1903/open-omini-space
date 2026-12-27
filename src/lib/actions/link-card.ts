"use server";

import { requireEditor } from "@/lib/auth/guard";
import {
  searchLinkCardTargets,
  type LinkCardTarget,
} from "@/lib/services/link-card";

/**
 * 链接卡片的选择器：按标题/正文搜站内内容。
 *
 * 权限：读操作也要先 `requireEditor()`；未授权返回空列表，不泄露「查到了什么」。
 * 查询与三种来源的归一在 `@/lib/services/link-card`，动作层只做鉴权与入参校验
 * （接口层不写 SQL，见 docs/api/README.md）。
 *
 * 入参长度上限是防御性的：调用方是编辑器弹窗，但 Server Action 的参数来自网络，
 * 类型标注在运行时不存在。
 */
export async function searchLinkCardTargetsAction(
  query: string,
): Promise<LinkCardTarget[]> {
  const auth = await requireEditor();
  if (!auth.ok) return [];

  if (typeof query !== "string") return [];

  return searchLinkCardTargets(query.slice(0, 200));
}

export type { LinkCardSource, LinkCardTarget } from "@/lib/services/link-card";
