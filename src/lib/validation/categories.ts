import { z } from "zod";

import { slugify } from "./articles";

/**
 * 文章分类的校验。
 *
 * 纯规则，不碰数据库 —— 「slug 会不会撞车」「父分类会不会成环」这类需要读库的判断在
 * `lib/services/categories.ts`。这里只回答「这个字符串本身合不合法」。
 */

export const MAX_CATEGORY_NAME_LENGTH = 60;
export const MAX_CATEGORY_SLUG_LENGTH = 80;
export const MAX_CATEGORY_DESCRIPTION_LENGTH = 300;

/**
 * 树的深度上限。
 *
 * 不是为了性能 —— 一次全读进来拼树，几百个分类都无所谓。它挡的是**界面**：每多一层，
 * 后台列表里那一行就多缩进一级，到了五六层之后，右侧的「子分类数」会被挤到屏幕外面，
 * 而读者也早就分不清自己在哪一层了。真需要更深的树，改这个数字即可。
 */
export const MAX_CATEGORY_DEPTH = 4;

export const categoryNameSchema = z
  .string()
  .trim()
  .min(1, "请填写分类名。")
  .max(
    MAX_CATEGORY_NAME_LENGTH,
    `分类名最多 ${MAX_CATEGORY_NAME_LENGTH} 个字符。`,
  );

/**
 * slug。
 *
 * 允许留空 —— 留空表示「按分类名生成」，由服务层决定退化成什么。填了的话必须已经是
 * 合法的 slug 形状：它要进 URL，而 URL 里出现中文或空格只会变成一串百分号编码。
 */
export const categorySlugSchema = z
  .string()
  .trim()
  .max(
    MAX_CATEGORY_SLUG_LENGTH,
    `链接标识最多 ${MAX_CATEGORY_SLUG_LENGTH} 个字符。`,
  )
  .refine(
    (value) => value === "" || /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value),
    "链接标识只能用小写字母、数字和连字符，且不能以连字符开头或结尾。",
  );

export const categoryDescriptionSchema = z
  .string()
  .trim()
  .max(
    MAX_CATEGORY_DESCRIPTION_LENGTH,
    `描述最多 ${MAX_CATEGORY_DESCRIPTION_LENGTH} 个字符。`,
  );

/**
 * 新建或编辑一个分类时提交的内容。
 *
 * `parentId` 用「空串表示顶层」而不是 `.nullable()` —— 表单里那个下拉提交的永远是
 * 字符串，空值就是空串。这一层做转换，服务层拿到的就是 `string | null`。
 */
export const categoryInputSchema = z.object({
  name: categoryNameSchema,
  slug: categorySlugSchema.default(""),
  description: categoryDescriptionSchema.default(""),
  parentId: z
    .string()
    .trim()
    .transform((value) => (value === "" ? null : value))
    .refine(
      (value) => value === null || z.uuid().safeParse(value).success,
      "父分类标识不是合法的 UUID。",
    ),
});

export type CategoryInput = z.infer<typeof categoryInputSchema>;

/**
 * 按分类名推一个 slug。
 *
 * `slugify` 会把非 ASCII 整个剥掉，所以中文分类名得到的是空串 —— 这时退化成
 * `category-<毫秒时间戳>`。
 *
 * 这个兜底**不保证好读**，它保证的是「不空、不重、能进 URL」。站主看到
 * `category-1789054400000` 之后自然会去改成 `tech` 之类，而那正是编辑器里那个 slug
 * 输入框存在的意义；反过来，如果什么都不填就报错，建分类这件事就多了一道不必要的门槛。
 *
 * 时间取参数而不是在函数里 `Date.now()`：调用方（服务层）需要它可测，而一个内部读时钟
 * 的函数没法写出稳定断言。
 */
export function suggestCategorySlug(name: string, now: number): string {
  return slugify(name) || `category-${now}`;
}
