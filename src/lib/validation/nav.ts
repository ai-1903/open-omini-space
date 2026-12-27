import { z } from "zod";

import {
  DEFAULT_NAV,
  DEFAULT_NAV_LINKS,
  navBehaviorIds,
  socialPlatformIds,
  type Nav,
} from "@/lib/settings/chrome";
import { hrefSchema } from "./links";

/**
 * `appearance.nav` 的校验。
 *
 * 行为清单、默认链接与形状在 `@/lib/settings/chrome`（纯数据）；这里只加校验。
 */

export const navLinkSchema = z.object({
  label: z.string().trim().min(1, "请填写导航名称。").max(40),
  href: hrefSchema,
});

export const MAX_NAV_LINKS = 8;

export const navSchema = z.object({
  behavior: z.enum(navBehaviorIds).default("sticky"),
  links: z
    .array(navLinkSchema)
    .max(MAX_NAV_LINKS, `最多添加 ${MAX_NAV_LINKS} 个导航链接。`)
    // 这里的默认值走函数而不是直接给数组：Zod 会把函数形式每次重新求值，于是每个
    // 解析结果拿到的都是新数组。直接给 `DEFAULT_NAV_LINKS` 的话，解析产物会与
    // `chrome.ts` 里那份共享同一个引用 —— 任何一处就地修改都会污染另一个设置项的
    // 默认值，而且症状出现时离原因很远。
    .default(() => DEFAULT_NAV_LINKS.map((link) => ({ ...link }))),
  headerSocial: z.enum(socialPlatformIds).nullable().default(null),
});

/** 从配置里安全地解析出导航设置；失败时回退到默认值。 */
export function parseNav(value: unknown): Nav {
  const parsed = navSchema.safeParse(value);
  return parsed.success ? parsed.data : DEFAULT_NAV;
}
