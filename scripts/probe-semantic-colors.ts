/**
 * 语义色的探针：六个角色、两处默认值、两张语气映射表。
 *
 *   npx tsx scripts/probe-semantic-colors.ts
 *
 * ── 它不联网、不碰数据库、不写任何东西 ──────────────────────────────────
 * 读的是几个**纯数据**来源（`theme.ts` 的 `SEMANTIC_TOKENS`、`globals.css` 的静态
 * 兜底、三张 tone→颜色表），所以毫秒级跑完，不需要 `NODE_OPTIONS=--conditions=react-server`。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它真正想抓住的四类错 —— 每一类都真实发生过（2026-09-13）
 * ══════════════════════════════════════════════════════════════════════════
 *
 * 1. **两个「默认值」互相不一致**。语义色有两份副本：`globals.css` 里那份是「读不到
 *    设置时」的兜底，`theme.ts` 里那份是首次安装写进设置的值。当时 `--important`
 *    一份是蓝一份是紫、`--note` 一份是灰一份是蓝。症状是首屏与设置页配色不同，
 *    只在数据库读失败的那一瞬间出现 —— 不钉住就永远查不出来。
 *
 * 2. **色相与名字对不上**。`--warning` 是黄、`--caution` 是红，这是这个体系里最要紧的
 *    一条区分。早先文章 Banner 把 `warning` 指到了 `--caution` 上，于是「警告」和
 *    「危险」在页面上都是红的 —— 读者分不出「该留意」与「别按下去」。
 *
 * 3. **几张表各写各的**。`article-banner.tsx`、`age-mask.tsx`、`feedback/toast.tsx` 是
 *    同一份映射的三份拷贝，它们**一起错**过，而 Toast 那份还另立了一套写死的颜色
 *    （`emerald-600`、`destructive`），根本不受「外观 → 色彩」控制。
 *    所以这里比对的是「几份是否说同一件事」，而不只是「每份是否自洽」——
 *    自洽而彼此不同的几份照样是坏的。
 *
 * 4. **`--secondary` 被语义色覆盖**。token 一旦叫 `secondary`，就会盖掉 shadcn 的中性
 *    面板色，全站次级按钮底色跟着变。这是一条**命名**约束，用类型拦不住，只能在这里钉。
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";

import { SEMANTIC_TOKENS } from "@/lib/settings/theme";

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

function read(relative: string): string {
  return readFileSync(join(ROOT, relative), "utf8");
}

/* -------------------------------------------------------------------------- */
/* 期望                                                                        */
/* -------------------------------------------------------------------------- */

/**
 * GitHub 的提示框配色 —— 站主 2026-09-13 明确要求保留。
 *
 * ⚠️ 这不是「参考值」，是**判据**。改这里等于改默认配色，那是一个产品决定，
 * 不该由顺手调色顺手带过去。
 */
const GITHUB_LIGHT: Record<string, string> = {
  note: "#0969da",
  success: "#1a7f37",
  warning: "#9a6700",
  caution: "#cf222e",
  important: "#8250df",
  neutral: "#656d76",
};

const GITHUB_DARK: Record<string, string> = {
  note: "#4493f8",
  success: "#3fb950",
  warning: "#d29922",
  caution: "#f85149",
  important: "#a371f7",
  neutral: "#8b949e",
};

/** 每个语气**必须**指向哪个变量。黄/红之分就在这里。 */
const EXPECTED_TONE: Record<string, string> = {
  note: "note",
  info: "note",
  success: "success",
  tip: "success",
  warning: "warning",
  caution: "caution",
  danger: "caution",
  error: "caution",
  important: "important",
  neutral: "neutral",
};

/* -------------------------------------------------------------------------- */
/* 解析                                                                        */
/* -------------------------------------------------------------------------- */

/**
 * 从源码里抠出一张 tone 映射表。
 *
 * ⚠️ 为什么是读源码而不是 import：这两个文件是 `"use client"` 组件，import 它们要把
 * React 与一堆浏览器边界拖进这个脚本。而这里要验证的恰恰是**源码里写了什么**，
 * 读文本反而更直接。
 */
function parseToneMap(
  source: string,
  constName: string,
): Record<string, string> {
  const start = source.indexOf(`const ${constName}`);

  if (start === -1) {
    throw new Error(`在源码里找不到 \`const ${constName}\`。`);
  }

  const open = source.indexOf("{", start);
  const close = source.indexOf("};", open);

  if (open === -1 || close === -1) {
    throw new Error(`${constName} 的对象字面量不完整。`);
  }

  const body = source.slice(open + 1, close);
  const map: Record<string, string> = {};

  for (const match of body.matchAll(/(\w+)\s*:\s*"var\(--([\w-]+)\)"/g)) {
    map[match[1]] = match[2];
  }

  return map;
}

/**
 * 从源码里抠出一张「语气 → Tailwind 语义色类名」的表（Toast 那张）。
 *
 * 形状与另外两张不同：值是 `border-l-note` / `text-note` 这样的类名，而不是
 * `var(--note)`。所以单独一个解析器，但**判定用的是同一套 `EXPECTED_TONE`** ——
 * 这正是重点：三张表必须说同一个故事。
 *
 * ⚠️ 用花括号配平而不是正则去抓整个块：这张表的值是嵌套对象，正则要么漏要么贪。
 * 配平只依赖 `{` `}` 成对，格式化怎么改都不会失效。
 */
function parseTailwindToneMap(
  source: string,
  constName: string,
): Record<string, string> {
  const start = source.indexOf(`const ${constName}`);

  if (start === -1) throw new Error(`在源码里找不到 \`const ${constName}\`。`);

  /*
    ⚠️ 从 `=` 之后开始找 `{`，**不能**直接从 const 名后面找。
    这张表的类型标注是 `Record<ToastVariant, { icon: … }>` —— 它自己带一对花括号，
    先撞上的是那一对，配平会立刻闭合，抠出来的 body 是类型而不是值，
    结果是「解析到 0 条」而代码其实没问题。
  */
  const equals = source.indexOf("=", start);
  if (equals === -1) throw new Error(`${constName} 后面没有赋值。`);

  const open = source.indexOf("{", equals);
  if (open === -1) throw new Error(`${constName} 后面没有对象字面量。`);

  let depth = 0;
  let close = -1;

  for (let i = open; i < source.length; i += 1) {
    if (source[i] === "{") depth += 1;
    else if (source[i] === "}") {
      depth -= 1;
      if (depth === 0) {
        close = i;
        break;
      }
    }
  }

  if (close === -1) throw new Error(`${constName} 的花括号没有闭合。`);

  const body = source.slice(open + 1, close);
  const map: Record<string, string> = {};

  for (const match of body.matchAll(
    /(\w+)\s*:\s*\{[^}]*?accent:\s*"border-l-([\w-]+)"/g,
  )) {
    map[match[1]] = match[2];
  }

  return map;
}

/** 从一段 CSS 里抠出 `--name: #hex;` 形式的变量。 */
function parseCssColours(css: string): Record<string, string> {
  const map: Record<string, string> = {};

  for (const match of css.matchAll(/--([\w-]+):\s*(#[0-9a-fA-F]{3,8})\s*;/g)) {
    map[match[1]] = match[2].toLowerCase();
  }

  return map;
}

/**
 * 每张表**必须覆盖**的语气 —— 即它那个域真的会产出的那些。
 *
 * ⚠️ 不是「必须覆盖全十个」。三张表的语气词汇本来就不同：
 *   · 适龄档位（`ageRatingMeta`）只产 neutral / info / warning / danger
 *   · 自定义横幅（`customBannerMeta`）产 info / warning / danger / success / neutral
 *   · Toast 的调用点用正名与同义名各半
 *
 * 要求每张表都有全套十个键，等于逼它们带上永远不会用到的分支 —— 那种「为了通过检查」
 * 而写的死代码，比缺一个键更坏。
 *
 * 📌 前两个集合的来源是 `lib/settings/content.ts` 里那两张 meta 表的 `tone` 字段；
 * 那边加了新档位，这里要跟着加。
 */
const REQUIRED_COVERAGE: Record<string, readonly string[]> = {
  "article-banner": ["info", "warning", "danger", "success", "neutral"],
  "age-mask": ["neutral", "info", "warning", "danger"],
  /*
    ⚠️ 这里要的是 `error` 而不是 `danger` —— Toast 的公开 API 是
    `toast.success / toast.error / toast.info`（见 `ToastContextValue`）。
    `danger` 是文章 Banner 的叫法；两边是同一个红色的**同义名**，
    `EXPECTED_TONE` 里都映射到 `caution`，但**该覆盖哪些**必须按各自的调用点来定。
  */
  "toast": ["info", "error", "success"],
};

/**
 * 一张 tone 表本身对不对（不看它和另一张是否相等）。
 *
 * 抽成纯函数是为了让下面那段自检能拿一张**故意写坏的**表喂进来，确认它真报得出来 ——
 * 一个永远返回「没问题」的校验函数比没有校验更坏。
 */
function problemsWithToneMap(
  map: Record<string, string>,
  required: readonly string[] = [],
): string[] {
  const problems: string[] = [];

  for (const [tone, token] of Object.entries(map)) {
    const expected = EXPECTED_TONE[tone];

    if (expected === undefined) {
      problems.push(`\`${tone}\` 不是已知语气`);
    } else if (token !== expected) {
      problems.push(`\`${tone}\` 指向 --${token}，应为 --${expected}`);
    }
  }

  for (const tone of required) {
    if (!(tone in map)) problems.push(`缺少 \`${tone}\``);
  }

  return problems;
}

/* -------------------------------------------------------------------------- */
/* A. 六个角色本身                                                              */
/* -------------------------------------------------------------------------- */

section("A. SEMANTIC_TOKENS 的六个角色");

{
  const tokens = SEMANTIC_TOKENS.map((t) => t.token);

  check(
    "恰好六个",
    tokens.length === 6,
    `实际 ${tokens.length} 个：${tokens.join(", ")}`,
  );

  check(
    "名字齐且只有这六个",
    [...tokens].sort().join(",") ===
      ["note", "success", "warning", "caution", "important", "neutral"]
        .sort()
        .join(","),
    `实际：${[...tokens].sort().join(", ")}`,
  );

  /*
    ⚠️ 这条是**命名**约束，类型拦不住：token 一旦叫 secondary，variablesFor() 就会
    往 `--secondary` 上写，而那是 shadcn 的中性面板色（`bg-secondary`、次级按钮底色）。
    覆盖它的后果是全站的次级底色变成语义灰 —— 与语义色毫无关系的一片区域跟着变色。
  */
  check(
    "没有 token 叫 secondary（会盖掉 shadcn 的中性面板色）",
    !tokens.includes("secondary" as (typeof tokens)[number]),
  );

  const keys = SEMANTIC_TOKENS.map((t) => t.key);
  check("key 互不重复", new Set(keys).size === keys.length);

  for (const { token, default: colour } of SEMANTIC_TOKENS) {
    check(
      `${token} 的默认值是 GitHub 配色 ${GITHUB_LIGHT[token]}`,
      colour.toLowerCase() === GITHUB_LIGHT[token],
      `实际 ${colour}`,
    );
  }
}

/* -------------------------------------------------------------------------- */
/* B. globals.css 的兜底与 theme.ts 一致                                        */
/* -------------------------------------------------------------------------- */

section("B. globals.css 的静态兜底");

{
  const css = read("src/app/globals.css");

  /*
    ⚠️ 找的是**行首的 `.dark {`**，不是 `indexOf(".dark")`。

    文件第 5 行有一条 `@custom-variant dark (&:is(.dark *));` —— 它里面也有 `.dark`
    三个字母。拿 `indexOf` 切，切点会落在第 5 行，浅色那一半变成空的，于是六条
    「兜底与注册表一致」全部报「（缺）」。**这个探针第一版就是这么错的**，
    症状是报了一串「缺失」而文件里明明有值。
  */
  const darkMatch = /^\.dark\s*\{/m.exec(css);
  const darkAt = darkMatch?.index ?? -1;

  const light = parseCssColours(darkAt === -1 ? css : css.slice(0, darkAt));
  const dark = darkAt === -1 ? {} : parseCssColours(css.slice(darkAt));

  check("文件里有 `.dark {` 段", darkAt !== -1);

  for (const { token, default: colour } of SEMANTIC_TOKENS) {
    check(
      `浅色兜底 --${token} 与注册表默认值一致`,
      light[token] === colour.toLowerCase(),
      `globals.css 是 ${light[token] ?? "（缺）"}，theme.ts 是 ${colour}`,
    );

    check(
      `深色兜底 --${token} 已定义`,
      typeof dark[token] === "string",
      `实际 ${dark[token] ?? "（缺）"}`,
    );

    check(
      `深色兜底 --${token}-foreground 已定义`,
      typeof dark[`${token}-foreground`] === "string",
    );

    check(
      `@theme 注册了 --color-${token}`,
      css.includes(`--color-${token}: var(--${token});`),
    );
  }

  /*
    ⚠️ 深色值**不要求**等于浅色值 —— 同一色相提亮是刻意的。但要求它确实是 GitHub
    深色那一套，否则「提亮」很容易变成「换了个颜色」。
  */
  for (const [token, expected] of Object.entries(GITHUB_DARK)) {
    check(
      `深色兜底 --${token} 是 GitHub 深色 ${expected}`,
      dark[token] === expected,
      `实际 ${dark[token] ?? "（缺）"}`,
    );
  }
}

/* -------------------------------------------------------------------------- */
/* C. 两张语气映射表                                                            */
/* -------------------------------------------------------------------------- */

section("C. 语气 → 颜色（三张表必须说同一件事）");

{
  const bannerSrc = read("src/components/site/article-banner.tsx");
  const ageSrc = read("src/components/media/age-mask.tsx");
  const toastSrc = read("src/components/feedback/toast.tsx");

  const banner = parseToneMap(bannerSrc, "TONE_COLOR");
  const age = parseToneMap(ageSrc, "TONE_COLOUR");
  const toast = parseTailwindToneMap(toastSrc, "VARIANT_STYLES");

  check("解析到 article-banner 的 TONE_COLOR", Object.keys(banner).length > 0);
  check("解析到 age-mask 的 TONE_COLOUR", Object.keys(age).length > 0);
  check("解析到 toast 的 VARIANT_STYLES", Object.keys(toast).length > 0);

  const bannerProblems = problemsWithToneMap(
    banner,
    REQUIRED_COVERAGE["article-banner"],
  );
  check(
    "article-banner 的每个语气都指对了变量，且覆盖了它用到的全部语气",
    bannerProblems.length === 0,
    bannerProblems.join("；"),
  );

  const ageProblems = problemsWithToneMap(age, REQUIRED_COVERAGE["age-mask"]);
  check(
    "age-mask 的每个语气都指对了变量，且覆盖了它用到的全部语气",
    ageProblems.length === 0,
    ageProblems.join("；"),
  );

  const toastProblems = problemsWithToneMap(
    toast,
    REQUIRED_COVERAGE["toast"],
  );
  check(
    "toast 的每个语气都指对了变量，且覆盖了它用到的全部语气",
    toastProblems.length === 0,
    toastProblems.join("；"),
  );

  /*
    ⚠️ 黄/红之分单列一条 —— 它是这次修复的**靶心**，值得一个独立的、名字就写着
    它要防什么的断言。上面那两条一旦失败会一次报一串，看不出是哪件事坏了。
  */
  check(
    "warning 指向黄、caution 指向红（两处都不是同一个变量）",
    banner.warning === "warning" &&
      banner.caution === "caution" &&
      age.warning === "warning" &&
      age.danger === "caution",
    `banner: warning=--${banner.warning} caution=--${banner.caution}；` +
      `age: warning=--${age.warning} danger=--${age.danger}`,
  );

  /*
    ⚠️ 这一条是**分开**于上面三条的。上面问「每份自洽吗」，这一条问「三份一样吗」——
    它们曾经一起错，但将来更可能各错各的：有人只改了文章那一张。

    三份两两比对（不是只比 banner 与 age）：Toast 是第三份拷贝，只对着第一个比会漏掉它。
  */
  const maps: ReadonlyArray<readonly [string, Record<string, string>]> = [
    ["article-banner", banner],
    ["age-mask", age],
    ["toast", toast],
  ];

  const allKeys = new Set(maps.flatMap(([, m]) => Object.keys(m)));
  const disagreements: string[] = [];

  for (const tone of allKeys) {
    const opinions = maps
      .filter(([, m]) => tone in m)
      .map(([name, m]) => `${name}=--${m[tone]}`);

    // 同一个语气在几张表里出现了几种说法。全一致时去重后只剩一条。
    const distinct = new Set(opinions.map((o) => o.split("=")[1]));

    if (distinct.size > 1) disagreements.push(`${tone}: ${opinions.join(" vs ")}`);
  }

  check(
    "三张表在共同语气上说的是同一件事",
    disagreements.length === 0,
    disagreements.join("；"),
  );

  // 每张表引用的变量都必须真的存在，否则图标会静默变成继承色（通常是黑）。
  const known = new Set(SEMANTIC_TOKENS.map((t) => t.token));
  for (const [name, map] of maps) {
    for (const [tone, token] of Object.entries(map)) {
      check(
        `${name}: ${tone} 引用的 --${token} 存在`,
        known.has(token as (typeof SEMANTIC_TOKENS)[number]["token"]),
        `--${token} 不在 SEMANTIC_TOKENS 里`,
      );
    }
  }
}

/* -------------------------------------------------------------------------- */
/* D. 自检：这个校验函数真的报得出来吗                                          */
/* -------------------------------------------------------------------------- */

section("D. 自检（拿故意写坏的表喂进去）");

{
  const broken = problemsWithToneMap({
    warning: "caution", // ← 就是当初那个错
    info: "important",
    danger: "destructive",
    success: "success",
    neutral: "muted-foreground",
  });

  check(
    "能报出 warning→caution（「两个都红」那个原错）",
    broken.some((p) => p.includes("warning") && p.includes("caution")),
    `报出来的是：${broken.join("；") || "（什么都没报）"}`,
  );

  check(
    "能报出 info→important（「提示变成紫」那个原错）",
    broken.some((p) => p.includes("info")),
  );

  check(
    "能报出 danger→destructive（绕过语义色那个原错）",
    broken.some((p) => p.includes("danger")),
  );

  check(
    "能报出「该有的语气没写」",
    problemsWithToneMap({ note: "note" }, ["note", "warning"]).some((p) =>
      p.includes("缺少"),
    ),
  );

  check(
    "能报出没见过的语气名",
    problemsWithToneMap({ notATone: "note" }).some((p) =>
      p.includes("不是已知语气"),
    ),
  );

  check(
    "对一张全对的表不报错",
    problemsWithToneMap({ ...EXPECTED_TONE }).length === 0,
  );

  /*
    这条防的是「校验函数自己坏了」：如果 problemsWithToneMap 被改成永远返回空数组，
    上面几条会一起变绿，而真正的表坏掉时也没人拦。喂一张**全空**的表，它必须报错。
  */
  check(
    "喂一张空表时报错（防止校验函数退化成永远通过）",
    problemsWithToneMap({}, ["note"]).length > 0,
  );
}

/* -------------------------------------------------------------------------- */

console.log(
  failures.length === 0
    ? `\n全部通过（${passed} 条）\n`
    : `\n${passed} 条通过，${failures.length} 条失败：\n${failures.map((f) => `  ✗ ${f}`).join("\n")}\n`,
);

process.exit(failures.length === 0 ? 0 : 1);
