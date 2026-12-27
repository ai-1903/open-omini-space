/**
 * 空编辑器里，提示浮层与首行光标必须落在同一个点上，主按钮文案必须随状态变。
 *
 * 用户点名过一次（「修了好几回」）：空编辑器里的提示在光标上方十几像素。同类缺陷
 * 每次修都可能再偏，因为浮层的几何由三个来源拼出来 —— 内容区的内边距、段落主题的
 * 外边距与行高、父级容器的横向内边距。任一处改了而浮层没跟，症状都只是差十几个
 * 像素：不报错、构建照过。
 *
 * 所以断言不写死数字：期望值从两侧的类名现算，改任一侧都会红。
 *
 * 判据一（几何同源）
 *   1. 浮层顶端档位 = 内容区 `py` 档位 + 段落 `my` 档位
 *   2. 浮层行高档位 = 段落主题的 `leading` 档位
 *   3. 浮层字号 = 内容区的字号
 *   4. 浮层左右档位 = 父级容器的 `px` 档位（含 sm 断点）
 *
 * 判据二（主按钮文案）
 *   5. 文章编辑器主按钮在草稿态写「发布」、发布态写「保存并更新」，且不再出现单独的
 *      「保存」；草稿态的次按钮写「保存草稿」，旧文案「发布文章」不再出现。
 *
 * 判据三（新建即落库）
 *   6. `dashboard/editor/new` 在渲染期间创建草稿并换到编辑器地址。文本级断言：能看清
 *      入口是否被改回「先渲染空编辑器、保存时才创建」，但证明不了数据库里真的多了一行；
 *      要证明得连库或起服务，属于白盒验收的范围。
 *
 * 判据四（写库入口的预取）
 *   7. 指向两个写库入口的每一个 Link 都带 `prefetch={false}`，侧边栏条目声明并读取
 *      `noPrefetch`。Next 的 Link 进入视口就预取，而两个入口在渲染期间写库，
 *      用户没点也会多一行草稿。文本级断言：新增一处入口链接而未停用预取，7 会红。
 *
 * 判红方式（照做一次即可）
 *   把 `editor-theme.ts` 的 paragraph 改成 `my-5 leading-8`，1 与 2 必须红；
 *   把浮层的 `top-8` 改回 `top-4`，1 必须红；
 *   把主按钮文案改回 `"保存"`，5 必须红；
 *   把 `dashboard/editor/new` 改回只渲染空编辑器，6 必须红；
 *   去掉任意一个入口 Link 的 `prefetch={false}`，7 必须红。
 *
 * 只读源码文本，不改行为、不连库，任何环境都能执行。
 * 边界：像素级观感（字体渲染、缩放、滚动条）不在本探针内断言，写未验，交管理员看图。
 */
import { readFileSync, readdirSync } from "node:fs";

import { CONTENT_EDITOR_THEME as THEME } from "@/components/editor/editor-theme";

const EDITOR_FILE = "src/components/editor/rich-text-editor.tsx";
const ARTICLE_FILE = "src/components/editor/article-editor.tsx";
const NEW_PAGE_FILE = "src/app/dashboard/editor/new/page.tsx";

let total = 0;
let bad = 0;

function check(label: string, pass: boolean, detail = "") {
  total += 1;
  if (!pass) bad += 1;
  console.log(`  ${pass ? "✓" : "✗"} ${label}${pass || detail === "" ? "" : `  ${detail}`}`);
}

/** 读一份源码。读不到是前置条件不满足，不是断言失败。 */
function source(file: string): string {
  try {
    return readFileSync(file, "utf8");
  } catch (error) {
    console.error(`[前置条件不满足] 读不到 ${file}：${(error as Error).message}`);
    console.error("退出码 2（未执行）。");
    process.exit(2);
  }
}

/** 含全部指定词的 className 字面量，按词拆开；找不到返回 null。 */
function classString(text: string, ...tokens: string[]): string[] | null {
  for (const match of text.matchAll(/"([^"\n]*)"/g)) {
    const words = match[1].split(/\s+/).filter(Boolean);

    if (tokens.every((token) => words.includes(token))) return words;
  }

  return null;
}

/** `py-4` 取出 `4`；无该前缀时返回 null。 */
function spacing(words: string[], prefix: string): string | null {
  const token = words.find((item) => item.startsWith(`${prefix}-`));

  return token ? token.slice(prefix.length + 1) : null;
}

/** 第一条命中的类名；无命中时返回 null。 */
function firstMatching(words: string[], pattern: RegExp): string | null {
  return words.find((item) => pattern.test(item)) ?? null;
}

/** 含 marker 的 `<Button …>…</Button>` 片段；找不到返回 null。 */
function buttonBlock(text: string, marker: string): string | null {
  const at = text.indexOf(marker);
  if (at < 0) return null;

  const open = text.lastIndexOf("<Button", at);
  const close = text.indexOf("</Button>", at);
  if (open < 0 || close < 0) return null;

  return text.slice(open, close);
}

function at(words: string[], token: string | null): string {
  if (token === null) return "缺";

  return words.includes(token) ? token : `实际 ${words.filter((item) => item.startsWith(token.split("-")[0])).join(" / ") || "无"}`;
}

/* 一、浮层与首行的几何 */

console.log("一、浮层与首行的几何");

const editorSource = source(EDITOR_FILE);

const contentWords = classString(editorSource, "overflow-y-auto");
const placeholderWords = classString(editorSource, "pointer-events-none", "absolute");
const parentWords = classString(editorSource, "relative", "px-4");
const paragraphWords = (THEME.paragraph ?? "").split(/\s+/).filter(Boolean);

if (contentWords === null || placeholderWords === null || parentWords === null) {
  check(
    "读得到内容区 / 浮层 / 父级三处 className",
    false,
    `${contentWords === null ? "内容区 " : ""}${placeholderWords === null ? "浮层 " : ""}${parentWords === null ? "父级" : ""}`,
  );
} else {
  const padY = spacing(contentWords, "py");
  const marginY = spacing(paragraphWords, "my");
  const leading = firstMatching(paragraphWords, /^leading-.+$/);
  const contentSize = firstMatching(contentWords, /^text-\[[^\]]+\]$/);
  const padX = spacing(parentWords, "px");
  const padXSm = spacing(parentWords, "sm:px");

  const top =
    padY !== null && marginY !== null && Number.isFinite(Number(padY)) && Number.isFinite(Number(marginY))
      ? `top-${Number(padY) + Number(marginY)}`
      : null;

  check(
    `浮层顶端 = 内容区 py-${padY} + 段落 my-${marginY}`,
    top !== null && placeholderWords.includes(top),
    `期望 ${top ?? "算不出"}，${at(placeholderWords, top)}`,
  );

  check(
    `浮层行高与段落同值（${leading ?? "段落缺 leading"}）`,
    leading !== null && placeholderWords.includes(leading),
    `期望 ${leading ?? "无"}，${at(placeholderWords, leading)}`,
  );

  check(
    `浮层字号与内容区同值（${contentSize ?? "内容区缺字号"}）`,
    contentSize !== null && placeholderWords.includes(contentSize),
    `期望 ${contentSize ?? "无"}，${at(placeholderWords, contentSize)}`,
  );

  check(
    `浮层左对齐父级 px-${padX}`,
    padX !== null && placeholderWords.includes(`left-${padX}`),
    `期望 left-${padX ?? "?"}，${at(placeholderWords, padX === null ? null : `left-${padX}`)}`,
  );

  check(
    `浮层左对齐父级 sm:px-${padXSm}`,
    padXSm !== null && placeholderWords.includes(`sm:left-${padXSm}`),
    `期望 sm:left-${padXSm ?? "?"}，${at(placeholderWords, padXSm === null ? null : `sm:left-${padXSm}`)}`,
  );
}

/* 二、主按钮与次按钮的文案 */

console.log("\n二、主按钮与次按钮的文案");

const articleSource = source(ARTICLE_FILE);

const primary = buttonBlock(articleSource, 'saveEverything("published")');
const secondary = buttonBlock(articleSource, 'saveEverything("draft")');

check("找得到主按钮（按 published 提交）", primary !== null);
check("找得到草稿态次按钮（按 draft 提交）", secondary !== null);

if (primary !== null) {
  check("主按钮草稿态文案为「发布」", primary.includes('"发布"'));
  check("主按钮发布态文案为「保存并更新」", primary.includes('"保存并更新"'));
  check(
    "主按钮不再出现单独的「保存」",
    !/"保存"/.test(primary),
    primary.replace(/\s+/g, " ").slice(0, 90),
  );
}

if (secondary !== null) {
  check("草稿态次按钮文案为「保存草稿」", secondary.includes('"保存草稿"'));
  check("草稿态次按钮不再写「发布文章」", !secondary.includes("发布文章"));
}

/*
  「发布文章」不再做全文检查：注释里引用旧文案说明历史是正常的。判据收在次按钮的
  代码段里，管的是界面上写什么，而不是文件里出现过哪些字。
*/

/* 三、新建入口先落库 */

console.log("\n三、新建入口先落库");

const newPage = source(NEW_PAGE_FILE);

check("新建页创建草稿", newPage.includes("createArticle(") && newPage.includes('status: "draft"'));
check(
  "新建页换到编辑器地址",
  newPage.includes("redirect(`/dashboard/editor/"),
  "找不到 redirect(`/dashboard/editor/…`)",
);
check(
  "创建失败仍有回退路径",
  newPage.includes("article={null}"),
  "找不到 article={null}",
);

/*
  文本级：回退路径要真的通电，编辑器一侧得留着「无 id 即创建」的分支。
  端到端走一遍（让创建真的失败、再退回空编辑器保存）需要浏览器与一次人为故障，
  本探针给不了，交付说明里标未验。
*/
check(
  "回退路径保存时仍会创建",
  articleSource.includes("createArticleAction(") && articleSource.includes("if (articleId === null)"),
);

/* 四、写库入口的预取 */

console.log("\n四、写库入口的预取");

/** 渲染期间写库的两个入口。见 `lib/nav.ts` 的 `NavLink.noPrefetch`。 */
const WRITE_ON_RENDER = ["/dashboard/editor/new", "/dashboard/essays/new"];

const navSource = source("src/lib/nav.ts");
const sidebarSource = source("src/components/dashboard/sidebar-nav.tsx");

/** 指向写库入口的每一条 Link 标签。文本级扫描：跨文件的入口链接都要被看到。 */
function entryLinks(): { file: string; tag: string }[] {
  const found: { file: string; tag: string }[] = [];

  for (const name of readdirSync("src", { recursive: true, encoding: "utf8" })) {
    if (!/\.tsx?$/.test(name)) continue;

    const file = `src/${name}`;
    const text = readFileSync(file, "utf8");
    if (!WRITE_ON_RENDER.some((href) => text.includes(`"${href}"`))) continue;

    for (const match of text.matchAll(/<Link\b[^>]*>/g)) {
      if (WRITE_ON_RENDER.some((href) => match[0].includes(`"${href}"`))) {
        found.push({ file, tag: match[0].replace(/\s+/g, " ") });
      }
    }
  }

  return found;
}

const entryLinkList = entryLinks();

check(`扫到写库入口的 Link（${entryLinkList.length} 个）`, entryLinkList.length >= 4, `只扫到 ${entryLinkList.length} 个`);

for (const entry of entryLinkList) {
  check(`${entry.file} 的入口停用预取`, entry.tag.includes("prefetch={false}"), entry.tag.slice(0, 90));
}

check(
  "侧边栏两条入口都声明 noPrefetch",
  WRITE_ON_RENDER.every((href) =>
    new RegExp(`"${href}"[\\s\\S]{0,220}?noPrefetch: true`).test(navSource),
  ),
);

check("侧边栏渲染时读 noPrefetch", sidebarSource.includes("link.noPrefetch"));

console.log(`\n共 ${total} 项断言，${bad} 项不过。\n`);

if (bad > 0) process.exitCode = 1;
