/**
 * 非媒体文件的呈现规则：档位名与调色板 token 对不对得上。
 *
 *   npx tsx scripts/probe-file-appearance.ts
 *
 * 纯逻辑加一次读文件，不连库。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么需要它：这一类漂移**不会报错**，只会让图标没有颜色
 * ══════════════════════════════════════════════════════════════════════════
 * `lib/file-appearance.ts` 返回的是档位名（`"red"`），而真正让它变成颜色的是两处
 * 别处的东西：
 *
 *   `globals.css` 里的 `--palette-red`（深浅两套值）
 *   Tailwind 由 `@theme` 生成的 `text-palette-red`
 *
 * 档位名写错了任一处，结果都不是报错而是**那一类的图标没有颜色** —— 而「没有颜色」
 * 在一屏文件里看起来只是「这一格不太一样」，不会有人去查。
 *
 * ⚠️ 还有一条更隐蔽的：`fileColorClass()` 里的类名**必须是完整的字面量**，
 * 不能拼字符串。Tailwind 的静态分析只认源码里出现过的完整类名，拼出来的那些不会
 * 进产物 —— 同样没有报错，同样只是没有颜色。所以下面有一条断言专门数那张表的条目。
 */

import { readFileSync } from "node:fs";

import {
  fileAppearance,
  fileBadgeText,
  fileColorClass,
  type FileColor,
  type FileGlyph,
} from "../src/lib/file-appearance";

let pass = 0;
let fail = 0;

function ok(label: string, condition: boolean, detail = ""): void {
  if (condition) {
    pass += 1;
    console.log(`  ✓ ${label}`);
    return;
  }

  fail += 1;
  console.log(`  ✗ ${label}${detail === "" ? "" : `  ← ${detail}`}`);
}

/* -------------------------------------------------------------------------- */
/* 档位名与 globals.css 对得上                                                  */
/* -------------------------------------------------------------------------- */

const css = readFileSync("src/app/globals.css", "utf8");

/**
 * `globals.css` 里定义过的所有 `--palette-*`。
 *
 * ⚠️ 取的是**定义**（`--palette-x:` 后面跟着值），不是引用。
 * `@theme` 那一段里有一批 `--color-palette-red: var(--palette-red)`，它们是引用
 * 而不是定义 —— 把那些也算进来的话，一个只写了引用、忘了写值的档位会被误判成
 * 「存在」，而它在页面上解析出来是空的。
 */
const DEFINED = new Set(
  [...css.matchAll(/^\s*--palette-([a-z]+):\s*(?!var\()/gm)].map(
    (match) => match[1],
  ),
);

ok(
  "从 globals.css 读到了调色板的定义（读不到的话下面几条全是假通过）",
  DEFINED.size >= 12,
  `${DEFINED.size} 个`,
);

/* 把档位名从源码里数出来，而不是手抄一份 —— 手抄的那份迟早与实现分家。 */
const source = readFileSync("src/lib/file-appearance.ts", "utf8");
const colorBlock = /export type FileColor =([\s\S]*?);/.exec(source)?.[1] ?? "";
const colors = [...colorBlock.matchAll(/"([a-z]+)"/g)].map((match) => match[1]);

ok("从源码里读到了档位名清单", colors.length >= 12, `${colors.length} 个`);

for (const color of colors) {
  ok(
    `档位 ${color} 在 globals.css 里有定义`,
    DEFINED.has(color),
    [...DEFINED].join(","),
  );
}

/* -------------------------------------------------------------------------- */
/* 每个档位都有一支类名                                                          */
/* -------------------------------------------------------------------------- */

const classBlock = /const COLOR_CLASS: Record<FileColor, string> = \{([\s\S]*?)\n\};/.exec(
  source,
)?.[1] ?? "";
const classEntries = [...classBlock.matchAll(/([a-z]+):\s*"([^"]+)"/g)];

ok(
  "类名表的条目数与档位名一样多（少一支的症状是那一类没有颜色）",
  classEntries.length === colors.length,
  `${classEntries.length} 对 ${colors.length}`,
);
ok(
  "每一个类名都是完整的字面量，不是拼出来的",
  classEntries.every(([, , value]) => /^text-palette-[a-z]+$/.test(value)),
  classEntries.map(([, , value]) => value).join(","),
);

/* 每个档位真的能取到一个类，而且互不相同。 */
{
  const produced = colors.map((color) => fileColorClass(color as FileColor));

  ok(
    "每个档位取到的类名互不相同（有重复说明复制粘贴时改漏了）",
    new Set(produced).size === produced.length,
    produced.join(","),
  );
}

/* -------------------------------------------------------------------------- */
/* 查表本身                                                                     */
/* -------------------------------------------------------------------------- */

const CASES: readonly (readonly [string, FileGlyph])[] = [
  ["a.zip", "archive"],
  ["报告.rar", "archive"],
  ["包.tar.gz", "archive"],
  ["manual.pdf", "pdf"],
  ["paper.docx", "document"],
  ["账单.xlsx", "sheet"],
  ["slides.pptx", "slides"],
  ["notes.md", "document"],
  ["song.flac", "audio"],
  ["clip.mp4", "video"],
  ["cover.png", "image"],
  ["mockup.fig", "design"],
  ["app.dmg", "package"],
  ["config.yaml", "code"],
];

for (const [filename, glyph] of CASES) {
  ok(
    `${filename} 归到 ${glyph}`,
    fileAppearance(filename).glyph === glyph,
    fileAppearance(filename).glyph,
  );
}

ok(
  "认不出的扩展名有一个确定的兜底，不是 undefined",
  fileAppearance("something.qqq").glyph === "generic" &&
    typeof fileAppearance("something.qqq").color === "string",
  JSON.stringify(fileAppearance("something.qqq")),
);

/*
  ⚠️ 扩展名取的是**最后一个点**后面那一段。

  `包.tar.gz` 得到 `gz` 而不是 `tar.gz` —— 而 `gz` 归压缩包，所以结果一样。
  这一条钉的是**取法**，免得哪天有人改成「第一个点之后」而让 `报告.v2.docx`
  被判成压缩包。
*/
ok(
  "带多个点的文件名取最后一段（报告.v2.docx 仍是文档）",
  fileAppearance("报告.v2.docx").glyph === "document",
  fileAppearance("报告.v2.docx").glyph,
);
ok(
  "大写扩展名同样认得出",
  fileAppearance("READ.ME.TXT").glyph === "document",
  fileAppearance("READ.ME.TXT").glyph,
);

/* 徽标文字 */
ok("徽标文字大写", fileBadgeText("a.zip") === "ZIP", fileBadgeText("a.zip"));
ok(
  "过长的扩展名被截到四个字符（否则那一格会被撑开）",
  fileBadgeText("a.keynote").length === 4,
  fileBadgeText("a.keynote"),
);
ok("没有扩展名时不会崩", fileBadgeText("README") === "README".slice(0, 4));

console.log("");

if (fail > 0) {
  console.log(`失败 ${fail}，通过 ${pass}`);
  process.exit(1);
}

console.log(`全部通过（${pass} 条）`);
