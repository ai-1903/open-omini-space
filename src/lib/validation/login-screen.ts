import { z } from "zod";

import {
  DEFAULT_LOGIN_SCREEN,
  LOGIN_BLUR_MAX,
  LOGIN_CHECKLIST,
  LOGIN_CHECKLIST_ITEM_MAX_LENGTH,
  LOGIN_CHECKLIST_MAX,
  LOGIN_SATURATION_MAX,
  loginLayoutIds,
  type LoginScreen,
} from "@/lib/settings/login-screen";
import { imageSrcSchema, mediaSrcSchema } from "./links";

/**
 * `appearance.loginScreen` 的校验。
 *
 * 形状与默认值在 `@/lib/settings/login-screen`（纯数据，注册表要加载该模块）；此处只
 * 加校验。与 `heroSchema` 同一条原则：对象型配置半份无意义，解析失败一律回退到
 * 默认值，而不是逐字段宽容。
 */

/** 只接受 `#rrggbb`。该值会进入内联样式，别的一律不收。 */
const hexColorSchema = z
  .string()
  .trim()
  .regex(/^#[0-9a-fA-F]{6}$/, "颜色需要是 #rrggbb 形式。")
  .transform((value) => value.toLowerCase());

const opacitySchema = z.number().int().min(0).max(100);

const maskSideSchema = z.object({
  color: hexColorSchema,
  opacity: opacitySchema,
});

const maskSchema = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("auto") }),
  z.object({
    mode: z.literal("custom"),
    light: maskSideSchema,
    /** 深色模式沿用浅色遮罩色。关闭时读 `dark.color`。 */
    darkFollowsLight: z.boolean().default(false),
    dark: maskSideSchema,
  }),
]);

/** 图片与视频共有的三组参数。取值边界与编辑器同源，写在纯数据模块里。 */
const mediaFields = {
  mask: maskSchema.default({ mode: "auto" }),
  blur: z.number().int().min(0).max(LOGIN_BLUR_MAX).default(100),
  saturation: z.number().int().min(0).max(LOGIN_SATURATION_MAX).default(180),
};

/** 横版图标地址：留空表示未配置，非空时按图片地址校验。 */
const optionalImageSrcSchema = z.union([z.literal(""), imageSrcSchema]);

/**
 * 打勾列表的一条：去掉首尾空白，长度有上限。
 *
 * 刻意不写 `.min(1)`：条目级校验只能给出 schema 自带的一句，落不出第几条。空值由
 * 数组层点名，见下面的 `checklistArraySchema`。
 */
const checklistItemSchema = z
  .string()
  .trim()
  .max(
    LOGIN_CHECKLIST_ITEM_MAX_LENGTH,
    `每条最多 ${LOGIN_CHECKLIST_ITEM_MAX_LENGTH} 个字符。`,
  );

/**
 * 打勾列表的条目数组。
 *
 * 空条目要在提示里点到第几条。保存动作只把整份值的第一条 issue 交给界面
 * （`saveStructuredSettingAction`），而界面能显示的也只有一句话。写「请填写条目文字。」
 * 时，站主加了一条还没填就点了保存，看到的是一句不指位置的话，只能猜该删哪一条。
 *
 * 所以空值由数组层逐条点名。做成数组级 `superRefine` 而不是条目级 `.min(1)`，是因为
 * 行号只有数组层才知道。
 */
const checklistArraySchema = z
  .array(checklistItemSchema)
  .max(LOGIN_CHECKLIST_MAX, `最多 ${LOGIN_CHECKLIST_MAX} 条。`)
  .superRefine((items, ctx) => {
    items.forEach((item, index) => {
      if (item === "") {
        ctx.addIssue({
          code: "custom",
          message: `第 ${index + 1} 条为空，请填写或删除。`,
        });
      }
    });
  });

/*
  打勾列表。

  旧值是布尔：`true` 表示显示默认三条，`false` 表示不显示。布尔一律折算成条目数组，
  否则升级后整份配置会解析失败，而 `parseLoginScreen` 的兜底是把整份配置换回默认值 ——
  站主此前配好的排版与背景会一起丢掉。
*/
const checklistSchema = z
  .union([
    checklistArraySchema,
    z.boolean().transform((visible) => (visible ? [...LOGIN_CHECKLIST] : [])),
  ])
  .default(() => [...LOGIN_CHECKLIST]);

export const loginScreenSchema = z.object({
  layout: z.enum(loginLayoutIds).default(DEFAULT_LOGIN_SCREEN.layout),
  checklist: checklistSchema,
  standaloneFooter: z.boolean().default(DEFAULT_LOGIN_SCREEN.standaloneFooter),
  footerText: z
    .string()
    .trim()
    .max(160, "页脚文案最多 160 个字符。")
    .default(DEFAULT_LOGIN_SCREEN.footerText),
  hideTitle: z.boolean().default(DEFAULT_LOGIN_SCREEN.hideTitle),
  wideIcon: z.boolean().default(DEFAULT_LOGIN_SCREEN.wideIcon),
  wideIconLight: optionalImageSrcSchema.default(DEFAULT_LOGIN_SCREEN.wideIconLight),
  wideIconDark: optionalImageSrcSchema.default(DEFAULT_LOGIN_SCREEN.wideIconDark),
  background: z
    .discriminatedUnion("type", [
      z.object({ type: z.literal("diffuse") }),
      z.object({ type: z.literal("tech") }),
      z.object({ type: z.literal("color"), color: hexColorSchema }),
      z.object({
        type: z.literal("gradient"),
        from: hexColorSchema,
        to: hexColorSchema,
        /** 0 表示向上，顺时针增加。 */
        angle: z.number().int().min(0).max(360).default(135),
      }),
      z.object({ type: z.literal("image"), src: imageSrcSchema, ...mediaFields }),
      z.object({ type: z.literal("video"), src: mediaSrcSchema, ...mediaFields }),
    ])
    .default(() => ({ ...DEFAULT_LOGIN_SCREEN.background })),
});

/**
 * 从配置里安全地解析出登录屏幕设置。
 *
 * 解析失败回退到默认值而不是抛错：登录页是未登录访客看到的第一屏，一份坏掉的配置
 * 不该让页面白屏。返回类型手写在 `login-screen.ts`，下面的赋值就是两份之间的一致性
 * 检查，哪一边改了而另一边没跟上，tsc 会在该行报错。
 */
export function parseLoginScreen(value: unknown): LoginScreen {
  const parsed = loginScreenSchema.safeParse(value);
  return parsed.success ? parsed.data : DEFAULT_LOGIN_SCREEN;
}
