"use server";

import { revalidatePath } from "next/cache";

import { requireEditor } from "@/lib/auth/guard";
import { fail, ok, type ActionResult } from "@/lib/errors";
import { logOperation } from "@/lib/logs/write";
import {
  createCategory,
  deleteCategory,
  updateCategory,
} from "@/lib/services/categories";

/**
 * 文章分类的写入口。
 *
 * 三个 Action 都很薄 —— 真正的东西在 `services/categories.ts`：防环、深度上限、slug
 * 去重、把数据库的错误翻译成人话。这里只做两件服务层不该管的事：鉴权，和失效缓存。
 *
 * 参数是普通对象而不是 `FormData`。分类表单没有文件、没有复选框组，字段就是四个字符串，
 * 而 `useActionState` 那套只在使用 `<form action>` 时才划算 —— 这里是从弹窗里拿返回值，
 * 走一条更短的路径。
 */

/** 分类会出现在侧边栏之外的地方（文章编辑器、前台列表），所以整棵布局都要失效。 */
function revalidateCategories() {
  revalidatePath("/", "layout");
}

export async function saveCategoryAction(input: {
  /** 有 id 是编辑，没有是新建。 */
  id?: string;
  name: string;
  slug: string;
  description: string;
  parentId: string;
}): Promise<ActionResult<{ id: string }>> {
  const auth = await requireEditor();
  if (!auth.ok) return auth;

  const payload = {
    name: input.name,
    slug: input.slug,
    description: input.description,
    parentId: input.parentId,
  };

  const result = input.id
    ? await updateCategory(input.id, payload)
    : await createCategory(payload);

  if (!result.ok) return fail("VALIDATION", result.message);

  /*
    操作日志回答「后台做过什么」。分类的增改是同一句话能说清的动作，所以只落一条，
    用 event 区分新建与修改；detail 只放标识符与计数，不放名称之外的内容。
  */
  await logOperation(auth.data.id, {
    level: "success",
    event: input.id ? "category.updated" : "category.created",
    message: input.id ? "修改了文章分类。" : "新建了文章分类。",
    detail: { id: result.category.id },
  });

  revalidateCategories();
  return ok({ id: result.category.id });
}

/**
 * 删除一个分类。
 *
 * 它的子分类会被**提升为顶层**（外键是 `on delete set null`），而不是跟着一起消失。
 * 文章与它的关联行随之解除，但文章本身不受影响。
 */
export async function deleteCategoryAction(
  id: string,
): Promise<ActionResult<{ id: string }>> {
  const auth = await requireEditor();
  if (!auth.ok) return auth;

  const result = await deleteCategory(id);
  if (!result.ok) return fail("NOT_FOUND", result.message);

  await logOperation(auth.data.id, {
    level: "success",
    event: "category.deleted",
    message: "删除了文章分类。",
    detail: { id },
  });

  revalidateCategories();
  return ok({ id });
}
