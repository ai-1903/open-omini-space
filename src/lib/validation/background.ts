import { z } from "zod";

import { imageSrcSchema } from "./links";

/**
 * 站点背景的配置形状。
 *
 * 存进 `site_settings` 的 `appearance.background`（JSONB），因此以后要加新的
 * 背景类型不用改表。
 *
 * 用 discriminated union 而不是「一堆可选字段」：后者允许出现 `{type:"image"}`
 * 却没有地址这种自相矛盾的数据，而联合类型让非法组合根本无法构造。
 */

/** 只接受 #rrggbb。这个值会进入内联样式，别的一律不收。 */
const hexColorSchema = z
  .string()
  .trim()
  .regex(/^#[0-9a-fA-F]{6}$/, "颜色需要是 #rrggbb 形式。")
  .transform((value) => value.toLowerCase());

/**
 * 可选的动态效果。
 *
 * `id` 会被写进配置、被渲染层用来选实现，因此改名等于破坏已有数据；`label` 与
 * `description` 只用于后台的选择界面。
 */
export const BACKGROUND_EFFECTS = [
  {
    id: "particles",
    label: "粒子",
    description: "缓慢飘移的光点，靠得近的会连成细线。",
  },
  {
    id: "plasma",
    label: "等离子线",
    description: "几条相互错开的流动曲线，带渐变描边。",
  },
  {
    id: "aurora",
    label: "极光",
    description: "大面积柔和色块缓慢起伏，开销最低。",
  },
] as const;

export type BackgroundEffectId = (typeof BACKGROUND_EFFECTS)[number]["id"];

export const backgroundEffectIds = BACKGROUND_EFFECTS.map(
  (effect) => effect.id,
) as [BackgroundEffectId, ...BackgroundEffectId[]];

export const backgroundSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("none") }),

  z.object({
    type: z.literal("color"),
    value: hexColorSchema,
  }),

  /*
   * 渐变存结构化的两端与角度，而不是一整串 `linear-gradient(...)`。
   *
   * 字符串版本在后台只能给一个文本框：既没法做取色器，也没法校验，任何一段
   * CSS 都能塞进去。结构化之后两端各是一个颜色控件、角度是一个数字，界面和
   * 校验都从字段本身长出来。
   */
  z.object({
    type: z.literal("gradient"),
    from: hexColorSchema,
    to: hexColorSchema,
    /** 0 = 向上，顺时针增加；对应 CSS 的 deg。 */
    angle: z.coerce.number().int().min(0).max(360).default(135),
  }),

  z.object({
    type: z.literal("image"),
    value: imageSrcSchema,
    position: z
      .enum(["center", "top", "bottom", "left", "right"])
      .default("center"),
    size: z.enum(["cover", "contain", "auto"]).default("cover"),
  }),

  z.object({
    type: z.literal("effect"),
    effect: z.enum(backgroundEffectIds),
    /** 密度/强度倍率。各效果的实现自行解释这个数。 */
    intensity: z.coerce.number().min(0.2).max(2).default(1),
  }),
]);

export type Background = z.infer<typeof backgroundSchema>;
export type BackgroundType = Background["type"];

/** 后台类型选择器用的清单。 */
export const BACKGROUND_TYPES = [
  { value: "none", label: "无背景" },
  { value: "color", label: "纯色" },
  { value: "gradient", label: "渐变" },
  { value: "image", label: "图片" },
  { value: "effect", label: "动态效果" },
] as const;

/** 默认背景。OOBE 之后由 seed 写入，管理员可以在设置里改。 */
export const DEFAULT_BACKGROUND: Background = {
  type: "image",
  value: "/images/bg.jpg",
  position: "center",
  size: "cover",
};

/**
 * 把背景配置转成可直接用于内联样式的声明。
 *
 * 动态效果不在这里 —— 它们要挂 canvas 或自己的动画，由 `SiteBackdrop` 分派。
 */
export function backgroundToCss(background: Background): {
  backgroundImage?: string;
  backgroundColor?: string;
  backgroundPosition?: string;
  backgroundSize?: string;
} {
  switch (background.type) {
    case "none":
    case "effect":
      return {};
    case "color":
      return { backgroundColor: background.value };
    case "gradient":
      return {
        backgroundImage: `linear-gradient(${background.angle}deg, ${background.from}, ${background.to})`,
      };
    case "image":
      return {
        backgroundImage: `url(${JSON.stringify(background.value)})`,
        backgroundPosition: background.position,
        backgroundSize: background.size,
      };
  }
}

/**
 * 从配置里安全地解析出背景。
 *
 * 数据库里的值可能来自旧版本、或被人手工改坏，因此解析失败时一律回退到
 * 默认背景而不是抛错 —— 一个坏掉的配置不该让整个页面白屏。
 */
export function parseBackground(value: unknown): Background {
  const parsed = backgroundSchema.safeParse(value);
  return parsed.success ? parsed.data : DEFAULT_BACKGROUND;
}
