/**
 * 品牌色色卡与前景色的探针。
 *
 *   npx tsx scripts/probe-brand-colors.ts
 *
 * ── 不联网、不碰数据库 ──────────────────────────────────────────────────
 * `lib/settings/theme.ts` 是纯数据 + 纯函数（注册表要能被种子脚本、客户端组件、
 * 服务端页面三种运行时加载，所以它不能 import `server-only`）。毫秒级跑完。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  站主 2026-09-13 定的四条规矩，以及它们各自会怎么被写坏
 * ══════════════════════════════════════════════════════════════════════════
 *
 * 1. 色卡只有一行，是**七个预设 + 彩虹**。
 *    写坏的样子：多一个、少一个，或者把彩虹混进预设里当成一个颜色。
 *
 * 2. 点预设要**同时**写浅色与深色。
 *    写坏的样子：只写了浅色，深色还是上一个预设的 —— 于是「换个品牌色」之后
 *    深色模式下还是旧颜色，而设置页显示的是新预设。
 *
 * 3. 只有「彩虹」才展开取色器。
 *    写坏的样子：预设状态下也展开，用户以为还得再调一遍。
 *
 * 4. 「同调品牌色」在深色取色器**上方**，开了就**隐藏**（不是变灰）深色取色器。
 *
 * 5. 前景色的三个模式只作用于**品牌色**；语义色的前景仍然自动。
 *    写坏的样子：`foregroundFor` 被顺手用到语义色那个循环里，于是站主把品牌色前景
 *    设成白色之后，绿灯上的字也一起变白 —— 那是一处他没要求、也想不到去查的变化。
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";

import {
  BRAND_PRESETS,
  BRAND_SWATCHES,
  DEFAULT_THEME,
  FOREGROUND_MODES,
  RAINBOW_ID,
  SEMANTIC_TOKENS,
  foregroundFor,
  isForegroundMode,
  presetForBrand,
  themeCss,
} from "@/lib/settings/theme";

/* -------------------------------------------------------------------------- */
/* 断言                                                                        */
/* -------------------------------------------------------------------------- */

let passed = 0;
const failures: string[] = [];

function check(label: string, condition: boolean, detail = "") {
  if (condition) {
    passed += 1;
    console.log(`  ✓ ${label}`);
  } else {
    failures.push(`${label}${detail ? ` — ${detail}` : ""}`);
    console.log(`  ✗ ${label}${detail ? ` — ${detail}` : ""}`);
  }
}

function section(title: string) {
  console.log(`\n${title}`);
}

const ROOT = join(import.meta.dirname, "..");

/* -------------------------------------------------------------------------- */
/* A. 色卡那一行                                                                */
/* -------------------------------------------------------------------------- */

section("A. 色卡：七个预设 + 彩虹");

{
  const presets = BRAND_SWATCHES.filter((s) => s.kind === "preset");

  check(
    "色卡上是七个预设",
    presets.length === 7,
    `实际 ${presets.length} 个：${presets.map((s) => s.label).join("、")}`,
  );

  check(
    "外加一格彩虹",
    BRAND_SWATCHES.filter((s) => s.kind === "custom").length === 1,
  );

  check(
    "彩虹就是最后一个",
    BRAND_SWATCHES[BRAND_SWATCHES.length - 1]?.id === RAINBOW_ID,
  );

  const ids = BRAND_SWATCHES.map((s) => s.id);
  check("id 互不重复", new Set(ids).size === ids.length);

  check(
    "站主要的那七个色相都在",
    ["黑白", "蓝", "紫", "粉", "红", "橙", "绿"].every((label) =>
      BRAND_SWATCHES.some((s) => s.label === label),
    ),
    `实际：${BRAND_SWATCHES.map((s) => s.label).join("、")}`,
  );

  /*
    ⚠️ 预设是**一对**颜色，不是一个。浅色与深色相同的话，「同时写两个值」这条规矩
    就退化成「写一个值」了 —— 而那正是它要防的事（换个预设，深色模式下没变）。
    「黑白」是这一条唯一的例外吗？不是：它浅色近黑、深色近白，本来就不同。
  */
  const same = BRAND_PRESETS.filter(
    (p) => p.light.toLowerCase() === p.dark.toLowerCase(),
  );

  check(
    "每个预设的浅色与深色确实不同（否则它其实只定义了一个值）",
    same.length === 0,
    same.map((p) => p.label).join("、"),
  );

  // 深色态应当比浅色态亮 —— 压在近黑背景上才读得出来。
  const darker = BRAND_PRESETS.filter(
    (p) => luminance(p.dark) < luminance(p.light),
  );

  check(
    "每个预设的深色态都不比浅色态暗",
    darker.length === 0,
    darker.map((p) => `${p.label}(${p.light} → ${p.dark})`).join("、"),
  );
}

/* -------------------------------------------------------------------------- */
/* B. 选中哪一格                                                                */
/* -------------------------------------------------------------------------- */

section("B. presetForBrand：浅色与深色都要匹配");

{
  const blue = BRAND_PRESETS.find((p) => p.id === "blue")!;

  check(
    "两个值都对得上 → 选中那个预设",
    presetForBrand(blue.light, blue.dark)?.id === "blue",
  );

  check(
    "大小写不影响判定",
    presetForBrand(blue.light.toUpperCase(), blue.dark.toUpperCase())?.id ===
      "blue",
  );

  /*
    ⚠️ 这一条是**核心**。只比浅色的话，用户单独调过深色之后，色卡会仍然把那个预设
    标成选中 —— 界面在说「你现在用的是蓝」，而深色模式下用的根本不是蓝。
  */
  check(
    "浅色对上、深色对不上 → 不选中（返回 null，界面显示彩虹）",
    presetForBrand(blue.light, "#123456") === null,
  );

  check(
    "深色对上、浅色对不上 → 不选中",
    presetForBrand("#123456", blue.dark) === null,
  );

  check(
    "完全自定义 → 不选中",
    presetForBrand("#123456", "#654321") === null,
  );
}

/* -------------------------------------------------------------------------- */
/* C. 前景色                                                                    */
/* -------------------------------------------------------------------------- */

section("C. 前景色：三个模式");

{
  check(
    "「自动」按背景亮度选用黑字或白字",
    foregroundFor("#1c1c1e", "auto") === foregroundFor("#1c1c1e", "light") &&
      foregroundFor("#f2f2f7", "auto") === foregroundFor("#f2f2f7", "dark"),
    `深底 → ${foregroundFor("#1c1c1e", "auto")}，浅底 → ${foregroundFor("#f2f2f7", "auto")}`,
  );

  check(
    "「浅色」恒为白",
    foregroundFor("#ffffff", "light") === "#ffffff" &&
      foregroundFor("#000000", "light") === "#ffffff",
  );

  check(
    "「深色」恒为黑",
    foregroundFor("#ffffff", "dark") === "#0a0a0a" &&
      foregroundFor("#000000", "dark") === "#0a0a0a",
  );

  check(
    "三个模式都登记了（少一个界面上就成了三选二）",
    FOREGROUND_MODES.length === 3 &&
      ["auto", "light", "dark"].every((v) =>
        FOREGROUND_MODES.some((m) => m.value === v),
      ),
  );

  check(
    "每个模式都有说明文字（单选组靠它分辨）",
    FOREGROUND_MODES.every((m) => m.description.trim().length > 0),
  );

  check(
    "认不出的值一律当「自动」",
    !isForegroundMode("DARK") &&
      !isForegroundMode("") &&
      !isForegroundMode(undefined) &&
      !isForegroundMode(3) &&
      isForegroundMode("dark"),
  );
}

/* -------------------------------------------------------------------------- */
/* D. 生成的 CSS                                                                */
/* -------------------------------------------------------------------------- */

section("D. themeCss 真的按模式换前景，且不碰语义色");

{
  const css = themeCss({
    ...DEFAULT_THEME,
    brandLight: "#1c1c1e",
    brandDark: "#f2f2f7",
    foregroundLight: "light",
    foregroundDark: "dark",
  });

  check(
    "浅色块里品牌前景被指定成了白",
    /:root:root\{[^}]*--primary-foreground:#ffffff/.test(css),
  );

  check(
    "深色块里品牌前景被指定成了黑",
    /\.dark\.dark\{[^}]*--primary-foreground:#0a0a0a/.test(css),
  );

  check(
    "侧边栏那一个跟着一起变（它也是品牌色作背景）",
    /:root:root\{[^}]*--sidebar-primary-foreground:#ffffff/.test(css),
  );

  /*
    ⚠️ 这一条防的是「顺手把 foregroundFor 用到语义色循环里」。
    语义色那六个前景必须**仍然**由自动判断决定 —— 站主只要求管品牌色。

    判据不是「值等于什么」，而是「换一个前景模式，语义色那部分**不变**」。
  */
  const other = themeCss({
    ...DEFAULT_THEME,
    brandLight: "#1c1c1e",
    brandDark: "#f2f2f7",
    foregroundLight: "dark",
    foregroundDark: "light",
  });

  const semanticPart = (text: string) =>
    text
      .split(";")
      .filter((decl) =>
        SEMANTIC_TOKENS.some(({ token }) => decl.includes(`--${token}-foreground`)),
      )
      .join(";");

  /*
    ⚠️ 先确认**取到了东西**再比 —— 上面那条断言如果两边都取到空串，它照样是绿的。
    「永远通过」的检查比没有检查更坏：它让人以为这件事被看着。
  */
  /*
    ⚠️ 期望是 **6 × 2 = 12**，不是 6 —— `themeCss` 输出两个块（`:root:root` 浅色、
    `.dark.dark` 深色），每个语义色的前景在两边各声明一次。

    （这一条的第一版把期望写成了 6，被这个防空转断言当场抓出来。它存在的意义正是
    这个：写明「应该取到几条」，而不是等它绿。）
  */
  const expectedSemanticDecls = SEMANTIC_TOKENS.length * 2;

  check(
    "（防空转）确实取到了语义色的前景声明",
    semanticPart(css).split(";").filter(Boolean).length ===
      expectedSemanticDecls,
    `取到 ${semanticPart(css).split(";").filter(Boolean).length} 条，应为 ${expectedSemanticDecls} 条`,
  );

  check(
    "改前景模式，语义色的前景一个都没动",
    semanticPart(css) === semanticPart(other),
    `改前 ${semanticPart(css).slice(0, 80)}… / 改后 ${semanticPart(other).slice(0, 80)}…`,
  );

  check(
    "「自动」模式生成的仍是阈值 0.5 那套结果",
    themeCss({ ...DEFAULT_THEME, foregroundLight: "auto" }).includes(
      `--primary-foreground:${foregroundFor(DEFAULT_THEME.brandLight, "auto")}`,
    ),
  );
}

/* -------------------------------------------------------------------------- */
/* E. 两处界面共用一个组件                                                       */
/* -------------------------------------------------------------------------- */

section("E. OOBE 与后台不许各写一份色卡");

{
  const read = (rel: string) => readFileSync(join(ROOT, rel), "utf8");

  const oobe = read("src/components/setup/oobe-wizard.tsx");

  check(
    "OOBE 第 13 步用的是共用色卡组件",
    oobe.includes("<BrandColorPicker"),
  );

  check(
    "OOBE 里已经没有自己那份 ColorRow 了",
    !oobe.includes("function ColorRow("),
    "还在的话说明两处会各自漂移",
  );

  check(
    "OOBE 第 12 步的索引开关用的是 Switch",
    /id="oobe-indexable"[\s\S]{0,80}<Switch/.test(oobe) ||
      (oobe.includes("oobe-indexable") && oobe.includes("<Switch")),
  );

  const panel = read("src/components/dashboard/colors-panel.tsx");
  check(
    "后台色彩页用的也是同一个组件",
    panel.includes("<BrandColorPicker"),
  );

  /*
    ⚠️ 反过来也要查：色卡那四条规矩**不许**在这两个文件里再实现一遍。
    判据是它们不自己渲染预设色块 —— 一旦有人复制粘贴，这里多出一个 conic-gradient
    或者一段 BRAND_PRESETS.map，就说明分叉开始了。
  */
  for (const [name, source] of [
    ["oobe-wizard", oobe],
    ["colors-panel", panel],
  ] as const) {
    check(
      `${name} 没有自己重画色卡`,
      !source.includes("BRAND_SWATCHES") && !source.includes("BRAND_PRESETS"),
    );
  }

  check(
    "色卡那一行的定义只有一处（theme.ts 的 BRAND_SWATCHES）",
    read("src/lib/settings/theme.ts").includes("export const BRAND_SWATCHES"),
  );
}

/* -------------------------------------------------------------------------- */

console.log(
  failures.length === 0
    ? `\n全部通过（${passed} 条）\n`
    : `\n${passed} 条通过，${failures.length} 条失败：\n${failures.map((f) => `  ✗ ${f}`).join("\n")}\n`,
);

process.exit(failures.length === 0 ? 0 : 1);

/* -------------------------------------------------------------------------- */

/** WCAG 相对亮度。只在本探针里用来判断「深色态是不是更亮」。 */
function luminance(hex: string): number {
  const channels = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });

  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}
