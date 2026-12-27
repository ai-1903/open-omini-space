import "server-only";

import { iconSources, type IconSlot } from "@/lib/settings/chrome";
import { getSiteConfig, getSiteIcons } from "@/lib/site-settings";
import { EMPTY_SITE_TOKEN_VALUES, type SiteTokenValues } from "@/lib/site-tokens";

/**
 * 站点变量的取值 —— **服务端那一半**。
 *
 * 纯的那一半（变量名、含义、展开）在 `lib/site-tokens.ts`，理由见那个文件的头部。
 * 这里只做一件事：把几个设置读出来、拼成一份 `SiteTokenValues`。
 *
 * ⚠️ **一次读全、一次给全。** 不要给调用方一个「按需读某一项」的函数 ——
 * 那样同一个页面上两处文案会各自读一次设置，而开发模式下「工作副本」与「已发布
 * 快照」的差别会让它们展开出不同的结果。一份快照传下去，那种不一致不可能发生。
 */
export async function getSiteTokenValues(): Promise<SiteTokenValues> {
  const [config, icons] = await Promise.all([getSiteConfig(), getSiteIcons()]);

  if (!config) return EMPTY_SITE_TOKEN_VALUES;

  /*
    ⚠️ 图标取的是**页头**那一个位置，且**走 `iconSources()`** —— 不直接读
    `icons.light.header`。深色没配要回退浅色、同步开关打开时深色就是浅色，
    这两条规则只有 `iconSources()` 一处实现；在这里再写一遍的话，它会是第三个
    会各自漂移的副本（另外两个是根布局的 favicon 与页头）。
  */
  const header = iconSources(icons, "header" satisfies IconSlot);

  return {
    title: config.title,
    url: config.url,
    // ⚠️ 标语与描述是两个设置，别混。`tagline` 是一句话，`description` 是给搜索
    // 引擎看的整段介绍 —— 它们在设置页里就是两个分开的输入框。
    slogan: config.tagline,
    description: config.description,
    iconLight: header.light,
    iconDark: header.dark,
  };
}

/*
  ⚠️ **这里没有 `getSiteYear()`。**

  页脚那套旧 token 里有一个 `{year}`，它不是站点属性（所以不属于 `SITE_TOKENS`），
  而将来把页脚迁过来时它需要一个与站点变量同时可用的来源。写一个「今天没人用、
  等着将来用」的函数是很容易顺手做的事 —— 但它正是那种会在半年后**以错误的形状
  被第一个使用者接受**的代码：那时没人记得它当初是为什么写的，只会照着签名用。

  真要迁页脚时，它的落点很明确：年份的口径只有一处（`getTimeContext()`），
  在那个设置项自己的取值函数里读。**不预先造接口。**
*/
