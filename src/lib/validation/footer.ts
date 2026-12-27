import { z } from "zod";

import {
  DEFAULT_FOOTER,
  FOOTER_COLUMNS_MAX,
  FOOTER_LEGAL_MAX,
  type Footer,
} from "@/lib/settings/chrome";
import { hrefSchema, imageSrcSchema } from "./links";

/**
 * `appearance.footer` 的校验。
 *
 * 形状与默认值在 `@/lib/settings/chrome`（纯数据，注册表要加载它）；这里只加校验。
 *
 * 社交图标行**不在这里** —— 那份清单位于 `appearance.social`，页脚只是消费它的
 * 其中一个地方。页脚自己的字段只有「长什么样」：显不显示站名、一句描述、版权
 * 文案、以及一组自定义链接。
 */

export const footerLinkSchema = z.object({
  label: z.string().trim().min(1, "请填写链接名称。").max(40),
  href: hrefSchema,
});

export const MAX_FOOTER_LINKS = 8;

/** 一行自定义链接（「更多空间」那三列里的一列）。 */
const footerColumnSchema = z.object({
  title: z.string().trim().max(40).default(""),
  links: z
    .array(footerLinkSchema)
    .max(MAX_FOOTER_LINKS, `每列最多 ${MAX_FOOTER_LINKS} 个链接。`)
    .default(() => []),
});

/**
 * 备案 / 自定义区域里的一条。
 *
 * ⚠️ `href` 与 `iconUrl` **允许是空串**，而不是可选 —— 一处「有地址」与「没有地址」
 * 在数据里必须是同一个形状：可选字段会让 `undefined` 与 `""` 变成两种「空」，
 * 而前台迟早要为它们各写一个分支。
 *
 * ⚠️ 有值时仍走那两个现成的 schema（`hrefSchema` / `imageSrcSchema`），不自己写一个
 * 宽松的 —— 那两张白名单里挡的是 `javascript:` 与 `data:`，页脚这一处与别处一样挨着。
 */
const footerLegalItemSchema = z.object({
  text: z.string().trim().min(1, "请填写内容。").max(120),
  href: z.union([z.literal(""), hrefSchema]).default(""),
  iconUrl: z.union([z.literal(""), imageSrcSchema]).default(""),
});

export const footerSchema = z.object({
  showTitle: z.boolean().default(true),
  description: z.string().trim().max(200).default(""),
  /**
   * 版权文案。`{year}` 与 `{site_name}` 由 `expandFooterText` 在服务端展开 ——
   * 展开结果是文本节点，React 会转义，没有 XSS 面。
   */
  copyright: z.string().trim().max(200).default("© {year} {site_name}"),
  /*
   * 默认值与 `DEFAULT_FOOTER.links` 保持一致，并且走函数形式每次重新求值。
   *
   * 两件事都不能省。不一致的话，一条只写了 `{}` 的旧数据会解析出「没有链接」，
   * 而「根本没有这一行」解析出「带一个管理后台入口」—— 同样是从缺省状态出发，却
   * 得到两种结果。函数形式则避免解析产物与常量共享同一个数组：任何一处就地修改都
   * 会污染另一个设置项的默认值，而症状出现时离原因很远。
   */
  links: z
    .array(footerLinkSchema)
    .max(MAX_FOOTER_LINKS, `最多添加 ${MAX_FOOTER_LINKS} 个页脚链接。`)
    .default(() => DEFAULT_FOOTER.links.map((link) => ({ ...link }))),

  mode: z.enum(["compact", "expanded"]).default(DEFAULT_FOOTER.mode),

  columns: z
    .array(footerColumnSchema)
    .max(FOOTER_COLUMNS_MAX, `最多 ${FOOTER_COLUMNS_MAX} 列。`)
    .default(() => []),

  legal: z
    .array(footerLegalItemSchema)
    .max(
      FOOTER_LEGAL_MAX,
      `备案区最多 ${FOOTER_LEGAL_MAX} 条。也可以整块不显示（留空即可）。`,
    )
    .default(() => DEFAULT_FOOTER.legal.map((item) => ({ ...item }))),
});

/**
 * 从配置里安全地解析出页脚设置。
 *
 * 与 `parseSocial` 同样的理由：解析失败回退到默认值，不抛错 —— 页脚是 chrome，
 * 一个坏掉的配置不该让页面白屏。注意每个字段都带 `.default()`，所以一个只写了
 * `{}` 的旧值会补齐成完整形状，而不是整份回退。
 */
export function parseFooter(value: unknown): Footer {
  const parsed = footerSchema.safeParse(value);
  return parsed.success ? parsed.data : DEFAULT_FOOTER;
}
