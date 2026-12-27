import { z } from "zod";

import {
  DEFAULT_PROFILE,
  indicatorToneIds,
  MAX_PROFILE_BIO_LENGTH,
  MAX_PROFILE_LINKS,
  MAX_PROFILE_NAME_LENGTH,
  profileValue,
  type SiteProfile,
} from "@/lib/settings/profile";
import { imageSrcSchema, hrefSchema } from "./links";

/**
 * `appearance.profile` 的校验。
 *
 * 形状、默认值与收敛函数都在 `@/lib/settings/profile` —— 那边是纯数据，`registry.ts`
 * 与两个编辑器都要加载它。这里只负责加校验：zod 只应该出现在这条链上。
 *
 * ── 头像允许空串 ────────────────────────────────────────────────────────
 * 与 `imageSrcSchema` 不同：那个要求「填了就得是合法地址」，而名片的头像是**可以没有**
 * 的 —— 一张没有头像的名片是完整的，不是配置缺失。所以这里用 `union([literal(""),
 * imageSrcSchema])`，而不是让一个空串在保存时被拒。
 */

const profileLinkSchema = z.object({
  label: z.string().trim().min(1, "请填写链接名称。").max(40),
  // 站内路径或 http(s)：mailto: 也要能过，所以不能直接用 `hrefSchema` 的严格版本。
  href: hrefSchema,
  note: z.string().trim().max(120).default(""),
});

export const profileSchema = z.object({
  avatar: z.union([z.literal(""), imageSrcSchema]),
  name: z.string().trim().min(1, "请填写站长名。").max(MAX_PROFILE_NAME_LENGTH),
  handle: z.string().trim().max(MAX_PROFILE_NAME_LENGTH).default(""),
  bio: z.string().trim().max(MAX_PROFILE_BIO_LENGTH).default(""),
  /*
    空串是「没填」，而不是「用 UTC」。

    名片上的时区标签只在填了的时候显示 —— 一个没填时显示成 GMT+0 的标签会让人以为
    站长在伦敦。校验放行空串，与 `site.timezone` 的做法一致。
  */
  timeZone: z.string().trim().max(64).default(""),
  workingOn: z.string().trim().max(120).default(""),
  indicator: z.object({
    tone: z.enum(indicatorToneIds),
    text: z.string().trim().max(80).default(""),
  }),
  links: z.object({
    useSocial: z.boolean(),
    /*
      存的是 `SocialEntry.platform`。

      这里**不**校验它们是不是真的存在 —— 「有哪些社交链接」是站点的数据，注册表与
      校验层都不可能知道。读了之后对不上的会被丢掉（见 `profileValue`），与
      `posts.autoExpireCategories` 选完分类又被删掉是同一套处理。
    */
    social: z.array(z.string().trim().min(1)).default([]),
    custom: z.array(profileLinkSchema).max(MAX_PROFILE_LINKS).default([]),
  }),
});

/**
 * 解析一份存着的值，永不抛错。
 *
 * 与 `parseSocial` 不同，这里不写第二级「逐条抢救」：名片每个字段都是独立的，坏的
 * 那个退回自己的默认值就够了（`profileValue` 做的就是这件事），不需要把整份丢掉再
 * 从原值里一条条捡回来。
 *
 * 返回类型手写在 `settings/profile.ts`，于是这个函数就成了那个类型与 schema 之间的
 * 一致性检查：哪一边改了而另一边没跟上，tsc 会在这里报错。
 */
export function parseProfile(value: unknown): SiteProfile {
  const strict = profileSchema.safeParse(value);

  return strict.success ? strict.data : profileValue(value);
}

export { DEFAULT_PROFILE };
