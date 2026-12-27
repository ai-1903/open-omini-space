/**
 * 授权页主题与取值链的探针。
 *
 *   npx tsx scripts/probe-identity-consent-theme.ts
 *
 * 纯读，不连库，因此无残留面，也不需要进程退出守卫。
 *
 * 钉四组事实：
 *
 *   1. 注册表里 `identity.appearance.theme` 的可选项与 `consent-theme.ts` 的主题 id
 *      完全一致。两处各写一份，改一处不会报错，症状是设置里能选的值渲染不出对应结构。
 *   2. 三套主题在品牌区结构、scope 列表结构、按钮形状上两两不同。只换颜色或字号的主题
 *      不满足「结构性不同」该条要求。
 *   3. 取值链：七个设置键只出现在 `consent-theme.ts`，两个页面都不写键名字面量，且都
 *      调用 `resolveConsentAppearance()`。收窄规则本身按行为断言，主题回落、强调色与
 *      图标地址的拒绝面都逐条验。
 *   4. 快速预览块接在设置分区页上，且入口指向固定路由。
 *
 * 判红方式（逐条照做一次，四条均已实测）：
 *
 *   - 把 `consent-theme.ts` 里 anime 的主题 id 改名：第 1 组转红（可选项对不上），
 *     第 2 组同时转红（改名后取不到 token，回落到现代简约）。
 *   - 把 classic 的 scopeLayout 改成与 modern 相同：第 2 组转红。
 *   - 把 resolveConsentAppearance 里 logoUrl 的收窄改成原样返回：第 3 组转红。
 *   - 把设置分区页里 identity-authorize 整串换成别的名字：第 4 组转红。
 *
 * 后两条的替换方式要注意：断言用子串包含，因此「加后缀」不会转红，必须整串替换，
 * 且同一键名的所有出现处一起替换。只在注释里留一句键名会转红 —— 第 3 组要求页面
 * 不写键名字面量，正是为了让「接上取值链」而不是「提到该键」才算过。
 */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import {
  CONSENT_APPEARANCE_KEYS,
  CONSENT_THEMES,
  consentThemeIds,
  consentThemeTokens,
  resolveConsentAppearance,
  type ConsentTheme,
} from "../src/components/identity/consent-theme";
import { SETTINGS } from "../src/lib/settings/registry";

let pass = 0;
const failures: string[] = [];

function ok(label: string, condition: boolean, detail = "") {
  if (condition) {
    pass += 1;
    console.log(`  ✓ ${label}`);
  } else {
    failures.push(`${label}${detail ? ` — ${detail}` : ""}`);
    console.log(`  ✗ ${label}${detail ? ` — ${detail}` : ""}`);
  }
}

function section(title: string) {
  console.log(`\n${title}`);
}

/** 读一份源码。读不到返回空串，让依赖该函数的断言直接失败。 */
function sourceOf(relativePath: string): string {
  try {
    return readFileSync(resolve(process.cwd(), relativePath), "utf8");
  } catch {
    return "";
  }
}

/** 把一组键值喂进取值链。 */
function resolveAppearance(entries: Record<string, unknown>) {
  return resolveConsentAppearance(new Map(Object.entries(entries)));
}

section("一、主题枚举与注册项一致");

const themeSetting = SETTINGS.find(
  (descriptor) => descriptor.key === "identity.appearance.theme",
);

ok("identity.appearance.theme 已注册", themeSetting !== undefined);

const themeOptions = (themeSetting?.constraints?.options ?? []).map(
  (option) => option.value,
);

ok(
  "注册项是 select 控件",
  themeSetting?.control === "select",
  `实际是 ${themeSetting?.control ?? "未注册"}`,
);
ok(
  "注册项默认值在可选项里",
  themeSetting !== undefined &&
    themeOptions.includes(String(themeSetting.default)),
  `默认值 ${String(themeSetting?.default)}，可选项 ${themeOptions.join(" / ")}`,
);

const themeIds = [...consentThemeIds].sort();
const sortedOptions = [...themeOptions].sort();

ok(
  "可选项与 consent-theme 的主题 id 一一对应",
  themeIds.length === sortedOptions.length &&
    themeIds.every((id, index) => id === sortedOptions[index]),
  `主题 id ${themeIds.join(" / ")}，可选项 ${sortedOptions.join(" / ")}`,
);

ok("主题数量在两套以上", themeIds.length >= 2, `实际 ${themeIds.length}`);

ok(
  "每套主题都有中文标签",
  CONSENT_THEMES.every((theme) => theme.label.trim().length > 0),
);

section("二、结构差别");

const allThemes = CONSENT_THEMES.map((theme) => theme.id) as ConsentTheme[];

function distinctValues(pick: (theme: ConsentTheme) => string): {
  values: string[];
  distinct: boolean;
} {
  const values = allThemes.map((theme) => pick(theme));
  return { values, distinct: new Set(values).size === values.length };
}

for (const field of [
  "brandLayout",
  "scopeLayout",
  "button",
  "card",
  "heading",
  "spacing",
] as const) {
  const { values, distinct } = distinctValues(
    (theme) => consentThemeTokens(theme)[field],
  );

  ok(`${field} 三套主题两两不同`, distinct, `实际取值 ${values.join(" | ")}`);
}

section("三、取值链");

const realPage = sourceOf("src/app/identity/consent/page.tsx");
const previewPage = sourceOf(
  "src/app/dashboard/identity/preview/authorize/page.tsx",
);
const consentPreview = sourceOf(
  "src/components/dashboard/identity-consent-preview.tsx",
);
const themeModule = sourceOf("src/components/identity/consent-theme.ts");

ok("真同意页读得到源码", realPage.length > 0);
ok("预览页读得到源码", previewPage.length > 0);
ok("取值链模块读得到源码", themeModule.length > 0);

for (const key of CONSENT_APPEARANCE_KEYS) {
  ok(`真同意页不写键名字面量：${key}`, !realPage.includes(key));
}

for (const key of CONSENT_APPEARANCE_KEYS) {
  ok(`预览页不写键名字面量：${key}`, !previewPage.includes(key));
}

for (const key of CONSENT_APPEARANCE_KEYS) {
  ok(`取值链模块持有该键：${key}`, themeModule.includes(key));
}

ok(
  "真同意页用共享键清单与共享取值链",
  realPage.includes("CONSENT_APPEARANCE_KEYS") &&
    realPage.includes("resolveConsentAppearance("),
);
ok(
  "预览页用共享键清单与共享取值链",
  previewPage.includes("CONSENT_APPEARANCE_KEYS") &&
    previewPage.includes("resolveConsentAppearance("),
);

ok(
  "两页都把收窄后的站点图标传给组件",
  realPage.includes("logoUrl: view.logoUrl") &&
    previewPage.includes("logoUrl: view.logoUrl"),
);
ok("组件渲染授权应用图标", consentPreview.includes("client.logoUrl"));
ok(
  "组件在应用图标缺失时回落到站点图标",
  consentPreview.includes("client.logoUrl ? ("),
);

ok(
  "主题认不出时回落到现代简约",
  resolveAppearance({}).theme === "modern" &&
    resolveAppearance({ "identity.appearance.theme": "regression" }).theme ===
      "modern",
);
ok(
  "主题认得时原样收下",
  resolveAppearance({ "identity.appearance.theme": "anime" }).theme === "anime",
);
ok(
  "布局只认 split",
  resolveAppearance({}).layout === "centered" &&
    resolveAppearance({ "identity.appearance.layout": "split" }).layout ===
      "split",
);
ok(
  "显示标识缺省为真、显式假为假",
  resolveAppearance({}).showBranding === true &&
    resolveAppearance({ "identity.appearance.showBranding": false })
      .showBranding === false,
);
ok(
  "强调色接受 #rrggbb",
  resolveAppearance({ "identity.appearance.accentColor": "#a1b2c3" })
    .accentColor === "#a1b2c3",
);
ok(
  "强调色拒绝 javascript: 取值",
  resolveAppearance({
    "identity.appearance.accentColor": "javascript:alert(1)",
  }).accentColor === undefined,
);
ok(
  "站点图标接受站内路径与 http(s)",
  resolveAppearance({ "identity.branding.logoUrl": "/uploads/x.png" })
    .logoUrl === "/uploads/x.png" &&
    resolveAppearance({ "identity.branding.logoUrl": "https://x/y.png" })
      .logoUrl === "https://x/y.png",
);
ok(
  "站点图标拒绝 data: 与 javascript:",
  resolveAppearance({
    "identity.branding.logoUrl": "data:image/svg+xml;base64,AA",
  }).logoUrl === undefined &&
    resolveAppearance({ "identity.branding.logoUrl": "javascript:alert(1)" })
      .logoUrl === undefined,
);
ok(
  "背景图同样过形状判据",
  resolveAppearance({
    "identity.appearance.backgroundImage": "javascript:alert(1)",
  }).backgroundImage === undefined &&
    resolveAppearance({
      "identity.appearance.backgroundImage": "https://x/y.jpg",
    }).backgroundImage === "https://x/y.jpg",
);
ok(
  "页脚空串与纯空白视为未填",
  resolveAppearance({ "identity.appearance.footerNote": "   " }).footerNote ===
    undefined &&
    resolveAppearance({ "identity.appearance.footerNote": "写明" })
      .footerNote === "写明",
);

section("四、快速预览入口");

const sectionPage = sourceOf(
  "src/app/dashboard/settings/[group]/[section]/page.tsx",
);
const panel = sourceOf("src/components/identity/identity-appearance-panel.tsx");

ok("快速预览块读得到源码", panel.length > 0);

ok(
  "设置分区页为外观设计接上预览块",
  sectionPage.includes("identity-authorize"),
);

ok(
  "预览块入口指向固定路由",
  panel.includes("/dashboard/identity/preview/authorize") &&
    panel.includes('target="_blank"'),
);

ok(
  "固定预览页存在",
  sourceOf("src/app/dashboard/identity/preview/authorize/page.tsx").length > 0,
);

/*
  旧文档承诺过一个纯读的取数函数，而该函数在 src/ 里从未出现。文档已按实际实现订正，
  本断言防止有人再照着旧文档去实现一个并不需要的接口。
*/
const consumers = [realPage, previewPage, panel].join("\n");
ok(
  "无对 getAuthorizationPreviewData 的依赖",
  !consumers.includes("getAuthorizationPreviewData"),
);

console.log(`\n结果：${pass} 通过，${failures.length} 失败。`);

if (failures.length > 0) {
  console.log("\n失败项：");
  for (const failure of failures) {
    console.log(`  - ${failure}`);
  }
}

process.exit(failures.length === 0 ? 0 : 1);
