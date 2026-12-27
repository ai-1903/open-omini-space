/**
 * 文章可以采用的许可协议 —— 取值、名字与说明。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么是纯数据
 * ══════════════════════════════════════════════════════════════════════════
 * 数据契约层要加载它（`ARTICLE` 的 `license` 字段是一列枚举），而契约文件
 * **不许** import drizzle / zod / react —— 见 `lib/data/collections.ts` 的文件头：
 * 那个约束是为了让契约能被纯 Node 的脚本、CI 快照器、未来的插件 SDK 加载。
 *
 * 于是这个文件只有常量与纯函数，一个 import 都没有。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 存的是这里的 `value`，不是 `label`
 * ══════════════════════════════════════════════════════════════════════════
 * 库里那一列存的是 `cc-by-nc-sa` 这样的稳定标识符。改了某项的**说明文字**不该动数据 ——
 * 反过来的话，每次润色一句说明都要回填历史行，而回填这件事没有任何判据能验证它做对了。
 *
 * 📌 这一组取值与数据库那个 `article_license` 枚举**必须一一对应**。两边是必然的
 * 重复（枚举定义在 schema 里、而契约不许 import 它），所以有一条探针钉着它们相等 ——
 * 见 `scripts/probe-license.ts`。
 */

export const ARTICLE_LICENSES = [
  {
    value: "none",
    label: "不附声明",
    summary: "正文底部不附版权声明。",
    url: "",
  },
  {
    value: "all-rights-reserved",
    label: "保留所有权利",
    summary: "未经许可，不得转载、摘编或以其他方式使用。",
    url: "",
  },
  {
    value: "cc-by",
    label: "CC BY 4.0",
    summary: "署名。可以转载、改编，包括商业用途，需要注明出处。",
    url: "https://creativecommons.org/licenses/by/4.0/",
  },
  {
    value: "cc-by-sa",
    label: "CC BY-SA 4.0",
    summary: "署名—相同方式共享。可以转载、改编，演绎作品须以相同协议发布。",
    url: "https://creativecommons.org/licenses/by-sa/4.0/",
  },
  {
    value: "cc-by-nc",
    label: "CC BY-NC 4.0",
    summary: "署名—非商业性使用。可以转载、改编，但不得用于商业用途。",
    url: "https://creativecommons.org/licenses/by-nc/4.0/",
  },
  {
    value: "cc-by-nd",
    label: "CC BY-ND 4.0",
    summary: "署名—禁止演绎。可以转载，但不得修改后再发布。",
    url: "https://creativecommons.org/licenses/by-nd/4.0/",
  },
  {
    value: "cc-by-nc-sa",
    label: "CC BY-NC-SA 4.0",
    summary:
      "署名—非商业性使用—相同方式共享。可以转载、改编，不得用于商业用途，演绎作品须以相同协议发布。",
    url: "https://creativecommons.org/licenses/by-nc-sa/4.0/",
  },
  {
    value: "cc-by-nc-nd",
    label: "CC BY-NC-ND 4.0",
    summary: "署名—非商业性使用—禁止演绎。可以原样转载，但不得修改，也不得用于商业用途。",
    url: "https://creativecommons.org/licenses/by-nc-nd/4.0/",
  },
  {
    value: "apache-2.0",
    label: "Apache License 2.0",
    summary: "可以自由使用、修改与分发，需要保留版权与许可声明。",
    url: "https://www.apache.org/licenses/LICENSE-2.0",
  },
  {
    value: "public-domain",
    label: "公共领域",
    summary: "不保留权利，任何人都可以以任何方式使用。",
    url: "https://creativecommons.org/publicdomain/zero/1.0/",
  },
] as const;

export type ArticleLicense = (typeof ARTICLE_LICENSES)[number]["value"];

/** 全部取值，给契约的 `fields` 与校验用。 */
export const ARTICLE_LICENSE_VALUES: readonly ArticleLicense[] =
  ARTICLE_LICENSES.map((item) => item.value);

/** 默认那一档。与 schema 里那一列的默认值**必须**一致。 */
export const DEFAULT_ARTICLE_LICENSE: ArticleLicense = "none";

/** 按取值取回那一条。认不出时回 `undefined`（不猜一个默认的）。 */
export function findArticleLicense(
  value: string,
): (typeof ARTICLE_LICENSES)[number] | undefined {
  return ARTICLE_LICENSES.find((item) => item.value === value);
}

/**
 * 界面上显示的那一行全名。认不出时回空串 —— 那会让渲染那边跳过整块，而不是画出一
 * 句「未知许可」。后者看起来像功能坏了，而前者是「这条数据不该有声明」。
 */
export function licenseLabel(value: string): string {
  return findArticleLicense(value)?.label ?? "";
}
