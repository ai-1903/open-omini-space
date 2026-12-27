import { z } from "zod";

import { DEFAULT_SITE_ICONS, type SiteIcons } from "@/lib/settings/chrome";
import { imageSrcSchema } from "./links";

/**
 * `site.icons` 的校验。
 *
 * 形状与默认值在 `@/lib/settings/chrome`（纯数据，注册表要加载它）；这里只加校验。
 *
 * ── 整份回退，不逐字段宽容 ──────────────────────────────────────────────
 * 与 `heroSchema` 同一条理由：这不是一个列表，而是一个对象。六个位置合起来描述同一件
 * 事（这个站点在哪些地方、哪些主题下长什么样），半份配置没有意义。一个字段不合法就
 * 整份回退到默认值 —— 也就是全空，页头页脚退回默认的小方块标记，标签页退回浏览器
 * 的默认图标。那是一个能看的状态，比「五个图标生效一个静默失效」好判断得多。
 */

/**
 * 一个位置的图标：空串表示没有，否则必须是合法的图片地址。
 *
 * 空串是**正常值**而不是缺失 —— 理由同 `SocialEntry.icon`：可选字段解析出来可能带
 * 一个值为 `undefined` 的键，而 `z.json()` 不接受，写库那一步会挂。
 *
 * 校验复用 `imageSrcSchema` 而不是在这里重写一遍白名单：那个模块存在的全部理由就是
 * 避免同一份「站内路径或 http(s)」的规则长出第二份、然后各自漂移。
 */
const iconRefSchema = z
  .string()
  .trim()
  .refine(
    (value) => value === "" || imageSrcSchema.safeParse(value).success,
    "图标需要是站内路径（以 / 开头）或 http(s) 开头的完整地址。",
  )
  .default("");

/**
 * 一套配色下的三个位置。
 *
 * 对象级默认值走函数形式：Zod 每次重新求值，于是每个解析结果拿到的是新对象，不会与
 * `DEFAULT_SITE_ICONS` 共享引用。理由同 `navSchema.links`。
 */
const iconSetSchema = z
  .object({
    favicon: iconRefSchema,
    header: iconRefSchema,
    footer: iconRefSchema,
  })
  .default(() => ({ ...DEFAULT_SITE_ICONS.light }));

export const siteIconsSchema = z.object({
  light: iconSetSchema,
  dark: iconSetSchema,
  /*
    「深色沿用浅色」。缺省为 false 是必要的，不只是顺手：这个字段是在站点图标已经
    上线之后才加的，数据库里已有的那一行没有它。`default` 让旧值解析成「两套各自
    独立」—— 也就是它上线时的行为，所以升级不会悄悄改变任何已有站点的外观。
  */
  darkFollowsLight: z.boolean().default(false),
});

/**
 * 从配置里安全地解析出站点图标。
 *
 * 解析失败回退到默认值而不是抛错 —— 这个值喂的是根布局的 `metadata` 与页头页脚，
 * 而根布局在每个路由上都渲染，包括构建期预渲染 `/_not-found` 的时候。让一次坏数据
 * 把整个构建或整个站点搞白屏，是明显错误的取舍。
 *
 * 返回值手写在 `chrome.ts`，下面的赋值就是它与 schema 之间的一致性检查：哪一边改了
 * 而另一边没跟上，tsc 会在这一行报错。
 */
export function parseSiteIcons(value: unknown): SiteIcons {
  const parsed = siteIconsSchema.safeParse(value);
  return parsed.success ? parsed.data : DEFAULT_SITE_ICONS;
}
