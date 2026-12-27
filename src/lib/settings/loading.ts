/**
 * 加载态的四个设置：样式、进度条、一言、以及那一言的长度上限。
 *
 * 放在独立一个小模块里，而不是塞进 `theme.ts`：那一份已经够长了，而这几项的
 * 读者只有 `appearance.ts` 与加载组件两处。与 `lib/theme/presets.ts` 同一个做法。
 */

/** 三种加载动画。 */
export const LOADER_STYLES = [
  { id: "radar", label: "雷达", description: "中心一点，向外扩散圆环。" },
  { id: "ring", label: "圆环", description: "一段圆弧绕中心旋转。" },
  { id: "ios", label: "渐变环", description: "环上颜色由深到淡。" },
] as const;

export type LoaderStyle = (typeof LOADER_STYLES)[number]["id"];

export const LOADER_STYLE_IDS = LOADER_STYLES.map(
  (style) => style.id,
) as [LoaderStyle, ...LoaderStyle[]];

export const DEFAULT_LOADER_STYLE: LoaderStyle = "radar";

/**
 * 认不出来时退回默认值，而不是整组一起失败。
 *
 * 与 `appearance.ts` 里读主题那几行同一个做法：一项读坏了不该把别的项也拖下水。
 */
export function loaderStyleOr(
  value: unknown,
  fallback: LoaderStyle,
): LoaderStyle {
  return typeof value === "string" &&
    (LOADER_STYLE_IDS as readonly string[]).includes(value)
    ? (value as LoaderStyle)
    : fallback;
}

/** 那一句一言的正文上限，按**汉字个数**算。 */
export const DEFAULT_QUOTE_MAX_LENGTH = 25;

export const QUOTE_MAX_LENGTH_FLOOR = 8;
export const QUOTE_MAX_LENGTH_CEILING = 120;

export function clampQuoteLength(value: unknown, fallback: number): number {
  const parsed = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(parsed)) return fallback;

  return Math.min(
    Math.max(Math.round(parsed), QUOTE_MAX_LENGTH_FLOOR),
    QUOTE_MAX_LENGTH_CEILING,
  );
}

/**
 * 一言关掉时显示的那一句。
 *
 * ⚠️ 它**不是**「留白」，是**换成一句固定的**。加载态里那一行字是画面配重的一部分：
 * 只有一枚圆点和一条进度条的话，下半屏是空的，整块看上去像没画完。
 */
export const DEFAULT_QUOTE = {
  content: "江畔何人初见月，江月何年初照人？",
  source: "《春江花月夜》张若虚",
} as const;

/**
 * 辉光强度的默认值与上限（百分数，不带单位）。
 *
 * ⚠️ 默认压到 5。原先写死的是 13，而站主说太亮 —— 5 是把它砍掉六成多。
 * 那个数不是随便挑的：这层光晕是**径向渐变**，中心的浓度会随半径往外衰减，
 * 视觉上的亮度比那个百分数高得多，所以在数字上要压得比直觉更低。
 */
export const DEFAULT_LOADER_GLOW = 5;
export const LOADER_GLOW_CEILING = 30;

/** 越界或读不出来时退回默认，与其它几项同一个做法。 */
export function clampGlow(value: unknown): number {
  const parsed = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(parsed)) return DEFAULT_LOADER_GLOW;

  return Math.min(Math.max(Math.round(parsed), 0), LOADER_GLOW_CEILING);
}

/** 底下那排快捷键。前两个是「暗一些」与「默认」，最后一个是「想要明显一点」。 */
export const LOADER_GLOW_PRESETS = [3, DEFAULT_LOADER_GLOW, 12] as const;
