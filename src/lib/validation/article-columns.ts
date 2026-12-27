import { z } from "zod";

export const articleColumnId = z.uuid();
export const articleColumnPage = z.number().int().min(1).max(10_000);
export const articleColumnSlug = z.string().trim().max(80).regex(
  /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/,
  "请输入有效的专栏地址。",
);

const databaseText = z.string().refine((value) => !value.includes("\u0000"));
export const articleColumnTitleQuery = z.string().trim().min(1).max(120).pipe(databaseText);

const safeCoverUrl = z
  .string()
  .trim()
  .max(2_048)
  .pipe(databaseText)
  .refine(
    (value) =>
      (value.startsWith("/") && !value.startsWith("//") && !value.includes("\\")) ||
      /^https:\/\/[^\s]+$/i.test(value),
    "封面地址须为站内图片路径或 HTTPS 链接。",
  );

const fields = {
  title: articleColumnTitleQuery,
  slug: articleColumnSlug,
  description: z.string().trim().max(2_000).pipe(databaseText),
  coverUrl: safeCoverUrl.nullable(),
  status: z.enum(["draft", "published"]),
  articleIds: z.array(z.uuid().transform((id) => id.toLowerCase())).max(200)
    .refine((ids) => new Set(ids).size === ids.length, "文章不能重复添加。"),
};

export const articleColumnInput = z.union([
  z.strictObject(fields),
  z.strictObject({ ...fields, id: articleColumnId, revision: z.number().int().min(1).max(2_147_483_646) }),
]);

export type ArticleColumnInput = z.infer<typeof articleColumnInput>;

export type PublicArticleColumn = {
  id: string;
  slug: string;
  title: string;
  description: string;
  coverUrl: string | null;
};

export type ArticleColumnForEditor = PublicArticleColumn & {
  status: "draft" | "published";
  revision: number;
};

export type ArticleColumnEditorDetail = ArticleColumnForEditor & {
  articles: { id: string; slug: string; title: string; status: "draft" | "published" }[];
};

export type ArticleColumnPage<T> = { items: T[]; hasMore: boolean };
