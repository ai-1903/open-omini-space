import { z } from "zod";

import {
  CUSTOM_PLATFORM,
  DEFAULT_SOCIAL,
  MAX_SOCIAL_ENTRIES,
  socialPlatformIds,
  type Social,
  type SocialPlatform,
} from "@/lib/settings/chrome";
import { hrefSchema, imageSrcSchema } from "./links";

/**
 * `appearance.social` 的校验。
 *
 * 形状、平台清单与默认值都在 `@/lib/settings/chrome` —— 那边是纯数据，`registry.ts`
 * 能安全地加载它。这里只负责加校验：zod 只应该出现在这条链上，不该出现在注册表
 * 的 import 图里。理由见 `chrome.ts` 的文件头。
 *
 * ── 这份清单是全站唯一的一份 ───────────────────────────────────────────
 * 页脚的图标行读它，导航栏顶栏那个按钮也从它里面挑一个显示。两处各存一份的话，
 * 同一个 GitHub 地址迟早会在两个地方不一样。
 *
 * ── 为什么 platform 不允许重复 ──────────────────────────────────────────
 * `appearance.nav.headerSocial` 要指向其中某一项。用 platform 当引用键，就不需要
 * 给每项生成一个 id —— 而生成 id 这条路在当前环境里有个现成的坑：
 * `crypto.randomUUID()` 只在安全上下文可用，用局域网 IP 访问站点时它根本不存在
 * （项目在会话令牌那部分已经踩过一次）。代价是同一个平台只能有一个链接，这对个人
 * 站点是合理约束，编辑器的「新增」下拉会只列出尚未使用的平台。
 */

export const socialEntrySchema = z
  .object({
    platform: z.enum(socialPlatformIds),
    href: hrefSchema,
    label: z.string().trim().max(40).default(""),
    /**
     * 只收图片地址，不收原始 SVG 源码。
     *
     * 允许粘贴 SVG 等于在设置里开一个需要自己维护的 sanitize 面（markdown 那条
     * `rehype-sanitize` 管线管不到内联 SVG），而换来的表达力对这个用途并不必要。
     */
    icon: z.string().trim().default(""),
  })
  .superRefine((entry, ctx) => {
    // 只有自定义平台需要图标 —— 没有图标的自定义项在页脚里会渲染成一片空白。
    // 其余平台即使填了也不报错：它不会被用到，为一个人畜无害的多余字段拦住保存
    // 不值得。
    if (entry.platform !== CUSTOM_PLATFORM) return;

    const parsed = imageSrcSchema.safeParse(entry.icon);

    if (!parsed.success) {
      ctx.addIssue({
        code: "custom",
        path: ["icon"],
        message: `「自定义」平台需要一个图标地址。${
          parsed.error.issues[0]?.message ?? ""
        }`,
      });
    }
  });

export const socialSchema = z
  .array(socialEntrySchema)
  .max(MAX_SOCIAL_ENTRIES, `最多添加 ${MAX_SOCIAL_ENTRIES} 个社交链接。`)
  .refine(
    (entries) =>
      new Set(entries.map((entry) => entry.platform)).size === entries.length,
    "同一个平台只能添加一次。",
  );

/**
 * 从配置里安全地解析出社交列表。
 *
 * 两级宽容：整份先按严格规则试一次（编辑器存进去的值一定走这条）；失败则退回逐项
 * 校验，把坏条目丢掉、把重复的平台去掉，能显示几条是几条。
 *
 * 分两级是因为这两种失败的含义不同。**保存**时一项不合法就该拒绝，让用户改；
 * **渲染**时同一个配置不该让整个页脚失去全部社交入口 —— 它是 chrome，而
 * `safeParse` 失败的消息也不会告诉你「另外那三条其实是好的」。
 *
 * 返回类型手写在 `chrome.ts`，下面两个 return 就是这个类型与 schema 之间的
 * 一致性检查：哪一边改了而另一边没跟上，tsc 会在这一行报错。
 */
export function parseSocial(value: unknown): Social {
  const strict = socialSchema.safeParse(value);
  if (strict.success) return strict.data;

  if (!Array.isArray(value)) return DEFAULT_SOCIAL;

  const seen = new Set<SocialPlatform>();
  const salvaged: Social = [];

  for (const candidate of value) {
    const entry = socialEntrySchema.safeParse(candidate);
    if (!entry.success) continue;
    if (seen.has(entry.data.platform)) continue;

    seen.add(entry.data.platform);
    salvaged.push(entry.data);

    if (salvaged.length >= MAX_SOCIAL_ENTRIES) break;
  }

  return salvaged;
}
