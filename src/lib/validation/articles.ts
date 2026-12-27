import { z } from "zod";

import {
  contentFormatSchema,
  withContentFormatCheck,
} from "@/lib/validation/content-format";

/**
 * Article input schemas.
 *
 * Everything crossing the boundary — Server Action form data included — is
 * parsed through here. The client's JSON is untrusted by definition, and the
 * database CHECK constraints are the last line of defence, not the first.
 */

/** Matches `articles.slug` rules and stays URL-safe without escaping. */
export const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export const MAX_TITLE_LENGTH = 200;
export const MAX_SLUG_LENGTH = 200;
export const MAX_EXCERPT_LENGTH = 500;
/*
  SEO 那一组的上限。

  ⚠️ 这两个数**不是**「搜索引擎会显示多少」那个数（那大概是 60 与 160）。

  它们是**能存多少**的上限。搜索引擎那一侧超长了自己截，而截掉的部分对作者
  仍然是可见的信息 —— 他可能正想把一长串关键词都写上。按显示长度来卡的话，
  作者会撞到一个「看起来没道理」的错误，然后为了绕过它去删掉真有用的字。
*/
export const MAX_SEO_TITLE_LENGTH = 200;
export const MAX_SEO_DESCRIPTION_LENGTH = 500;

/** 三样一起交出去，给随笔那份借。 */
export const SEO_LIMITS = {
  MAX_EXCERPT_LENGTH,
  MAX_SEO_TITLE_LENGTH,
  MAX_SEO_DESCRIPTION_LENGTH,
} as const;
/** Generous, but bounded — an unbounded TEXT column is a denial-of-service
 *  vector once it renders on a public page. ~1 MB of Markdown. */
export const MAX_CONTENT_LENGTH = 1_000_000;

export const articleStatusSchema = z.enum(["draft", "published"]);

/**
 * A slug as typed by an admin. Blank means "derive one from the title".
 */
export const slugField = z
  .string()
  .trim()
  .max(MAX_SLUG_LENGTH, `Slug must be at most ${MAX_SLUG_LENGTH} characters.`)
  .refine((value) => value === "" || SLUG_PATTERN.test(value), {
    message:
      "Slug may only contain lowercase letters, numbers, and single hyphens.",
  });

const articleInputBase = z.object({
  title: z
    .string()
    .trim()
    .min(1, "Title is required.")
    .max(MAX_TITLE_LENGTH, `Title must be at most ${MAX_TITLE_LENGTH} characters.`),

  // Optional on input; the service derives one from the title when blank.
  slug: slugField,

  excerpt: z
    .string()
    .trim()
    .max(
      MAX_EXCERPT_LENGTH,
      `Excerpt must be at most ${MAX_EXCERPT_LENGTH} characters.`,
    )
    .optional()
    .transform((value) => (value === "" ? undefined : value)),

  /*
    SEO 那一组。三个都可空 —— 留空时由服务层按「标题 + 站点名」「摘要 + 正文首段」
    依次兜底，所以**不填是常态**，不是漏填。

    ⚠️ `.transform` 把空串变成 `undefined`，与 `excerpt` 那条同一条理由：
    表单里清空一个输入框给的是空串，而「清空」的语义是「不要自己写，用兜底的」，
    不是「存一个空标题进去」。不转的话，兜底会被一个空串挡住。
  */
  seoTitle: z
    .string()
    .trim()
    .max(
      MAX_SEO_TITLE_LENGTH,
      `SEO title must be at most ${MAX_SEO_TITLE_LENGTH} characters.`,
    )
    .optional()
    .transform((value) => (value === "" ? undefined : value)),

  seoDescription: z
    .string()
    .trim()
    .max(
      MAX_SEO_DESCRIPTION_LENGTH,
      `SEO description must be at most ${MAX_SEO_DESCRIPTION_LENGTH} characters.`,
    )
    .optional()
    .transform((value) => (value === "" ? undefined : value)),

  content: z
    .string()
    .min(1, "Content is required.")
    .max(
      MAX_CONTENT_LENGTH,
      `Content must be at most ${MAX_CONTENT_LENGTH} characters.`,
    )
    // A whitespace-only body passes `min(1)` but is rejected by the database
    // CHECK; catch it here so the admin gets a field error instead of a 500.
    .refine((value) => value.trim().length > 0, {
      message: "Content cannot be blank.",
    }),

  status: articleStatusSchema,
  /**
   * 正文的存储表示。**必填，不给默认值。**
   *
   * ⚠️ 先前它是在服务里写死的 `"lexical"`，于是任何非编辑器的调用方（探针、
   * 迁移脚本、将来的插件）传一段 Markdown 进来，会被当成 Lexical state 存库，
   * 读的时候投影失败、静默变成空串。
   *
   * 必填是为了让编译器把每一个调用点都逼出来 —— 有默认值就有「忘了写」这条路。
   */
  contentFormat: contentFormatSchema,
});

export type ArticleInput = z.infer<typeof articleInputSchema>;

/**
 * ⚠️ 相符性校验加在**对象上**而不是字段上 —— 它要同时看正文与格式两个字段。
 *
 * 没有这一层的话，调用方声明错了格式照样写得进去，而症状是读的时候正文静默
 * 变空串。有了它，声明错就是一次当场可见的校验失败。
 */
export const articleInputSchema = withContentFormatCheck(
  articleInputBase,
  "content",
  "contentFormat",
);

/**
 * A slug that is definitely present and valid, used when creating from a title.
 */
export const requiredSlugSchema = z
  .string()
  .trim()
  .min(1)
  .max(MAX_SLUG_LENGTH)
  .regex(SLUG_PATTERN, "Slug contains invalid characters.");

/**
 * Builds a URL-safe slug from a title.
 *
 * Non-ASCII titles (e.g. Chinese) contain no convertible characters, so this
 * can legitimately return an empty string — the caller decides the fallback
 * rather than silently inventing one here.
 */
export function slugify(input: string): string {
  return input
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[̀-ͯ]/g, "") // strip combining accents
    .replace(/[^a-z0-9]+/g, "-") // any run of non-alphanumerics becomes one dash
    .replace(/^-+|-+$/g, "") // trim leading/trailing dashes
    .slice(0, MAX_SLUG_LENGTH)
    .replace(/-+$/g, ""); // re-trim if the slice landed on a dash
}

/**
 * 按今天的日期造一个链接标识：`post-20260915-k3f9a2`。
 *
 * 给「不想为地址费心」的作者用。中文标题下 `slugify` 会返回空串（它只认
 * ASCII），那时这个按钮比手打一个英文标识快得多。
 *
 * 后缀取自时间戳的 base36 而不是随机数：时间戳是单调的，同一天里连点两次
 * 不会得到同一个值。随机数在理论上会撞，而撞了就是一次「标识已被占用」的
 * 报错，发生在作者最不关心的那个字段上。
 */
export function slugFromNow(now: Date = new Date()): string {
  const date = [
    now.getFullYear(),
    String(now.getMonth() + 1).padStart(2, "0"),
    String(now.getDate()).padStart(2, "0"),
  ].join("");

  return `post-${date}-${now.getTime().toString(36).slice(-6)}`;
}

/** Append a numeric suffix: "post" → "post-2", "post-2" → "post-3". */
export function withNumericSuffix(slug: string, n: number): string {
  const base = slug.replace(/-\d+$/, "");
  return `${base}-${n}`;
}
