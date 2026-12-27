/**
 * 正式构建的混淆步骤。
 *
 *   pnpm build           # 先构建
 *   pnpm obfuscate       # 再混淆（就地改 .next/standalone 里的产物）
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么防的是**拿到部署包的人**
 * ══════════════════════════════════════════════════════════════════════════
 *
 * 站主 2026-09-12：「这套软件是要分发出去的，我不是唯一的站长。」
 *
 * 所以服务端源码会到别人手里，而那是这套软件的全部实现。这里要防的是
 * 「读它、改掉授权判断、再分发出去」。
 *
 * ⚠️ **目标不是「不可破解」，是「抬到不值得」。** 服务端的代码最终一定要能被
 * 执行，所以它一定能被还原 —— 任何声称「绝对读不出来」的方案都是骗人的。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 配置是**保守**的，这是刻意的
 * ══════════════════════════════════════════════════════════════════════════
 *
 * 混淆最危险的地方不是「保护得不够」，而是**它会把产物弄坏，而且在构建时
 * 不报错** —— 症状要到某个路由被访问时才出现。而这个项目已经反复栽在
 * 「开发环境正常 ≠ 正式环境正常」上（`co-work.md` 坑 1、坑 2）。
 *
 * 所以下面这几项**刻意关掉**，它们对 Next 的产物是已知的雷：
 *
 *   `stringArray`              把字符串抽进一个数组 —— 会打断 webpack 的
 *                              模块映射与 `require` 的路径拼接
 *   `controlFlowFlattening`    把控制流打平成状态机 —— 会打断 async / generator
 *   `deadCodeInjection`        塞废代码 —— 会明显拖慢冷启动
 *   `selfDefending`            自校验 —— 产物被格式化过就罢工（含构建工具链）
 *   `renameGlobals`            见下面那段「它没有解决问题」
 *
 * 关掉它们之后剩下的主要是**标识符重命名**：源码里 `createSession` / `verifyTotp`
 * 这种一眼能读懂的名字，在产物里变成 `_0x4a2b`。那不是「不可读」，但
 * **读完 520 处数据库调用要靠猜** —— 这正是「抬到不值得」的意思。
 */

import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import JavaScriptObfuscator from "javascript-obfuscator";

const ROOT = process.cwd();
const STANDALONE = join(ROOT, ".next/standalone");

/**
 * 要混淆哪些目录。
 *
 * ⚠️ **服务端与客户端都要** —— 分发场景下服务端源码就在别人手上，
 * 只混淆客户端等于什么都没做。
 *
 * ⚠️ **不碰 `node_modules`**：那是别人的包，混淆它们既没有收益（不是你的代码），
 * 又最容易炸（包自检、动态 require）。
 */
const TARGETS = [
  join(STANDALONE, ".next/static/chunks"),
  join(STANDALONE, ".next/server"),
];

const OPTIONS = {
  compact: true,
  identifierNamesGenerator: "hexadecimal",
  /*
    ══════════════════════════════════════════════════════════════════════════
      ⚠️ 打开它**没有解决问题** —— 2026-09-12 实测过，别再试一遍
    ══════════════════════════════════════════════════════════════════════════

    关着的时候，模块级的 import / export 名字不会被改，于是
    `sealValue` / `createSession` 这类**跨 chunk 引用**的函数名在产物里可读。

    打开之后**它们照样在**。产物里那一行长这样：

        _0x18ddb6['sealValue']('data', _0x362775)

    模块命名空间 `_0x18ddb6` 是混淆过的，而**中括号里那个属性名还是原样**。

    ── 根因 ────────────────────────────────────────────────────────────────
    **这个混淆器逐个文件处理，它看不见整个模块图。**
    `sealValue` 是在 chunk B 里 `export` 的，chunk A 里 `import` 它 ——
    处理 A 的时候，混淆器不知道 B 里还有一个同名的导出，于是**不敢改**，
    否则两边就对不上了。它只能改 A 文件内部的局部变量。

    📌 **这是「逐文件混淆」在多 chunk 产物上的根本限制，不是配置问题。**
    把 `renameGlobals` 关回去也一样：它本来就没解决这件事。

    ── 真要解决得动什么 ────────────────────────────────────────────────────
    要么**把整个服务端产物当一个整体混淆**（而不是 466 个文件各干各的），
    要么**在混淆之后再过一遍 chunk 图**，把导出名与引用它的地方成对改名。
    两条都不是一个配置项能办到的 —— 见 `docs/build.md` §3。
  */
  renameGlobals: false,
  stringArray: false,
  controlFlowFlattening: false,
  deadCodeInjection: false,
  selfDefending: false,
  debugProtection: false,
  disableConsoleOutput: false,
  // 源映射留着 —— 产物出问题时它是唯一能定位的东西，而它跟着部署包一起发出去
  // 并不泄露更多（拿到包的人本来就有产物）。
  sourceMap: false,
};

function walk(dir, out = []) {
  let entries;
  try {
    entries = readdirSync(dir);
  } catch {
    return out;
  }

  for (const entry of entries) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (entry.endsWith(".js")) out.push(full);
  }

  return out;
}

const files = TARGETS.flatMap((dir) => walk(dir));

if (files.length === 0) {
  console.error(
    "✗ 找不到可混淆的产物 —— 先跑 `pnpm build`。\n" +
      "  ⚠️ 这个脚本只改 `.next/standalone`（正式产物），不碰开发栈。",
  );
  process.exit(1);
}

let done = 0;
let bytesIn = 0;
let bytesOut = 0;
const failed = [];

for (const file of files) {
  const source = readFileSync(file, "utf8");
  bytesIn += Buffer.byteLength(source);

  try {
    const result = JavaScriptObfuscator.obfuscate(source, OPTIONS).getObfuscatedCode();
    bytesOut += Buffer.byteLength(result);
    writeFileSync(file, result, "utf8");
    done += 1;
  } catch (error) {
    /*
      ⚠️ **一个文件混淆失败就停下整个构建**，而不是跳过它继续。

      「跳过一个文件」的结果是：产物里绝大部分是混淆过的、个别几个不是 ——
      而这**没有任何地方会显示出来**。一个部分混淆的产物比一个完全没混淆的
      更坏：它让「已经保护过了」这句话看起来成立。
    */
    failed.push(`${relative(ROOT, file)} — ${error.message}`);
  }
}

if (failed.length > 0) {
  console.error(`✗ 有 ${failed.length} 个文件混淆失败，产物**不可用**：`);
  for (const line of failed.slice(0, 10)) console.error(`  · ${line}`);
  process.exit(1);
}

const pct = bytesIn === 0 ? 0 : Math.round((bytesOut / bytesIn) * 100);

console.log(`✓ 混淆完成：${done} 个文件`);
console.log(`  ${(bytesIn / 1024).toFixed(0)} KB → ${(bytesOut / 1024).toFixed(0)} KB（${pct}%）`);
console.log("");
console.log("  ⚠️ 接下来**必须**在删档测试栈上验一遍 —— 混淆的失败模式是");
console.log("     「开发栈完全正常、正式产物上某个路由才炸」。见 docs/build.md §四。");
