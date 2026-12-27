/**
 * Live Text 的判定规则 —— 全部是**纯函数**。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么判定不写在服务层里
 * ══════════════════════════════════════════════════════════════════════════
 * 与 `lib/linker/rules.ts` 同一条理由：写进服务层的判定要连库才跑得起来，于是
 * 没人写它的测试。判定写成纯函数之后，**给一段输入就能问出结论**，而服务层只
 * 负责把结论变成一次写入或一句错误。
 *
 * 📌 这一层不认识数据库、不认识 HTTP、不 import `server-only` —— 后台的客户端
 * 组件也要引它，好让填错的人当场知道（闸仍然在服务端）。
 *
 * ⚠️ **验收规则与前端反馈必须是同一份实现。** 前端说「可以提交」而服务端拒绝，
 * 是这类表单最常见的故障，且两边各自演化时没有任何地方会报错。
 */

import { checkByteLength } from "@/lib/bytes";

import {
  LIVE_TEXT_CONTENT_MAX_BYTES,
  LIVE_TEXT_LABEL_MAX_BYTES,
  LIVE_TEXT_MESSAGE_MAX_BYTES,
  LIVE_TEXT_PART_MAX_BYTES,
  LIVE_TEXT_SPEAKER_NAME_MAX_BYTES,
  type LiveTextMessageKind,
} from "./model";

/* -------------------------------------------------------------------------- */
/* 文本                                                                        */
/* -------------------------------------------------------------------------- */

/**
 * 一言的正文。
 *
 * ⚠️ 空白与全空是两件事：`"   "` 在库里存得住（数据库那条 CHECK 用的是
 * `btrim`，它认得出这种），但它在前台是一条没有任何内容的卡片，而站主会以为
 * 自己写了东西。所以这里按 `trim` 之后判空。
 */
export function checkLiveTextContent(value: string): string | null {
  if (value.trim() === "") return "一言的正文不能为空。";

  return checkByteLength(value, LIVE_TEXT_CONTENT_MAX_BYTES, "一言的正文");
}

/**
 * 出处与作者这类短标签。两者共用一套规则，所以名字从外面传进来 ——
 * 报错里要出现的是站主看到的那个名称。
 */
export function checkLiveTextLabel(value: string, noun: string): string | null {
  // 两个标签都是可选的，没填就不判。
  if (value.trim() === "") return null;

  return checkByteLength(value, LIVE_TEXT_LABEL_MAX_BYTES, noun);
}

/**
 * 对话人的名字。
 *
 * ⚠️ **空是合法的** —— 没填名字的对话人在前台显示成「？？？」（见 `model.ts` 里
 * 那个常量的说明），而那是**显示层的兜底，不是存进库的值**。所以这里不判空，
 * 只判长度。
 */
export function checkLiveTextSpeakerName(value: string): string | null {
  return checkByteLength(value, LIVE_TEXT_SPEAKER_NAME_MAX_BYTES, "对话人的名字");
}

/** 详情里一段 Markdown。 */
export function checkLiveTextPartContent(value: string): string | null {
  return checkByteLength(value, LIVE_TEXT_PART_MAX_BYTES, "这一段正文");
}

/**
 * 一条对话消息。
 *
 * 📌 空消息在这里是**允许**的 —— 编辑器里刚点开的一行还没填是正常状态，
 * 由 `normalizeLiveTextDetail()` 在保存前丢掉，而不是让站主去找到底是哪一行
 * 挡着他保存。所以这个函数只管长度与形状。
 */
export function checkLiveTextMessageContent(
  kind: LiveTextMessageKind,
  value: string,
): string | null {
  if (kind === "img") return checkLiveTextImageUrl(value, "图片地址");

  return checkByteLength(value, LIVE_TEXT_MESSAGE_MAX_BYTES, "一条对话");
}

/* -------------------------------------------------------------------------- */
/* 地址                                                                        */
/* -------------------------------------------------------------------------- */

/**
 * 一张图片的地址。头像是可选的，图片消息的地址由调用方决定要不要判空。
 *
 * ⚠️ **与 `lib/linker/rules.ts` 的 `checkIconUrl` 有一处有意分歧：这里不查扩展名。**
 * 那边查，是因为图标渲染在一个固定的方框里，站主粘一个网页地址进去只会得到一张
 * 破图；而这一侧的图片多半来自头像服务，它们的地址经常没有扩展名
 * （`https://api.example.com/avatar/123` 是常见形态），拿扩展名去筛会把好地址挡掉。
 *
 * 判据是「协议是 https 且主机名非空」—— 明文的那一跳会把访客在看什么暴露在路上，
 * 而站主完全看不到这件事（与 Linker 那边同一条理由）。
 */
export function checkLiveTextImageUrl(
  value: string,
  noun: string,
): string | null {
  const trimmed = value.trim();

  if (trimmed === "") return `${noun}不能为空。`;

  let url: URL;

  try {
    url = new URL(trimmed);
  } catch {
    return `${noun}需要是以 https:// 开头的完整地址。`;
  }

  if (url.protocol !== "https:" || url.hostname === "") {
    return `${noun}需要是以 https:// 开头的完整地址。`;
  }

  return null;
}

/** 可选的图片地址：没填就不判，填了必须过上面那条。 */
export function checkOptionalLiveTextImageUrl(
  value: string,
  noun: string,
): string | null {
  if (value.trim() === "") return null;

  return checkLiveTextImageUrl(value, noun);
}
