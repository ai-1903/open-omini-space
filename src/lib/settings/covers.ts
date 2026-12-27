/**
 * 没有封面的文章，在列表左侧那一格显示什么。
 *
 * 纯数据：类型、默认值与取值收敛函数。注册表要引用默认值，校验层要引用类型，前台与
 * 后台的编辑器都要用 —— 放在这里，三处引用的是同一份。
 *
 * ── 两个设置项，不是一个 ────────────────────────────────────────────────
 * 「怎么显示」与「用哪些图」是两件事，各有一项：
 *
 *   `posts.coverPlaceholderMode`  三档之一
 *   `posts.coverPresets`          预设封面的地址清单
 *
 * 它们一度合成一个 `{ mode, presets }` 值，靠一个专门的控件渲染。拆开之后各自是一个
 * 普通设置项 —— 模式是普通的 `select`，清单是一个只管网格的 `media-list` 控件 ——
 * 于是「这个值长什么样」不再需要一个新的复合形状去描述它，将来想单独复用其中一半
 * （比如别处也要一个「图片清单」）也不必先把它拆出来。
 *
 * 两者之间的那条规则（选了预设图就不能一张都没有）由 `requiredWhen` 声明，见注册表。
 */

/**
 * 三档。
 *
 * ── 为什么「默认图」由代码画，而不是随项目带一个图片文件 ──────────────────
 * 一张随项目走的图片，站主要换掉它只能改代码或覆盖文件；而由代码画的淡色底图加一个
 * 图标天然跟随主题色，深色模式下不需要第二份资源，也不必担心它被当成内容的一部分。
 * 想要真图片的站主用的是「使用预设图」那一档 —— 图片全部由站主自己上传。
 *
 * 所以三档的边界是清楚的：什么都不显示 / 系统画一个 / 用站主自己的图。
 */
export const COVER_PLACEHOLDER_MODES = [
  {
    id: "none",
    label: "不显示",
    description: "没有封面时列表左侧留空。",
  },
  {
    id: "system",
    label: "显示默认图",
    description: "没有封面时呈现一块淡色底图与图片图标。",
  },
  {
    id: "preset",
    label: "使用预设图",
    description: "没有封面时从预设封面中取一张呈现。",
  },
] as const;

export type CoverPlaceholderMode = (typeof COVER_PLACEHOLDER_MODES)[number]["id"];

export const coverPlaceholderModeIds = COVER_PLACEHOLDER_MODES.map(
  (mode) => mode.id,
) as [CoverPlaceholderMode, ...CoverPlaceholderMode[]];

/**
 * 出厂设置。
 *
 * 什么都不显示，与首页 Hero 的底色默认「无效果」同一条理由：装饰不该在没人要求的时候
 * 自动出现。
 */
export const DEFAULT_COVER_PLACEHOLDER_MODE: CoverPlaceholderMode = "none";

/**
 * 预设封面的数量上限。
 *
 * 防御性的：它只在手动维护的一个方形网格里出现。上限的意义不是「多于此就不好看」，
 * 而是「不要让一个被改过的表单写出一个几 MB 的数组」。
 */
export const MAX_COVER_PRESETS = 24;

/**
 * 模式的取值收敛。
 *
 * 认不出的值落回「不显示」—— 它是唯一**安全**的兜底：什么都不画，所以一个拼错的
 * 字符串不会给全站列表铺上一批意料之外的图。
 */
export function coverPlaceholderModeValue(
  raw: unknown,
): CoverPlaceholderMode {
  return (coverPlaceholderModeIds as readonly string[]).includes(raw as string)
    ? (raw as CoverPlaceholderMode)
    : DEFAULT_COVER_PLACEHOLDER_MODE;
}

/**
 * 预设封面清单的取值收敛。
 *
 * 与别的清单型设置一样逐项过滤：库里可能存着旧版本写的、或者被人手工改坏的值，而一个
 * `[null, 42, ""]` 流进网格只会渲染出几格空白 —— 那看起来像图片没加载出来，而不像
 * 「这条数据本身不对」。
 */
export function coverPresetValues(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];

  return raw
    .filter((item): item is string => typeof item === "string")
    .filter((item) => item.trim() !== "")
    .slice(0, MAX_COVER_PRESETS);
}

/**
 * 用哪一张预设封面。
 *
 * ── 为什么是「按文章 id 定」而不是每次渲染随机 ────────────────────────────
 * 随机的话，同一篇文章每次刷新都会换一张占位图 —— 读者会以为内容变了，而站主在两台
 * 设备上看到的也对不上。按文章 id 取模是**确定**的：不同的文章落在不同的图上（这才
 * 是「随机」想要的效果），而每一篇自己始终是同一张。
 *
 * 取模前先散一次：`articles.id` 是 uuid，但连续创建的文章在时间戳部分只差几个字符，
 * 直接对长度取模会让它们挤在相邻的几张图上 —— 看起来像有规律，而不像随机。
 */
export function presetCoverFor(
  presets: readonly string[],
  articleId: string,
): string | null {
  if (presets.length === 0) return null;

  let hash = 0;
  for (let index = 0; index < articleId.length; index += 1) {
    // `>>> 0` 保持无符号：不这么做，乘 31 之后会溢出成负数，取模得到负下标。
    hash = (hash * 31 + articleId.charCodeAt(index)) >>> 0;
  }

  return presets[hash % presets.length] ?? null;
}
