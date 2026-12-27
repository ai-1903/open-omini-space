/*
 * 禁止**新增**硬编码的颜色值。
 *
 * 为什么需要这个检查。`docs/design-spec.md` §2.1 写着「新代码一律走 @theme 里已有的
 * token，确实需要一个还不存在的颜色时先加 token 再用」，但那只是一句话 —— 没有任何
 * 东西拦得住下一个顺手写 `text-[#9e6a03]` 的人。而写错的代价是隐形的：颜色照常显示，
 * 只是它不受后台「外观 · 色彩」控制，也不会跟着深色模式反转。
 *
 * ── 为什么是「不许新增」而不是「不许有」
 * 全库现有 133 处，分布在 20 个文件。那是存量，收敛它有它自己的节奏（§2.3 与第五节），
 * 不该由这个脚本一夜之间逼出来 —— 那只会让人把它关掉。
 *
 * 所以基线记的是**每个文件当前的处数**，判据是「不许比基线多」。
 * 某个文件变少了不会报错，但会提示可以把基线收紧（那是这个脚本唯一有意义的方向）。
 *
 * ⚠️ 按**文件**计数而不是总数：只记总数的话，「A 文件删一处、B 文件加一处」照样能过，
 * 而那恰恰是新增。按文件计数能拦住这种腾挪。
 *
 * 跑法：
 *
 *     node scripts/check-css-colors.mjs
 *     node scripts/check-css-colors.mjs --update    # 收紧基线（只在你确实改少了之后）
 */

import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join, relative } from "node:path";
import { readdirSync } from "node:fs";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const SRC = join(root, "src");
const BASELINE = join(here, "css-colors-baseline.json");

/**
 * 颜色字面量。
 *
 * 两条限定都是为了不误伤：
 *   · 前面不能紧跟字母数字 —— 否则 `next.js#86060` 这类 issue 编号会被当成颜色
 *     （那两处真的在 src/instrumentation-client.ts 的注释里）；
 *   · 位数只认 3 / 4 / 6 / 8 —— 5 位与 7 位不是合法的颜色写法。
 */
const PATTERN =
  /(?<![0-9a-zA-Z])#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{4}|[0-9a-fA-F]{3})(?![0-9a-zA-Z])/g;

/**
 * 具名颜色。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  补这一条，是因为上面那条拦不住它
 * ══════════════════════════════════════════════════════════════════════════
 * `background-color: white` 与 `background-color: #ffffff` 是同一件事：一处不受
 * 主题控制、不跟着深色模式反转的写死颜色。而先前只认十六进制，具名写法从门槛
 * 底下直接走过去。
 *
 * 2026-09-19 在 `src/styles/content.css` 待办项那一笔勾上撞到的就是它 ——
 * 那处已经改成 `var(--check-mark)`。同一天全库只此一处，所以这一条补上时不
 * 改变任何文件的计数。
 *
 * ⚠️ 锚在**声明**上（冒号加值），不是「这一行里有没有 white 这个词」。
 * 后者会把 Tailwind 的 `bg-white` / `text-black` 那一百多处全算进来，而那些是
 * 工具类 —— 它们是设计系统自己的刻度，与「这里写死了一个颜色」不是一回事。
 *
 * ⚠️ 值后面必须是 `;` 或 `}` 或行尾：`color: "white"` 这种带引号的写法在这里
 * 不算（那是 JSX 里给 style 对象赋值，判据要另想），宁可漏也不误伤。
 */
const NAMED_PATTERN =
  /:\s*(?:white|black|red|blue|green|gray|grey|silver|maroon|navy|teal|olive|lime|aqua|fuchsia|cyan|magenta|yellow|orange|purple|pink|brown|gold|beige|ivory)\s*(?=[;}])|:\s*(?:white|black|red|blue|green|gray|grey|silver|maroon|navy|teal|olive|lime|aqua|fuchsia|cyan|magenta|yellow|orange|purple|pink|brown|gold|beige|ivory)\s*$/g;

/** token 的落点，那些 hex 是它的正常内容。 */
const EXEMPT = ["src/app/globals.css"];

/**
 * 一行是不是**遮罩属性**的声明。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么要按属性排除，而不是豁免某个文件
 * ══════════════════════════════════════════════════════════════════════════
 * `mask-image` 里的渐变**不画任何东西**：它给每个像素一个不透明度，`#000` 那里
 * 读作「完全不透明」，`transparent` 读作「完全透明」。换一个色相结果一模一样。
 *
 * 所以那种地方**不该**用主题 token —— 用了反而语义错位：把 `--paper` 塞进去
 * 等于说「这一段的可见度取决于纸的颜色」，而那句话本身没有意义。
 *
 * ⚠️ 最初这一条判的是「这里有没有一个十六进制色值」，而真正该判的是
 * **「这个值会不会被画出来」**。这两件事在绝大多数情况下同真同假，所以它一直
 * 好用 —— 直到有人在 `src/styles/paper.css` 里写了一个遮罩，`#000` 被当成
 * 新引入的硬编码颜色，把发布卡住了。
 *
 * 豁免整个文件是错的解法：那个文件以后真写死颜色时就没人管了。按属性判才对，
 * 因为「会不会被画出来」这件事本来就是属性决定的。
 *
 * ── 值换到下一行时怎么办 ────────────────────────────────────────────────
 * 原先按**单行**判，所以一个遮罩的值只要换到下一行，那一行里的色值仍会被计入。
 * 这条边界写在注释里等着「真出现时再补」，而它 2026-09-15 真的出现了：
 * 一个 JSX 的样式对象里，`WebkitMask:` 单独一行、值在下一行
 * （`perf/brand-loader.tsx`）。当时把一个本来正确的写法判成了新引入的硬编码颜色。
 *
 * 补法是记住「值还没写完」这件事，而不是放宽对色值的判据：遮罩声明那行如果
 * 还有没配平的引号或括号，就继续跳过后面几行，直到配平为止。
 * 于是「这一行会不会被画出来」这个判据本身没有变松。
 *
 * 📌 同类但**没有**一并放进去的：`filter: drop-shadow(0 0 0 #000)` 里的色值
 * 也是在做一个形状而不是画一种颜色。它至今没有误报过，而放宽判据是有代价的
 * （将来真用一次彩色阴影就不受管了），所以等它真的误报再说。
 *
 * ── `Image` 那一支是补的 ────────────────────────────────────────────────
 * 长写 `mask-image` 在 CSS 里写作 `-webkit-mask-image:`，靠 `-[a-z-]+` 那一支就能认。
 * 但**同一个声明的 JSX 写法是 `WebkitMaskImage:`** —— camelCase，中间没有短横，
 * 于是 `(?:-[a-z-]+)?` 匹配不到 `Image`，这一处遮罩就被判成了新引入的硬编码颜色。
 *
 * 2026-09-17 真的撞上了：`edition-badge.tsx` 里用遮罩挖出一个渐变的边框环，
 * 卡住了提交。与上面 `WebkitMask:` 那次是同一类漏网 —— **拼法换了，判据没跟上**。
 * 补的是拼法，不是判据：「这个值会不会被画出来」这条没有变松。
 */
const MASK_DECLARATION = /(?:^|[;{\s])(?:-webkit-|webkit)?mask(?:-[a-z-]+|Image)?\s*:/i;

/**
 * 数一数「这条遮罩的值写完了没有」。返回到 0 表示下一行可以恢复正常的判据。
 *
 * 两种续行形状，都要认：
 *
 *   1. **值本身没闭合** —— 长字符串或 `radial-gradient(...)` 写了一半就换行。
 *      判据是双引号与圆括号的未配平层数。
 *   2. **值整个在下一行** —— `WebkitMask:` 单独一行、值在下面。
 *      这种形状括号是配平的，只有那个冒号在说「还没完」。
 *
 * 漏掉第 2 种的话，`brand-loader.tsx` 那条续行照样会被计入 —— 第一版就漏了。
 */
function unclosedDepth(text) {
  let quotes = 0;
  let parens = 0;

  for (const ch of text) {
    if (ch === '"') quotes = 1 - quotes;
    else if (ch === "(") parens += 1;
    else if (ch === ")") parens -= 1;
  }

  const dangling = text.trimEnd().endsWith(":") ? 1 : 0;

  return quotes + Math.max(parens, 0) + dangling;
}

/**
 * 把注释挖掉，只留代码。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么注释要挖掉，而不是「反正注释里的色值也该管」
 * ══════════════════════════════════════════════════════════════════════════
 * 这个脚本真正要判的是**「这个值会不会被画出来」**（见上面遮罩那一段的同一条
 * 道理）。注释画不出任何东西 —— 它既不受主题控制，也不会跟着深色模式反转，
 * 因为它**根本不参与渲染**。
 *
 * ⚠️ 2026-09-16 真的撞上了：一个 JSDoc 注释里写着「上游 issue #7968」，
 * `#7968` 四个字符全是十六进制，于是命中了 4 位颜色（`#RGBA`）那条分支，
 * 把一个 issue 编号判成了新引入的硬编码颜色，**把发布卡住了**。
 *
 * 原先其实防过这一类 —— 判据里写着「前面不能紧跟字母数字」，挡的是
 * `next.js#86060`。但那条只挡住了**紧跟在字母后面**的，`issue #7968` 前面是
 * 空格，照样命中。**issue 编号全是数字时和颜色无法区分**，靠正则的形状去分是
 * 分不干净的；而「它在注释里」是一个确定的、不需要猜的判据。
 *
 * ── 两处保守的地方 ──────────────────────────────────────────────────────
 * 1. **`//` 前面是 `:` 时不算注释** —— 否则 `"https://…"` 会把整行从中间截断，
 *    而截掉的那半行里真写着色值就漏了。
 * 2. **块注释是按状态逐行走的，不按行首形状猜** —— 那样写会把 CSS 的
 *    `* { color: … }` 通配选择符误判成注释续行（它以 `* ` 开头），
 *    于是真颜色被跳过。那是个**假阴性**，比假阳性更坏。
 */
function stripComments(text) {
  let inBlock = false;

  return text.split("\n").map((line) => {
    let out = "";
    let i = 0;

    while (i < line.length) {
      if (inBlock) {
        const end = line.indexOf("*/", i);
        if (end === -1) return out;
        inBlock = false;
        i = end + 2;
        continue;
      }

      if (line.startsWith("/*", i)) {
        inBlock = true;
        i += 2;
        continue;
      }

      if (
        line.startsWith("//", i) &&
        (i === 0 || /\s/.test(line[i - 1])) &&
        line[i - 1] !== ":"
      ) {
        return out;
      }

      out += line[i];
      i += 1;
    }

    return out;
  });
}

function scan() {
  const counts = {};

  for (const entry of readdirSync(SRC, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    if (!/\.(ts|tsx|css)$/.test(entry.name)) continue;

    const full = join(entry.parentPath, entry.name);
    const rel = relative(root, full).split("\\").join("/");
    if (EXEMPT.includes(rel)) continue;

    /*
      按行扫而不是整份文件一次 match：色值不会跨行，而「这一行是什么属性」
      这个上下文按行才拿得到。
    */
    let count = 0;

    /*
      >0 表示上一行的遮罩值还没写完 —— 它的续行同样不该按色值计入。
    */
    let openMaskValue = 0;

    const lines = stripComments(readFileSync(full, "utf8"));

    for (const line of lines) {
      if (openMaskValue > 0) {
        openMaskValue = Math.max(0, openMaskValue + unclosedDepth(line) - 1);
        continue;
      }

      if (MASK_DECLARATION.test(line)) {
        openMaskValue = unclosedDepth(line);
        continue;
      }

      const found = line.match(PATTERN);
      if (found) count += found.length;

      /* 具名写法与十六进制是同一件事，一起计入（见 NAMED_PATTERN 那一段）。 */
      const named = line.match(NAMED_PATTERN);
      if (named) count += named.length;
    }

    if (count > 0) counts[rel] = count;
  }

  return counts;
}

function readBaseline() {
  try {
    return JSON.parse(readFileSync(BASELINE, "utf8"));
  } catch {
    return null;
  }
}

const current = scan();
const update = process.argv.includes("--update");

if (update) {
  const ordered = Object.fromEntries(
    Object.entries(current).sort(([a], [b]) => (a < b ? -1 : 1)),
  );
  writeFileSync(BASELINE, `${JSON.stringify(ordered, null, 2)}\n`);
  console.log(
    `基线已更新：${Object.keys(ordered).length} 个文件、${Object.values(ordered).reduce((a, b) => a + b, 0)} 处。`,
  );
  process.exit(0);
}

const baseline = readBaseline();

if (!baseline) {
  console.error(
    "找不到基线文件 scripts/css-colors-baseline.json。\n" +
      "首次使用时跑一次 node scripts/check-css-colors.mjs --update 生成它，并把它提交进仓库。",
  );
  process.exit(1);
}

const added = [];
const tightened = [];

for (const [file, count] of Object.entries(current)) {
  const allowed = baseline[file] ?? 0;
  if (count > allowed) added.push({ file, count, allowed });
}

/*
  一处收紧的判据。`?? 0` 也覆盖了「这个文件在 current 里根本没有」的情形 ——
  那一类（处数掉到 0）已经由 `count < allowed` 收进来了，**不必再写第二个循环**。
  📌 原先真有一个那样的循环，于是处数掉到 0 的文件会被打印两次
  （2026-09-16 撞到：`switch.tsx` 在输出里出现两遍）。删掉的是**重复的那一遍**，
  判据一个字没变。
*/
for (const [file, allowed] of Object.entries(baseline)) {
  const count = current[file] ?? 0;
  if (count < allowed) tightened.push({ file, count, allowed });
}

if (added.length > 0) {
  console.error("\n✗ 有文件新增了硬编码的颜色值：\n");
  for (const { file, count, allowed } of added) {
    console.error(`    ${file}  ${allowed} → ${count}`);
  }
  console.error(
    "\n新代码走 @theme 里已有的 token（text-foreground / bg-card / border-border / " +
      "text-warning 等）。确实需要一个还不存在的颜色时，先把它加成 token 再用 —— " +
      "理由见 docs/design-spec.md 的 §2.1。\n",
  );
  process.exit(1);
}

console.log("✓ 没有新增的硬编码颜色值。");

if (tightened.length > 0) {
  console.log("\n这些文件的处数比基线少了，可以收紧基线（node scripts/check-css-colors.mjs --update）：");
  for (const { file, count, allowed } of tightened.sort((a, b) => a.file.localeCompare(b.file))) {
    console.log(`    ${file}  ${allowed} → ${count}`);
  }
}
