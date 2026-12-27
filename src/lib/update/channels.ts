/**
 * 更新通道：取值、说法、以及谁能选。
 *
 * ⚠️ **纯数据，不带 `server-only`** —— 这几个常量要在服务端与客户端两侧都用到：
 * 服务端拿它们判「这个通道认不认得」，客户端拿它们画那三个按钮。带上 `server-only`
 * 的话，从一个客户端组件里 import 它会让**构建直接失败**
 * （`'server-only' cannot be imported from a Client Component module`），
 * 而 typecheck 与 lint 都放行这一条 —— 只有 build 会拦。
 *
 * 📌 同一取法见 `lib/activation/edition.ts`（版本标签也是两侧都要画的）。那一条
 * 也踩过同一个坑，那边文件头里写着。
 */

/** 设置表里的键。写它的是动作层，读它的是 `feed.ts`。 */
export const UPDATE_CHANNEL_KEY = "system.updateChannel";

export const UPDATE_CHANNELS = ["stable", "developer", "public_beta"] as const;

export type UpdateChannel = (typeof UPDATE_CHANNELS)[number];

/**
 * 界面上那三个选项的说法。
 *
 * 与激活服务器 `UpdateChannel` 的取值一一对应 —— 那三个字符串是接口的一部分，
 * 改它们要两边一起改。这里的 label 只是给人看的。
 */
export const UPDATE_CHANNEL_LABELS: Record<UpdateChannel, { label: string; hint: string }> = {
  stable: { label: "正式版通道", hint: "只收正式发布的版本。" },
  developer: { label: "Developer Beta", hint: "开发过程中的版本，可能不稳定。" },
  public_beta: { label: "Public Beta", hint: "公开测试版，比正式版早一步。" },
};

/**
 * 能选 Beta 通道的档位。
 *
 * 管理员 2026-09-17 定：只有正式版、高级版、特别版有这个选项，其余档位**隐藏它**。
 * 隐藏而不是禁用 —— 一个点不动、写着「你的版本不支持」的下拉框，会让人以为
 * 那是一个可以争取的东西。
 */
export const BETA_ELIGIBLE_EDITIONS: readonly string[] = ["release", "advanced", "special"];

/** 认不认得出这个通道。读设置与收表单时都要过这一关。 */
export function isUpdateChannel(value: unknown): value is UpdateChannel {
  return typeof value === "string" && (UPDATE_CHANNELS as readonly string[]).includes(value);
}
