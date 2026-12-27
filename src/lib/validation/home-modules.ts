import { z } from "zod";

import {
  DEFAULT_HOME_MODULES,
  HOME_MODULE_LIMITS,
  type HomeModule,
} from "@/lib/settings/home-modules";

/**
 * 「外观：首页设计：多功能区」的校验。
 *
 * 形状与默认值在 `@/lib/settings/home-modules`；本文件只加校验与容错解析。
 *
 * 解析策略与社交链接一类列表相同：坏条目丢弃、好条目保留 —— 一个模块写错不该
 * 让整份首页布局回到默认。数组本身不合法（不是数组）时才整份回退。
 */

const text = (max: number) =>
  z.string().trim().max(max, `最多 ${max} 个字符。`).default("");

const headingSchema = z.object({
  type: z.literal("heading"),
  eyebrow: text(40),
  title: text(80),
  description: text(200),
});

const listSchema = (
  type: "posts" | "gallery" | "moments",
  limits: { min: number; max: number; default: number },
) =>
  z.object({
    type: z.literal(type),
    limit: z
      .number()
      .int()
      .min(limits.min, `至少 ${limits.min} 条。`)
      .max(limits.max, `最多 ${limits.max} 条。`)
      .default(limits.default),
  });

const htmlSchema = z.object({
  type: z.literal("customHtml"),
  html: z.string().max(20_000, "HTML 最多 20000 个字符。").default(""),
});

const iframeSchema = z.object({
  type: z.literal("customIframe"),
  url: z.string().trim().max(2_000, "地址最多 2000 个字符。").default(""),
  title: text(120),
  height: z.number().int().min(80, "高度至少 80。").max(1_200, "高度最多 1200。").default(360),
});

const moduleSchema = z.discriminatedUnion("type", [
  headingSchema,
  listSchema("posts", HOME_MODULE_LIMITS.posts),
  listSchema("gallery", HOME_MODULE_LIMITS.gallery),
  listSchema("moments", HOME_MODULE_LIMITS.moments),
  z.object({ type: z.literal("updateFrequency") }),
  htmlSchema,
  iframeSchema,
]);

/** 模块总数上限。防御性的：该值整份存进 JSONB。 */
export const MAX_HOME_MODULES = 30;

export const homeModulesSchema = z.array(moduleSchema).max(MAX_HOME_MODULES);

/**
 * 从配置里安全地解析出模块列表。
 *
 * 不是数组时回退到默认顺序；数组里逐项解析，坏条目丢弃。空数组是合法值 ——
 * 站长清空模块区时前台就不渲染模块。
 */
export function parseHomeModules(value: unknown): HomeModule[] {
  if (!Array.isArray(value)) return DEFAULT_HOME_MODULES.map((item) => ({ ...item }));

  const modules: HomeModule[] = [];

  for (const item of value.slice(0, MAX_HOME_MODULES)) {
    const parsed = moduleSchema.safeParse(item);
    if (parsed.success) modules.push(parsed.data);
  }

  return modules;
}
