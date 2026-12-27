import { z } from "zod";
import { SEO_LIMITS } from "./articles";

import {
  contentFormatSchema,
  withContentFormatCheck,
} from "@/lib/validation/content-format";

import {
  MAX_CONTENT_LENGTH,
  MAX_SLUG_LENGTH,
  MAX_TITLE_LENGTH,
  slugField,
} from "./articles";

/**
 * 随笔的输入 schema。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  长度上限与 slug 规则从 articles 那边 import，不在这里重抄
 * ══════════════════════════════════════════════════════════════════════════
 * `MAX_SLUG_LENGTH` 与 `slugField` 回答的是「这个仓库怎么定义一条 URL 安全的
 * slug」，`MAX_CONTENT_LENGTH` 回答的是「多长的正文算失控」—— 三条都与内容类型
 * 无关，随笔和文章面对的是同一个浏览器、同一个数据库列。
 *
 * 各抄一份的话，改一处只会变一处，而两边的上限慢慢分家之后没有任何地方会报错：
 * 校验层松的那一边能写进去，数据库那边也没有对应的 CHECK 拦着。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  mood 与 weather 是限长的自由文本
 * ══════════════════════════════════════════════════════════════════════════
 * 它们在数据库里是 `text`，没有值域 —— 那是刻意的（写作时留下的语气标记，值域该
 * 由当时的写法决定）。但「没有枚举」不等于「可以无限长」：它们渲染在列表的元数据
 * 行上，是一行小字里的一项，一列没有上限的 TEXT 一旦被写进几万个字符，那一行就废了。
 *
 * 所以这里给一个宽松但存在的上限。40 个字足够写下任何一种心情或天气的描述。
 */

export const essayStatusSchema = z.enum(["draft", "published"]);

export const MAX_MOOD_LENGTH = 40;

/*
  ⚠️ 从文章那份**借**过来，不在这里再写一遍。

  两份「摘要最多多少字」会漂移，而漂移的表现是「同一段文字，当摘要能存、当 SEO
  描述存不进去」—— 那是同一件事的两张面孔用了两个数字。
*/
export const { MAX_EXCERPT_LENGTH, MAX_SEO_DESCRIPTION_LENGTH, MAX_SEO_TITLE_LENGTH } =
  SEO_LIMITS;
export const MAX_WEATHER_LENGTH = 40;

/** 空串当作「没填」，不是「填了一个空字符串」。 */
const optionalTrimmed = (max: number, label: string) =>
  z
    .string()
    .trim()
    .max(max, `${label} must be at most ${max} characters.`)
    .optional()
    .transform((value) => (value === "" ? undefined : value));

const essayInputBase = z.object({
  title: z
    .string()
    .trim()
    .min(1, "Title is required.")
    .max(
      MAX_TITLE_LENGTH,
      `Title must be at most ${MAX_TITLE_LENGTH} characters.`,
    ),

  // 留空表示「从标题推一个」。与文章那条同一条规则。
  slug: slugField,

  content: z
    .string()
    .min(1, "Content is required.")
    .max(
      MAX_CONTENT_LENGTH,
      `Content must be at most ${MAX_CONTENT_LENGTH} characters.`,
    )
    /*
      只有空白的正文能过 `min(1)`，但会被数据库那条 CHECK 拒绝。在这里先拦一次，
      好让后台得到一条字段错误，而不是一个 500。
    */
    .refine((value) => value.trim().length > 0, {
      message: "Content cannot be blank.",
    }),

  status: essayStatusSchema,

  mood: optionalTrimmed(MAX_MOOD_LENGTH, "Mood"),
  weather: optionalTrimmed(MAX_WEATHER_LENGTH, "Weather"),

  bookmark: z.boolean().optional(),

  /** 所属专题。`null` 是「不属于任何专题」，与「没传这个字段」不是一回事。 */
  topicId: z.uuid().nullable().optional(),
  /** 正文的存储表示。必填。理由见 `content-format.ts`。 */
  contentFormat: contentFormatSchema,

});

/**
 * ⚠️ 导出的这个是**带相符性校验的**那个，不是裸的 z.object。

 * 校验要同时看正文与格式两个字段，所以只能加在对象上。给裸模式另起一个名字、
 * 把加强版导出去，是为了让「用了哪个」不再是一道选择题 —— 直接用
 * `essayInputSchema` 的人拿到的就是校验过的那个。
 */
export const essayInputSchema = withContentFormatCheck(
  essayInputBase,
  "content",
  "contentFormat",
);

export type EssayInput = z.infer<typeof essayInputSchema>;

/**
 * 元数据的**局部**更新 —— 编辑器侧栏里那几个「改完即生效」的控件。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它为什么必须存在：漏了它等于上面那两条上限形同虚设
 * ══════════════════════════════════════════════════════════════════════════
 * `patchEssayMeta` 是唯一一条不带校验的写路径。`EssayMetaPatch` 是 TS 类型，
 * 而 TS 类型在运行时**不存在** —— 客户端可以直接调那个 Server Action 传
 * `{ mood: "x".repeat(900000) }`：
 *
 *   · mood / weather 的 40 字上限（上面两条常量，理由写在它们旁边）被绕过，
 *     而这两个值是渲染在**公开列表**的元数据行上的，一次写入就持续撑大每一页；
 *   · topicId 传个非 uuid 会让 Postgres 在参数解析阶段抛 22P02，而服务层只
 *     处理了外键那一种约束冲突，其余的 rethrow → 500；
 *   · bookmark 传非布尔同理。
 *
 * ⚠️ 字段全是 optional 的：`undefined` 表示「这次不改这一项」，与 `null`
 * （清空）是两件事。所以这里用 `.nullable().optional()` 而不是
 * `optionalTrimmed()` —— 后者会把空串折成 `undefined`，那在这里的含义是
 * 「不改」，而调用方传空串的本意是「清掉」。
 */
/**
 * 收件人与发件人的长度上限。
 *
 * 不沿用心情天气那两条（40）：那两个是一两个词的语气标记，而这两个是**称呼** ——
 * 「寄给三年后的我自己」这类写法需要的地方比 40 字多。取 60：够写一句短称呼，
 * 又不至于把列表行撑开。它们渲染在列表的元数据行上，所以上限是必要的。
 */
export const MAX_RECIPIENT_LENGTH = 60;
export const MAX_SENDER_LENGTH = 60;

export const essayMetaPatchSchema = z.object({
  /*
    摘要与 SEO 那一组。

    ⚠️ `.nullable()` 在这里是**有意义的**，与列表里其它可空字段同一个道理：
    `null` 表示「清掉我自己写的那个，回到兜底」，`undefined` 表示「这次不动它」。

    两者在表单上对应「把框清空后保存」与「根本没碰这个框」，而它们要的结果不同 ——
    合成一种的话，作者清空了摘要却发现 SEO 描述还是老的。
  */
  excerpt: z
    .string()
    .trim()
    .max(
      MAX_EXCERPT_LENGTH,
      `Excerpt must be at most ${MAX_EXCERPT_LENGTH} characters.`,
    )
    .nullable()
    .optional(),
  seoTitle: z
    .string()
    .trim()
    .max(
      MAX_SEO_TITLE_LENGTH,
      `SEO title must be at most ${MAX_SEO_TITLE_LENGTH} characters.`,
    )
    .nullable()
    .optional(),
  seoDescription: z
    .string()
    .trim()
    .max(
      MAX_SEO_DESCRIPTION_LENGTH,
      `SEO description must be at most ${MAX_SEO_DESCRIPTION_LENGTH} characters.`,
    )
    .nullable()
    .optional(),
  mood: z
    .string()
    .trim()
    .max(MAX_MOOD_LENGTH, `Mood must be at most ${MAX_MOOD_LENGTH} characters.`)
    .nullable()
    .optional(),
  weather: z
    .string()
    .trim()
    .max(
      MAX_WEATHER_LENGTH,
      `Weather must be at most ${MAX_WEATHER_LENGTH} characters.`,
    )
    .nullable()
    .optional(),
  bookmark: z.boolean().optional(),
  topicId: z.uuid().nullable().optional(),
  recipient: z
    .string()
    .trim()
    .max(
      MAX_RECIPIENT_LENGTH,
      `Recipient must be at most ${MAX_RECIPIENT_LENGTH} characters.`,
    )
    .nullable()
    .optional(),
  sender: z
    .string()
    .trim()
    .max(
      MAX_SENDER_LENGTH,
      `Sender must be at most ${MAX_SENDER_LENGTH} characters.`,
    )
    .nullable()
    .optional(),
  isPrivate: z.boolean().optional(),
});

/** 专题的名字与 slug。 */
export const MAX_TOPIC_NAME_LENGTH = 100;

/**
 * 专题的一句话描述。
 *
 * 200 字足够写完「这一系列在写什么」，而它渲染在卡片上是一两行 —— 再长的地方在
 * `introduce`。
 */
export const MAX_TOPIC_DESCRIPTION_LENGTH = 200;

/**
 * 专题的详细介绍。与正文同一个量级，因为它就是一段 Markdown 正文。
 *
 * ⚠️ 上限借用 `MAX_CONTENT_LENGTH` 而不是另定一个：两者渲染在同一个 Markdown
 * 渲染器里，面对的是同一个「一次渲染多少字节」的问题。定两个数只会让其中一处的
 * 调整忘记同步。
 */
export const MAX_TOPIC_INTRODUCE_LENGTH = MAX_CONTENT_LENGTH;

/**
 * 图标字段的长度上限。
 *
 * 160 是给 URL 留的余量 —— 站主放一个 emoji（几个字节）或一个图标名（十几个字节）
 * 都远在这之下，而放外链图片时它必须够。
 */
export const MAX_TOPIC_ICON_LENGTH = 160;

const essayTopicInputBase = z.object({
  name: z
    .string()
    .trim()
    .min(1, "Name is required.")
    .max(
      MAX_TOPIC_NAME_LENGTH,
      `Name must be at most ${MAX_TOPIC_NAME_LENGTH} characters.`,
    ),
  slug: slugField,
  /*
    `description` 在库里是非空且默认空串，所以这里可以不给 —— 缺省落成空串。
    传空串也是空串，两者是同一件事（见 schema 里那一段说明）。
  */
  description: z
    .string()
    .trim()
    .max(
      MAX_TOPIC_DESCRIPTION_LENGTH,
      `Description must be at most ${MAX_TOPIC_DESCRIPTION_LENGTH} characters.`,
    )
    .optional()
    .transform((value) => value ?? ""),
  introduce: optionalTrimmed(
    MAX_TOPIC_INTRODUCE_LENGTH,
    "Introduction",
  ),
  icon: optionalTrimmed(MAX_TOPIC_ICON_LENGTH, "Icon"),
  sortOrder: z.number().int().optional(),
  /** 专题介绍的存储表示。必填。 */
  introduceFormat: contentFormatSchema,

});

/*
  ⚠️ 专题那个字段叫 `introduce` / `introduceFormat`，不是 `content`。

  它是这套修复里最容易漏的一处 —— 「正文」这个词让人只想到 `content`，而专题的
  介绍是另一列。漏掉它的症状与正文那处一模一样：介绍静默变空串。
*/
export const essayTopicInputSchema = withContentFormatCheck(
  essayTopicInputBase,
  "introduce",
  "introduceFormat",
);

export type EssayTopicInput = z.infer<typeof essayTopicInputSchema>;

/** 从标题推 slug 时用的兜底前缀。与文章那边的 `post-` 同一个做法。 */
export const ESSAY_SLUG_FALLBACK_PREFIX = "essay";

export { MAX_SLUG_LENGTH };
