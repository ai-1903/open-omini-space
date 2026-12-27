/*
 * 检查 src/styles/motion.css 里的弹簧曲线与时长，是否还等于生成器算出来的值。
 *
 * 为什么需要这个检查。motion.css 里那两条弹簧曲线标着「由 gen-motion-tokens.mjs
 * 生成，不要手改」，但那只是一句注释，没有任何东西拦得住手改。而手改的代价是隐形的：
 * 一串 linear() 的百分比，调歪了照样能编译、照样能动，只是它不再是任何一条弹簧，
 * 而且对接下来的每一个人都看不出来。这正是「注释里的约定」不够用的那一类地方。
 *
 * 做法是把生成器跑一遍，拿它的输出与文件里现有的值逐个比。判据是字符串相等
 * （比较前把空白折叠掉，因为换行与缩进不承载含义）。
 *
 * 跑法：
 *
 *     node scripts/check-motion-tokens.mjs
 *
 * 不一致时按提示重跑 pnpm motion:tokens 并整段贴回，不要手工调到「看起来一样」。
 */
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");

const generated = execFileSync("node", [join(here, "gen-motion-tokens.mjs")], {
  encoding: "utf8",
});
const actual = readFileSync(join(root, "src/styles/motion.css"), "utf8");

const collapse = (s) => s.replace(/\s+/g, " ").trim();

/*
 * 从生成器的输出里取出所有「--名字: 值;」。值可能跨行（linear() 是折行的），
 * 所以按分号切，而不是按行切。
 */
const tokens = [];
for (const chunk of generated.split(";")) {
  const m = chunk.match(/--((?:ease|duration)-[a-z-]+)\s*:\s*([\s\S]+)$/);
  if (m) tokens.push({ name: m[1], value: collapse(m[2]) });
}

if (tokens.length === 0) {
  console.error("生成器没有输出任何 token，检查脚本本身可能已经失效。");
  process.exit(1);
}

const haystack = collapse(actual);
let failed = 0;
for (const { name, value } of tokens) {
  const hit = haystack.includes(`--${name}: ${value}`);
  if (!hit) {
    failed += 1;
    console.error(`不一致：--${name}`);
    console.error(`  生成器: ${value}`);
    const line = actual.match(new RegExp(`--${name}:\\s*([\\s\\S]*?);`));
    console.error(`  文件里: ${line ? collapse(line[1]) : "（找不到这个 token）"}`);
  }
}

/*
 * 第二项：三条常规曲线的「数值形式」与 CSS 里的声明是否仍然相等。
 *
 * 为什么需要。motion 的 `ease` 收的是四元数组，不是 CSS 字符串，所以 `src/lib/motion.ts`
 * 的 EASE 是 motion.css 里 `--ease-*` 的第二份拷贝。两份拷贝必然漂移 —— 改了 CSS 忘了改
 * TS，症状是「有些弹层走的是新曲线、有些还是旧的」，而两边看起来都「有曲线」。
 *
 * 取真值的方式是**把那个模块真的跑一遍**（用 tsx），不是正则去扒源码 —— 扒源码会对注释里
 * 的例子、以及对格式变化敏感，而那种检查会在某个无关的重排之后悄悄失效。
 */
let tokenCount = tokens.length;

const easeDump = execFileSync(
  "npx",
  ["tsx", "-e", "import('./src/lib/motion.ts').then(m => console.log(JSON.stringify(m.EASE)))"],
  { cwd: root, encoding: "utf8" },
).trim();
const EASE = JSON.parse(easeDump);

for (const [name, value] of Object.entries(EASE)) {
  const expected = `--ease-${name}: cubic-bezier(${value.join(", ")});`;
  if (!collapse(actual).includes(collapse(expected))) {
    failed += 1;
    console.error(`不一致：--ease-${name}`);
    console.error(`  lib/motion.ts 的 EASE.${name}: ${value.join(", ")}`);
    const line = actual.match(new RegExp(`--ease-${name}:\\s*([^;]+);`));
    console.error(`  motion.css 里: ${line ? collapse(line[1]) : "（找不到这条）"}`);
  }
  tokenCount += 1;
}

const passes = tokenCount - failed;
console.log(`${passes}/${tokenCount} 项与源头一致。`);
if (failed > 0) {
  console.error(
    "motion.css 与它的源头（生成器 / lib/motion.ts）不一致。" +
      "弹簧跑 pnpm motion:tokens 整段贴回；曲线把两边改成同一个值。",
  );
  process.exit(1);
}
console.log("动效 token 没有漂移。");

/* -------------------------------------------------------------------------- */
/* 第二道：主题 token 不能在 CSS 里被当成关键字用                                */
/* -------------------------------------------------------------------------- */

/*
 * `@theme` 里的 `--ease-*` 会生成 `ease-*` 工具类，但 `ease-exit` 本身**不是** CSS 的
 * <easing-function> 取值。写进 animation / transition 简写里，浏览器会把**整条声明**
 * 判为无效并丢弃。
 *
 * 2026-09-14 就是这么丢了一整条动画：骨架屏遮罩的淡出没了，遮罩停在 opacity 1 一直盖着
 * 内容，文章列表看起来「卡在骨架屏」。而 typecheck、lint、build 全绿，控制台也不报 ——
 * 声明被丢弃不等于出错。所以只能在这里盯住。
 *
 * 判据：在不含 var()、不含 @apply、且已经去掉注释的 CSS 里，出现裸的 ease-* /
 * duration-* 标识符即为命中。工具类应该写 `var(--ease-exit)`，或者本来就在 @apply 里用。
 */
const BARE_TOKEN = new RegExp(
  String.raw`(?<![\w-])(?:ease|duration)-(?:standard|entrance|exit|spring|spring-snappy|spring-bouncy|instant|fast|base|slow|slower)(?![\w-])`,
  "g",
);

function cssFiles(dir) {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...cssFiles(full));
    else if (entry.name.endsWith(".css")) out.push(full);
  }
  return out;
}

const bareHits = [];
for (const file of cssFiles(join(root, "src"))) {
  const source = readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  source.split("\n").forEach((line, index) => {
    if (line.includes("@apply")) return;
    const withoutVars = line.replace(/var\([^)]*\)/g, "");
    for (const hit of withoutVars.matchAll(BARE_TOKEN)) {
      if (hit.index === 0 && line.trimStart().startsWith("-")) continue;
      bareHits.push({
        file: file.slice(root.length + 1),
        line: index + 1,
        text: line.trim(),
        token: hit[0],
      });
    }
  });
}

if (bareHits.length > 0) {
  console.error("");
  console.error("主题 token 被当成 CSS 关键字用了 —— 这些声明会被浏览器整条丢弃：");
  for (const hit of bareHits) {
    console.error(`  ${hit.file}:${hit.line}  ${hit.token}`);
    console.error(`    ${hit.text}`);
  }
  console.error("");
  console.error("改成 var(--" + bareHits[0].token + ") 的形式；工具类只在 JSX 的 className 里写。");
  process.exit(1);
}
console.log("CSS 里没有把主题 token 当关键字用的地方。");
