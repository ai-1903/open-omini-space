import { z } from "zod";

import { ageRatingIds } from "@/lib/settings/content";
import { imageSrcSchema } from "@/lib/validation/links";

/**
 * 媒体文件的校验。
 *
 * 只管**元数据**（Alt 与适龄）。文件本身能不能收——格式、大小、SVG 里有没有脚本——
 * 是上传通道的事（`services/site-assets.ts` 与 `services/avatars.ts`），那一步发生在
 * 这个文件出生之前。
 */

export const MAX_ALT_LENGTH = 200;

/**
 * 显示名的长度上限。
 *
 * 比原始文件名短一些：显示名是给人看的短标注，不是另一个文件名；上限只拦明显不合理
 * 的粘贴内容，不是安全判断。
 */
export const MAX_DISPLAY_NAME_LENGTH = 120;

/*
  上传表单里的字段名。

  与 `structured.ts` 里 `UPLOAD_FIELD` 同一套理由：两端都要用同一批字面量（客户端组
  件负责写、Action 负责读），两边各拼一份的话，某一边改名而另一边没跟上，症状是「探测
  出来的尺寸丢了」—— 一个读起来完全指错方向的错误。
*/

/** 承载文件的那个字段。与 settings 的上传通道共用同一个名字。 */
export const MEDIA_FILE_FIELD = "file";

/** 归属分类的 slug。 */
export const MEDIA_COLLECTION_FIELD = "collection";

/**
 * 本次上传是否声明为私密调用。
 *
 * 由调用方声明，不从上传通道推导。album 通道有两个使用者：文件组下的媒体相册允许
 * 落到公开目标，照片一级入口的私密调用只能落到私有目标。按通道判会把前者一并判成
 * 私密，使前者上传的图找不到合用目标，静默落到本机存储。
 */
export const MEDIA_PRIVATE_FIELD = "private";

/**
 * 本次上传落在哪个存储目标。
 *
 * 取值为目标 id，或下方字面量表示本机存储。字段缺失与空串都表示不指定，由存储
 * 层按默认规则选取。
 *
 * 目标 id 来自客户端，因此服务端必须自行校验：存储层在目标不存在、已停用或不满足
 * 私有约束时抛错。此处只负责把三种取值解析出来，不做可用性判断。
 */
export const MEDIA_TARGET_FIELD = "target";

/** 指定本机存储时该字段的取值。 */
export const MEDIA_TARGET_LOCAL = "local";

/**
 * 一个可以拿来放上传文件的地方。
 *
 * 定义在本文件而不是存储服务里，因为界面要用该类型，而存储服务顶着 server-only。
 */
export type StorageTargetOption = {
  /** null 表示本机存储。 */
  id: string | null;
  label: string;
  access: "private" | "public-read";
  /** endpoint 的主机名，供界面显示一行灰色的域。本机为空串。 */
  host: string;
};

/**
 * 浏览器探测出来的尺寸与时长。
 *
 * 它们是**建议值**：服务端照收，但只放进展示字段，不参与任何判断。见
 * `lib/media-probe.ts` 顶上那段说明。
 */
export const MEDIA_PROBE_FIELDS = {
  width: "width",
  height: "height",
  duration: "duration",
} as const;

/** 从提交上来的字符串里读一个非负整数，读不出就是 null。 */
export function readProbeNumber(value: FormDataEntryValue | null): number | null {
  if (typeof value !== "string" || value.trim() === "") return null;
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0) return null;
  return Math.round(parsed);
}

/** 时长允许小数（1.5 秒是合法时长），其余同上。 */
export function readProbeDuration(
  value: FormDataEntryValue | null,
): number | null {
  if (typeof value !== "string" || value.trim() === "") return null;
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0) return null;
  return parsed;
}

/**
 * Alt 与适龄，编辑媒体详情时提交的那两个字段。
 *
 * Alt 允许留空：装饰性图片的正确做法就是留空（读屏软件会跳过它），强行要求填写只会
 * 逼出一堆「图片」这样的废话描述。
 */
export const mediaMetaSchema = z.object({
  /*
    显示名。空串表示沿用原始文件名。

    与原始文件名分开：列表与选择器显示显示名，下载仍落到原始文件名上。两者合用一个
    字段时，改一个称呼就会改掉下载名，而下载名是用户拿去存档的名字。
  */
  displayName: z
    .string()
    .trim()
    .max(
      MAX_DISPLAY_NAME_LENGTH,
      `显示名最多 ${MAX_DISPLAY_NAME_LENGTH} 个字符。`,
    )
    .default(""),
  alt: z
    .string()
    .trim()
    .max(MAX_ALT_LENGTH, `替代文本最多 ${MAX_ALT_LENGTH} 个字符。`)
    .default(""),
  ageRating: z.enum(ageRatingIds).default("all"),
});

export type MediaMetaInput = z.infer<typeof mediaMetaSchema>;

/* --- 外链图片 --- */
/* 外链图片                                                                    */
/* --- 外链图片 --- */

/** 外链文件名的长度上限。与 Alt 同档，够长到装下一个真的文件名。 */
export const MAX_EXTERNAL_FILENAME_LENGTH = 200;

/**
 * 登记一条外链图片时提交的字段。
 *
 * 只有 url 必填：调用方（图片选择器的「载入」）手里只有用户粘进来的地址，
 * 其余都是浏览器已经知道、可给可不给的提示值。
 *
 * URL 形状用 imageSrcSchema，与背景图、社交图标同一份白名单：站内以 / 开头或
 * http(s) 完整地址，`javascript:` / `data:` / `blob:` 一律挡在外面。白名单而不是
 * 黑名单的理由见 `validation/links.ts` 的文件头。
 */
export const externalMediaSchema = z.object({
  url: imageSrcSchema,
  filename: z
    .string()
    .trim()
    .max(MAX_EXTERNAL_FILENAME_LENGTH, `文件名最多 ${MAX_EXTERNAL_FILENAME_LENGTH} 个字符。`)
    .optional(),
  /** 浏览器给出的类型。给了就必须是 image/*，见服务层的推断兜底。 */
  mimeType: z.string().trim().optional(),
  /** 字节数。外链拿不到时传 0，服务端不会为此联网。 */
  sizeBytes: z.number().int().nonnegative().optional(),
  width: z.number().int().nonnegative().nullable().optional(),
  height: z.number().int().nonnegative().nullable().optional(),
  alt: z
    .string()
    .trim()
    .max(MAX_ALT_LENGTH, `替代文本最多 ${MAX_ALT_LENGTH} 个字符。`)
    .optional(),
  ageRating: z.enum(ageRatingIds).optional(),
  /** 归属分类。省略时进相册。 */
  collectionSlug: z.string().trim().min(1).optional(),
});

export type ExternalMediaInput = z.infer<typeof externalMediaSchema>;

/**
 * 按扩展名推断图片类型。
 *
 * 认不出返回 null，由调用方拒绝 —— 不要兜底成 image/png：否则会把一个指向
 * 网页的地址登记成「一张图片」，而该行在网格里永远是一块碎图。
 *
 * 查询串与锚点先去掉：CDN 上 `a.jpg?x-oss-process=…` 的地址很常见。
 */
const EXTENSION_MIME: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
  avif: "image/avif",
  bmp: "image/bmp",
  ico: "image/x-icon",
  svg: "image/svg+xml",
};

export function imageMimeFromUrl(url: string): string | null {
  const path = url.split(/[?#]/)[0] ?? "";
  const last = path.split("/").pop() ?? "";
  const dot = last.lastIndexOf(".");

  if (dot < 0) return null;

  return EXTENSION_MIME[last.slice(dot + 1).toLowerCase()] ?? null;
}

/** 从地址里取一个像文件名的东西。取不到返回空串，由调用方给兜底名。 */
export function filenameFromUrl(url: string): string {
  const path = url.split(/[?#]/)[0] ?? "";
  const last = path.split("/").pop() ?? "";

  try {
    return decodeURIComponent(last).slice(0, MAX_EXTERNAL_FILENAME_LENGTH);
  } catch {
// 百分号编码坏掉时按原样用，不因一个坏转义让本次登记失败。
    return last.slice(0, MAX_EXTERNAL_FILENAME_LENGTH);
  }
}
