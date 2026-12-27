"use server";

import { revalidatePath } from "next/cache";

import { requireEditor } from "@/lib/auth/guard";
import type { Tag } from "@/lib/db/schema";
import { fail, ok, type ActionResult } from "@/lib/errors";
import { logOperation } from "@/lib/logs/write";
import { searchTags, setArticleTags } from "@/lib/services/tags";

/**
 * 标签的读写入口。
 *
 * 标签没有自己的管理页面 —— 它的生命周期完全由文章决定（见 `services/tags.ts` 顶上那段
 * 说明）。所以这里只有两个动作：搜（给输入提示用）和设（把一篇文章的标签整体替换）。
 */

/**
 * 按关键词搜标签，供输入框做提示。
 *
 * 只要求登录、不要求编辑权限：这是一个读操作，而且任何能打开编辑器的人本来就已经过了
 * `requireEditor`。多一道检查只会让输入提示在权限边缘的情况下静默失灵，而那种失灵很难
 * 归因。
 */
export async function searchTagsAction(query: string): Promise<Tag[]> {
  const auth = await requireEditor();
  if (!auth.ok) return [];

  return searchTags(query);
}

/**
 * 把一篇文章的标签整体设成 `names`。
 *
 * 传的是**完整状态**而不是增量 —— 编辑器提交「这篇现在有哪些标签」，服务层据此建、摘、
 * 重算计数、清理孤儿。所以重复调用同样的 `names` 是幂等的，这让失焦自动保存那条可能
 * 重复触发的路径变得安全。
 */
export async function setArticleTagsAction(
  articleId: string,
  names: readonly string[],
): Promise<ActionResult<{ tags: Tag[] }>> {
  const auth = await requireEditor();
  if (!auth.ok) return auth;

  const result = await setArticleTags(articleId, names);
  if (!result.ok) return fail("VALIDATION", result.message);

  await logOperation(auth.data.id, {
    level: "success",
    event: "article.tagsSet",
    message: "改了文章的标签。",
    detail: { articleId, count: result.tags.length },
  });

  // 标签会出现在文章页与列表上，改动影响的是整棵布局。
  revalidatePath("/", "layout");
  return ok({ tags: result.tags });
}
