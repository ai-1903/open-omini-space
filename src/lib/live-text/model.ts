/**
 * Live Text 的领域取值与形状。
 *
 * 与 `lib/linker/model.ts` 同一条约束：**零依赖、纯数据**，被三方同时加载
 * （`lib/db/schema.ts` 用相对路径 import、后台的客户端组件、探针）。
 * 不 import `server-only`、不读库、不 import React。
 *
 * ⚠️ **取值是接口。** 下面每一个字符串都会落进数据库、进对外契约、出现在 URL 上。
 */

/** Live Text 在地址空间里的根。与 `lib/app-shell.ts` 的声明是同一个值。 */
export const LIVE_TEXT_BASE_PATH = "/dashboard/live-text";

/* -------------------------------------------------------------------------- */
/* 发布状态                                                                    */
/* -------------------------------------------------------------------------- */

export const LIVE_TEXT_STATUSES = ["draft", "published"] as const;

export type LiveTextStatus = (typeof LIVE_TEXT_STATUSES)[number];

export const LIVE_TEXT_STATUS_LABELS: Record<LiveTextStatus, string> = {
  draft: "草稿",
  published: "已发布",
};

/* -------------------------------------------------------------------------- */
/* 详情段落                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * 详情里一段是什么。
 *
 *   `markdown`  一段普通的正文。**走全站那一条 Markdown 管线**
 *               （`components/markdown.tsx`），不是另写一个渲染器。
 *   `chat`      一组对话。每条消息属于一个「对话人」（见下）。
 *
 * ⚠️ 只有两种。加第三种之前先问「它能不能用 Markdown 表达」——
 * 每多一种就要多一个渲染分支、多一套后台编辑器，而那些分支会各自演化。
 */
export const LIVE_TEXT_PART_KINDS = ["markdown", "chat"] as const;

export type LiveTextPartKind = (typeof LIVE_TEXT_PART_KINDS)[number];

export const LIVE_TEXT_PART_KIND_LABELS: Record<LiveTextPartKind, string> = {
  markdown: "正文",
  chat: "对话",
};

/* -------------------------------------------------------------------------- */
/* 对话                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * 一条对话消息是什么。
 *
 * `img` 的 `content` 是一段图片地址 —— **与 `text` 共用一列**，而不是两张表。
 * 判据是「它们的区别只有怎么渲染」：分表会让「这一段有几条消息、按什么顺序」
 * 变成要看两处才知道。
 */
export const LIVE_TEXT_MESSAGE_KINDS = ["text", "img"] as const;

export type LiveTextMessageKind = (typeof LIVE_TEXT_MESSAGE_KINDS)[number];

/**
 * 没填名字的对话人显示成什么。
 *
 * ⚠️ **它是显示层的兜底，不是存进库的值。** 库里的 `name` 允许是空串 ——
 * 把「？？？」存进去的话，站主事后分不清「这个人就叫这个名字」与「我还没填」。
 */
export const LIVE_TEXT_ANONYMOUS_NAME = "？？？";

/* -------------------------------------------------------------------------- */
/* 字段长度                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * 一言正文的长度上限。
 *
 * ⚠️ 长度按 **UTF-8 字节数**算，与 Linker 那边同一条规矩（见 `lib/linker/rules.ts`
 * 的 `utf8ByteLength`）。参考实现是「中文按 2 字节」的 GBK 估法，而落库与发出的
 * 都是 UTF-8 —— 两套数法下「上限 200」指的是不一样的东西。
 */
export const LIVE_TEXT_CONTENT_MAX_BYTES = 400;

/** 出处 / 作者这类短标签的上限。 */
export const LIVE_TEXT_LABEL_MAX_BYTES = 60;

/** 一个对话人名字的上限。 */
export const LIVE_TEXT_SPEAKER_NAME_MAX_BYTES = 30;

/** 详情里一段 Markdown 的上限。 */
export const LIVE_TEXT_PART_MAX_BYTES = 8000;

/** 一条对话消息的上限。 */
export const LIVE_TEXT_MESSAGE_MAX_BYTES = 2000;
