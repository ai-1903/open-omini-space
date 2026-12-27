import { z } from "zod";

import { slugify } from "@/lib/validation/articles";

/**
 * 页面地址与字段上限的纯规则。
 *
 * 放在 `lib/validation/` 而不是服务层：服务端保存、地址实时判定与后台编辑器
 * 三处都要同一套形状判据，浏览器侧只能加载纯模块。零依赖（除 slugify 外不引
 * 数据库、设置或 React），故客户端组件可以直接引用。
 */

/** 页面 slug 的形状：一到多段，段间用 `/`；每段小写字母或数字开头，可含连字符。 */
export const PAGE_SLUG_PATTERN =
  /^[a-z0-9][a-z0-9-]*(\/[a-z0-9][a-z0-9-]*)*$/;

/** 一条 slug 最多多长。与契约字段上限一致。 */
export const MAX_PAGE_SLUG_LENGTH = 120;

/** 一段最多多长。 */
export const MAX_PAGE_SEGMENT_LENGTH = 64;

/** 副标题上限。 */
export const MAX_PAGE_SUBTITLE_LENGTH = 300;

/** 模板 id 上限。模板标识由注册表定义，该值是存储侧的防御上限。 */
export const MAX_PAGE_TEMPLATE_ID_LENGTH = 100;

/**
 * 把站主输入整理成规范 slug：按 `/` 拆段，逐段调用 `slugify`，去掉空段后重新拼接。
 *
 * 长度上限按整段丢弃，不从字符中间截断：截断可能停在连字符上，得到一个形状合规
 * 但语义残缺的地址。
 */
export function normalizePageSlug(input: string): string {
  const segments = input
    .trim()
    .split("/")
    .map((segment) => slugify(segment).slice(0, MAX_PAGE_SEGMENT_LENGTH))
    .filter((segment) => segment !== "");

  if (segments.join("/").length <= MAX_PAGE_SLUG_LENGTH) {
    return segments.join("/");
  }

  const kept: string[] = [];

  for (const segment of segments) {
    const candidate = [...kept, segment].join("/");

    if (candidate.length > MAX_PAGE_SLUG_LENGTH) break;

    kept.push(segment);
  }

  return kept.join("/");
}

/** 形状检查。合规返回 `null`，否则返回一句给人看的话。 */
export function pageSlugShapeProblem(slug: string): string | null {
  if (slug === "") return "地址不能为空。";

  if (slug.length > MAX_PAGE_SLUG_LENGTH) {
    return `地址不能超过 ${MAX_PAGE_SLUG_LENGTH} 个字符。`;
  }

  if (slug.startsWith("/") || slug.endsWith("/")) {
    return "地址不能以 / 开头或结尾。";
  }

  if (slug.includes("//")) return "地址里不能出现连续的两个 /。";

  for (const segment of slug.split("/")) {
    if (segment.length > MAX_PAGE_SEGMENT_LENGTH) {
      return `「${segment}」长度超过 ${MAX_PAGE_SEGMENT_LENGTH} 个字符。`;
    }
  }

  if (!PAGE_SLUG_PATTERN.test(slug)) {
    return "地址只能用小写字母、数字与连字符，段与段之间用 / 分隔。";
  }

  return null;
}

export const pageTocSchema = z.boolean();

export const pageImmersiveNavSchema = z.boolean();
