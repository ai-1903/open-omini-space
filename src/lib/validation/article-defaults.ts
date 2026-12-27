import { z } from "zod";

import { MAX_AUTO_EXPIRE_CATEGORIES } from "@/lib/settings/content";

/**
 * 「按分类自动设置文章有效期」那份分类清单。
 *
 * 上限与注册表用的是同一个常量（见 `settings/content.ts`）—— 表单那侧由注册表的
 * `maxItems` 约束挡住，这里挡住绕过表单的调用方，两边不该各写一个数字。
 */
export const autoExpireCategoriesSchema = z
  .array(z.uuid())
  .max(MAX_AUTO_EXPIRE_CATEGORIES);

/**
 * 解析成分类 id 数组。
 *
 * 解析失败回退到空数组而不是抛错：读设置的那条链路（`getPublicSettings`）本来就是
 * 吞错降级的，一个坏值不该让「按分类自动失效」变成整个设置页打不开。
 */
export function parseAutoExpireCategories(value: unknown): string[] {
  const parsed = autoExpireCategoriesSchema.safeParse(value);
  return parsed.success ? parsed.data : [];
}
