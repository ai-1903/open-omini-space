/**
 * 确保 `.env` 里有一枚 `SYSTEM_KEY`（全站主密钥）。
 *
 *   pnpm identity:key
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  幂等：已经有就一个字都不改
 * ══════════════════════════════════════════════════════════════════════════
 * 这是这个脚本**最重要**的性质。覆盖它等于把已经加密的数据永久锁死 ——
 * 加密用的是由主密钥派生出来的子密钥，换了主密钥就再也解不回来，而且
 * **不会有任何报错**，只是那些值从此读出来是乱码。
 *
 * 所以这里没有 `--force`，也不打算加。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么不「在 Docker 构建时自动生成」
 * ══════════════════════════════════════════════════════════════════════════
 * 站主提过这条路，这里说明为什么没有走它。把密钥写进**镜像层**意味着：
 *
 *   1. **它会泄露。** 镜像层是分发的产物 —— 任何拿到这个镜像的人都能从某一层
 *      里把那个字符串提出来（`docker history` 就能看见）。密钥一旦进了镜像，
 *      它就不再是秘密。
 *   2. **重建镜像就换钥匙。** 而库里的数据是上一把加密的 —— 于是每次重新构建
 *      都等于把已加密的值全部作废，且是静默的。
 *   3. **两套栈各构一次、各有一把**，开发库里加密的值搬到正式库读不出来。
 *
 * 所以主密钥属于**配置**，与 `DATABASE_URL`、`TZ` 同族：由部署者持有，存在
 * `.env` 里，通过 compose 的插值传进容器（两份 compose 都有
 * `SYSTEM_KEY: "${SYSTEM_KEY:-}"`）。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  跑几次
 * ══════════════════════════════════════════════════════════════════════════
 * **一次。** 之后一直用它。换机器、换部署环境时把 `.env` 一起带走 ——
 * 它和数据库密码是同一级别的凭据。
 *
 * 后台还有一个「密钥生成」的入口（P5 的「加密数据」页），它调用的是**同一个**
 * `generateSystemKey()`。两处必须共用同一份实现 —— 各写一份的话，迟早有一份
 * 的字符集或长度不一样，而那种不一致只在解密失败时才暴露。
 */

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import {
  SYSTEM_KEY_ENV,
  describeSystemKey,
  generateSystemKey,
} from "../src/lib/identity/system-key";

const ENV_PATH = fileURLToPath(new URL("../.env", import.meta.url));

/* -------------------------------------------------------------------------- */

if (!existsSync(ENV_PATH)) {
  console.error("✗ 找不到 .env。");
  console.error("  先跑 `cp .env.example .env`，再跑这个脚本。");
  process.exit(1);
}

const content = readFileSync(ENV_PATH, "utf8");

/*
  判据是「有没有这一行」。用行首匹配而不是 `includes("SYSTEM_KEY")` ——
  这一行本身就在文件的注释里出现（`.env.example` 里的说明会被抄过来），
  而一次误判会让脚本以为「已经有了」，于是真正的密钥永远生不出来，
  加密功能则一直是不可用状态，且不给任何提示。
*/
if (/^\s*SYSTEM_KEY\s*=/m.test(content)) {
  console.log("✓ .env 里已经有 SYSTEM_KEY 了 —— 一个字都没改。");
  console.log("  这是刻意的：主密钥一旦覆盖，用它加密过的数据就永久解不开了。");
  process.exit(0);
}

const key = generateSystemKey();

const separator = content.endsWith("\n") ? "" : "\n";
const block = [
  separator,
  "",
  "# ---------------------------------------------------------------------------",
  "# 全站主密钥（统一身份中心的根）",
  "# ---------------------------------------------------------------------------",
  "# 由 `pnpm identity:key` 生成，128 字符。加密设置值的子密钥由它经 HKDF 派生。",
  "#",
  "# ⚠️ 三个不要：",
  "#   - 不要提交进版本库；",
  "#   - 不要覆盖（覆盖 = 已加密的数据永久解不开，且不会有任何报错）；",
  "#   - 不要在两套栈之间用不同的值，除非你确定要它们的数据互不相通。",
  "#",
  "# 现在不可轮换。将来要轮换时，新值写成 v2:… 并保留这一行 —— 密文里带着版本",
  "# 前缀（enc:v1:），所以「旧钥解密、新钥加密」可以并行跑一段。",
  `${SYSTEM_KEY_ENV}=${key}`,
  "",
].join("\n");

writeFileSync(ENV_PATH, `${content}${block}`, "utf8");

// 临时塞进本进程，只为复用 describeSystemKey —— 免得这里再写一份指纹算法。
process.env[SYSTEM_KEY_ENV] = key;
const described = describeSystemKey();

console.log("✓ 已生成 SYSTEM_KEY 并写入 .env");
console.log(`  版本 v${described.version} · ${described.chars} 字符 · 指纹 ${described.fingerprint}`);
console.log("");
console.log("  指纹可以公开，密钥不可以 —— 它用来核对两处配的是不是同一把。");
console.log("  接下来：`docker compose up -d` 会让容器读到它。");
