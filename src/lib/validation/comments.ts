import { z } from "zod";

import type { FieldErrors } from "@/lib/errors";
import {
  MAX_AUTHOR_NAME_LENGTH,
  MAX_AUTHOR_URL_LENGTH,
  MAX_COMMENT_IMAGES,
  MAX_COMMENT_LENGTH,
} from "@/lib/settings/comments";
// 邮箱的长度与格式复用注册/登录那一套：同一个约束只能有一个定义。
import { emailSchema } from "@/lib/validation/auth";

/**
 * 评论的输入校验。
 *
 * 跨过边界的每一样东西（包括 Server Action 收到的 FormData）都从这里过一遍。
 * 客户端送来的东西按定义都是不可信的，而数据库的 CHECK 是最后一道防线，不是第一道。
 *
 * ── 这一层管形状，不管权限 ──────────────────────────────────────────────
 * 「匿名访客能不能评论」「悄悄话能不能发」这类问题这里一律不回答，因为**zod 看不到
 * 会话**：同一个表单，登录用户提交和匿名访客提交走的是同一个 schema。判断谁在提交的
 * 是服务层，所以那条区分也被放在服务层 —— 但它用的规则（缺哪些字段、报什么话）仍然
 * 写在这个文件里，见 `missingAnonymousFields`。
 */

/* -------------------------------------------------------------------------- */
/* 单字段                                                                      */
/* -------------------------------------------------------------------------- */

/**
 * 评论正文。
 *
 * 存的是受限 Markdown 源码，渲染时才转 HTML —— 与 `articles.content` 同一条约定。
 * 长度按**字符**算（Unicode 码点），不是字节。
 */
export const commentContentSchema = z
  .string()
  .trim()
  .min(1, "评论内容不能为空。")
  .max(
    MAX_COMMENT_LENGTH,
    `评论不能超过 ${MAX_COMMENT_LENGTH} 个字符。`,
  );

/**
 * 显示名。
 *
 * 允许空串：登录用户的昵称由服务层从会话里取，表单里那个字段根本不提交。所以这里
 * 只检查长度上限，「匿名必须填」由 `missingAnonymousFields` 判断。
 */
export const commentAuthorNameSchema = z
  .string()
  .trim()
  .max(
    MAX_AUTHOR_NAME_LENGTH,
    `昵称不能超过 ${MAX_AUTHOR_NAME_LENGTH} 个字符。`,
  )
  .default("");

/**
 * 邮箱。**不公开**，只在后台可见。
 *
 * 允许空串的理由同上：登录用户的评论没有邮箱这一项（`comments.user_id` 非空时数据库
 * 不要求邮箱）。非空时格式必须正确 —— 它决定站长将来能不能回信。
 */
export const commentAuthorEmailSchema = z
  .union([z.literal(""), emailSchema])
  .default("") as z.ZodType<string>;

/**
 * 访客自己的网站。选填，公开显示。
 *
 * ── 为什么要限制协议而不是只判「是不是 URL」 ────────────────────────────
 * 这个值会被渲染成一个可点的链接。`javascript:` 与 `data:` 形式的 URL 在语法上完全
 * 合法，但点下去会在读者的页面上执行脚本。所以只接受 http 与 https —— 白名单，
 * 不是黑名单：`javascript:` 有无数种大小写与编码变体，逐个挡是挡不完的。
 *
 * 服务端渲染时仍会再走一次 `safeExternalHref`（见下），因为「存进库时是干净的」和
 * 「渲染出来是安全的」是两件事：库里的值可能来自更早的版本，也可能被人直接改过。
 */
export const commentAuthorUrlSchema = z
  .string()
  .trim()
  .max(
    MAX_AUTHOR_URL_LENGTH,
    `网址不能超过 ${MAX_AUTHOR_URL_LENGTH} 个字符。`,
  )
  .refine(
    (value) => value === "" || safeExternalHref(value) !== null,
    "网址需要以 http:// 或 https:// 开头。",
  )
  .default("");

/**
 * 一个外部链接地址是否安全，安全则原样返回，否则返回 `null`。
 *
 * 两个调用点（写入时校验、渲染时兜底）共用这一份判断。
 *
 * `new URL()` 对畸形输入会抛异常，所以整段包在 try 里 —— 构造函数抛错是**预期内**的
 * 一种结果（「这不是个网址」），不该让一次页面渲染因为一条脏数据而 500。
 */
export function safeExternalHref(value: string): string | null {
  const trimmed = value.trim();
  if (trimmed === "") return null;

  try {
    const url = new URL(trimmed);
    return url.protocol === "http:" || url.protocol === "https:"
      ? trimmed
      : null;
  } catch {
    return null;
  }
}

/**
 * 表单要提交给**谁** —— 只是目标的身份。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它对应数据库里那条排他弧，不是一个「文章或瞬息」的枚举
 * ══════════════════════════════════════════════════════════════════════════
 * comments 表用 comments_exactly_one_target 要求 article_id、moment_id、essay_id
 * 三者只能有一个非空。所以评论的目标在数据层就是一个带类型标签的 id，此处照该形状写，
 * 而不是让表单传一个叫 articleId 的字段、值却可能是一条瞬息的 id，
 * 那种字段名会撒谎，而撒谎的名字在半年后一定会骗到人。
 *
 * ── ⚠️ 它与 `@/lib/comment-target` 的 `CommentTarget` 是**两个**类型 ─────
 * 名字像，用途不同，而且**不能合并**：
 *
 *   `CommentTargetRef`（这里）   **提交**用的身份。只有 `kind` 与 `id` 两样，因为
 *                               表单里的一切都由客户端填写，多带一样就是多一样要
 *                               服务端重新核对的东西。
 *   `CommentTarget`（那个文件）  **展示**用的视图。多带 `title` / `slug`，那是后台
 *                               审核列表要显示的，来自服务端自己查的库。
 *
 * 曾经两个都叫 `CommentTarget`（一个在 ⑤ 里加的，一个在后台审核列表那一轮加的），
 * 合并时撞上了。**改名的是这一个**，因为那个文件里的那个才是「一条评论挂在什么上面」
 * 这件事的全貌，而这里只是它在表单里的一个引用。
 *
 * ── 为什么它住在这里 ────────────────────────────────────────────────────
 * 客户端组件（`comment-form.tsx`）与动作层（`actions/comments.ts`）都要用它，而
 * 前者不能 import 服务层（那边有 `server-only`）。这个文件两边都进得来，且它已经是
 * 「评论共用的常量与 schema」的所在地。
 */
export type CommentTargetRef = {
  kind: "article" | "moment" | "essay";
  id: string;
};

/** 表单里表示评论目标种类的隐藏字段名。 */
export const COMMENT_TARGET_KIND_FIELD = "targetKind";

/** 表单里那个「哪一条」的隐藏字段名。与上面那个成对使用。 */
export const COMMENT_TARGET_ID_FIELD = "targetId";

/**
 * 父评论标识。空串表示这是一条顶层评论。
 *
 * 用「空串表示顶层」而不是 `.nullable()`，与 `categoryInputSchema.parentId` 同一套约定：
 * 表单里提交的永远是字符串，空值就是空串。转换在这里做完，服务层拿到的就是
 * `string | null`。
 */
export const commentParentIdSchema = z
  .string()
  .trim()
  .transform((value) => (value === "" ? null : value))
  .refine(
    (value) => value === null || z.uuid().safeParse(value).success,
    "父评论标识不是合法的 UUID。",
  )
  .default("")
  .transform((value) => value as string | null);

/**
 * 表单里的**可选**复选框。
 *
 * ── 为什么不与 OOBE 的 `acceptTerms` 用同一种写法 ──────────────────────
 * 那一个是 `z.literal("on")`，因为「必须勾选」正是它要表达的东西：没勾上就该报错。
 * 而这里未勾选是**正常状态**，此时浏览器根本不提交那个键（`FormData.get` 返回
 * `null`），所以必须接受缺席，而不能把缺席当成失败。
 *
 * 顺带接受 `"true"`：`on` 是浏览器的默认值，而 `on` 这个名字是 HTML 的历史包袱，
 * 不排除将来有调用方显式送 `"true"`。
 */
export const optionalCheckboxField = z
  .union([
    z.literal("on"),
    z.literal("true"),
    z.literal("false"),
    z.null(),
    z.undefined(),
  ])
  .transform((value) => value === "on" || value === "true");

/* -------------------------------------------------------------------------- */
/* 提交                                                                        */
/* -------------------------------------------------------------------------- */

/**
 * 发表一条评论时提交的内容。
 *
 * 这里**没有** `articleId` 也没有 `status`：
 *
 *   - 目标是路由参数而不是表单字段（写进表单等于让客户端自选评论挂到哪篇文章下）
 *   - 状态由审核策略与服务层算出来，客户端指定的状态一律忽略
 *
 * 悄悄话是唯一的例外，它由提交方表达意图（`whisper`），但也只是**意图** —— 服务层要
 * 先确认提交者是登录用户，再决定认不认。
 */
export const commentCreateSchema = z.object({
  content: commentContentSchema,
  parentId: commentParentIdSchema,
  authorName: commentAuthorNameSchema,
  authorEmail: commentAuthorEmailSchema,
  authorUrl: commentAuthorUrlSchema,
  whisper: optionalCheckboxField,
  /*
    配图 id，**顺序即上传顺序**。

    action 从 `formData.getAll("mediaIds")` 取，所以顺序由那批隐藏输入在 DOM 里的次序
    决定 —— 而那正是用户看到的缩略图次序。

    这里只校验「是一串 uuid 且数量没超」。**这个 id 是不是提交者自己的、有没有已经挂在
    别的评论上**是服务层的事：那些问题的答案在数据库里，而 zod 看不到它。
  */
  mediaIds: z
    .array(z.uuid())
    .max(MAX_COMMENT_IMAGES, `一条评论最多 ${MAX_COMMENT_IMAGES} 张图片。`)
    .default([]),
});

export type CommentCreateInput = z.infer<typeof commentCreateSchema>;

/**
 * 匿名评论缺少的必填字段。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么这是一个函数，而不是 schema 上的两个 `.min(1)`
 * ══════════════════════════════════════════════════════════════════════════
 * 「昵称与邮箱必填」只对**匿名访客**成立。登录用户的评论两样都不需要：昵称从会话里取
 * 快照，邮箱在数据库里允许为空（`comments_anonymous_has_email` 那条 CHECK 只在
 * `user_id IS NULL` 时才要求邮箱）。
 *
 * 而 zod 看不到会话 —— 它只看得到那份 FormData。把 `.min(1)` 写在 schema 上，登录
 * 用户就会因为「没填昵称」而被自己的表单拦住，而那些字段的输入框根本没渲染出来。
 *
 * 反过来，把这段判断散在服务层里用几个 `if` 拼字符串，就等于校验规则有了第二个住处。
 * 所以：**规则留在这里，由服务层在知道访问者身份之后调用一次。** 它返回
 * `ActionResult` 需要的那个 `fieldErrors` 形状，调用方直接交给 `fail()`。
 */
export function missingAnonymousFields(
  input: Pick<CommentCreateInput, "authorName" | "authorEmail">,
): FieldErrors | null {
  const errors: FieldErrors = {};

  if (input.authorName === "") {
    errors.authorName = ["请填写昵称。"];
  }
  if (input.authorEmail === "") {
    errors.authorEmail = ["请填写邮箱。邮箱不会公开。"];
  }

  return Object.keys(errors).length > 0 ? errors : null;
}

/* -------------------------------------------------------------------------- */
/* 后台的审核操作                                                              */
/* -------------------------------------------------------------------------- */

/** 把一条评论改成某个状态。备注选填，写在评论上供下一个人看。 */
export const commentModerationSchema = z.object({
  status: z.enum(["pending", "approved", "whisper", "locked"], {
    message: "未知的评论状态。",
  }),
  note: z
    .string()
    .trim()
    .max(500, "备注不能超过 500 个字符。")
    .default(""),
});

export type CommentModerationInput = z.infer<typeof commentModerationSchema>;
