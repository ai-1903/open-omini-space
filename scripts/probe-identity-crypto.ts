/**
 * 统一身份中心 · 密钥原语与 SYSTEM_KEY 的探针。
 *
 *   NODE_OPTIONS=--conditions=react-server npx tsx scripts/probe-identity-crypto.ts
 *
 * ⚠️ **这里必须带那面旗帜**：`lib/identity/` 下的文件都 import 了 `server-only`
 * （它们是纯服务端代码）。不带旗标的报错是一句与本题无关的模块解析错误 ——
 * 这正是「不写跑法就会让人查错方向」的那类事，所以跑法写在文件头。
 *
 * ── 它不联网、不碰数据库、不写任何东西 ──────────────────────────────────
 * 测的全是纯函数。SYSTEM_KEY 是**在进程内临时改的**，跑完恢复原值。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  这个探针真正想抓住的三类错
 * ══════════════════════════════════════════════════════════════════════════
 *
 * 1. **摘要与比对没真的参与运算**。一个把输入的差异吃掉、无论如何都返回 true 的
 *    实现，形状上照样像那么回事 —— 所以每一条都要有**反方向**的断言
 *    （错误的密码不通过、改一个字符摘要就变）。
 *
 * 2. **密文被篡改却解出东西**。那三条函数已经搬走了（见下面 C 段），
 *    GCM 的抗篡改覆盖现在在 `scripts/probe-keyring.ts`。
 *
 * 3. **SYSTEM_KEY 的读取与生成**。它是密钥环的根，读错一处是「全站解不开」，
 *    所以 `readSystemKey` / `requireSystemKey` / `isSystemKeyConfigured`
 *    各自的边界要分开测（D 段）。
 */

import {
  hashSecret,
  randomId,
  randomToken,
  sha256Hex,
  verifySecret,
} from "@/lib/identity/crypto";
import {
  SYSTEM_KEY_ENV,
  describeSystemKey,
  generateSystemKey,
  isSystemKeyConfigured,
  readSystemKey,
  requireSystemKey,
} from "@/lib/identity/system-key";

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

/** 跑一段代码，返回它有没有抛错。 */
function throws(fn: () => unknown): boolean {
  try {
    fn();
    return false;
  } catch {
    return true;
  }
}

/* -------------------------------------------------------------------------- */
/* 夹具：SYSTEM_KEY 在进程内切换，跑完恢复                                       */
/* -------------------------------------------------------------------------- */

const originalSystemKey = process.env[SYSTEM_KEY_ENV];

/* -------------------------------------------------------------------------- */
/* A. 随机与摘要                                                               */
/* -------------------------------------------------------------------------- */

section("A. 随机与摘要");

{
  const token = randomToken();
  check("randomToken 默认 32 字节 → base64url 43 字符", token.length === 43, String(token.length));
  check("只含 base64url 字符集", /^[A-Za-z0-9_-]+$/.test(token));
  check("两次不同", randomToken() !== randomToken());
  check("长度可控", randomToken(8).length === 11, String(randomToken(8).length));
}

{
  const id = randomId("ice");
  check("randomId 带前缀", id.startsWith("ice_"), id);
  check("同一个前缀两次不同", randomId("ice") !== randomId("ice"));
  check("不同前缀可分辨", randomId("ik").startsWith("ik_"));
}

{
  // 标准向量：sha256("abc")。用已知值而不是「两次结果相同」——
  // 后者只能证明它稳定，证明不了它算的是 SHA-256。
  check(
    "sha256 对上标准向量",
    sha256Hex("abc") === "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    sha256Hex("abc"),
  );
  check("hashSecret 与 sha256Hex 同源", hashSecret("x") === sha256Hex("x"));
}

{
  const hash = hashSecret("correct horse");
  check("密码正确时通过", verifySecret("correct horse", hash));
  check("密码错误时不通过", !verifySecret("correct horsе", hash)); // 末位是西里尔字母 е
  check("完全不相关时不通过", !verifySecret("", hash));
  check("长度不等时返回 false 而不抛错", !throws(() => verifySecret("x", hash)));
}

/* B. （原「派生」一节已删）                                                    */
/* -------------------------------------------------------------------------- */

/*
  ⚠️ 这里原本测 `deriveKey`（从 SYSTEM_KEY 用 HKDF 派生子密钥）。

  那个函数**已经不存在了**：它最后一个生产调用方是 ID Token 的签名钥匙，而那把
  钥匙现在住在密钥环里（见 `lib/identity/oauth/jwt.ts` 的文件头）。删掉它之后，
  **`SYSTEM_KEY` 的用途只剩「包住密钥环」一件事** —— 那正是这次重构要到的状态。
  一份「从主密钥派生任何东西」的通用工具留着，就是签名钥匙当初耦合上去的那条路。

  📌 同一条派生现在只剩两处，都在 `lib/keyring/keys.ts` 里、用途串写死：
     包钥匙的 `keyring:wrap:system:v1` 与 `keyring:wrap:recovery:v1`；
     覆盖在 `scripts/probe-keyring.ts`。

  ✅ SYSTEM_KEY 本身的读取与生成**仍然在这里测**（下面 D 段）—— 那部分没有搬走。
*/
/* -------------------------------------------------------------------------- */
/* C. （原「加解密」三节已删）                                                */
/* -------------------------------------------------------------------------- */

/*
  ⚠️ 这里原本有三节测 `encryptString` / `decryptString` / `looksEncrypted`。

  那三个函数**已经不存在了**（见 `lib/identity/crypto.ts` 尾部那段说明）：身份中心
  的密文现在走 `@/lib/keyring`，密文自带 `keyId`（`enc:v2:data:N:`），于是轮换
  只是密钥环里多一行，而不是重加密库里所有数据。

  📌 那部分的覆盖**没有丢，是搬家了** —— 收在 `scripts/probe-keyring.ts`（34 条）：
     往返（含空串、中文、换行）· 密文里带 keyId · 篡改一个字节就抛 · 换了钥匙就抛 ·
     多代并存时「这一行开不了、那一行开得了」。

  ⚠️ 留在原地的写法（断言「换一把主密钥就解不开旧密文」）在新结构下**不再成立**：
  密钥环的设计就是让老密文继续由老钥匙解得开。照抄过来的话，它会**断言一个错误**。
*/

/* D. SYSTEM_KEY 的读取与生成                                                   */
/* -------------------------------------------------------------------------- */

section("D. SYSTEM_KEY");

{
  const generated = generateSystemKey();
  check("生成的密钥带 v1: 前缀", generated.startsWith("v1:"), generated.slice(0, 6));
  check("材料部分恰好 128 字符", generated.length - "v1:".length === 128, String(generated.length - 3));
  check("两次生成不同", generateSystemKey() !== generateSystemKey());
  check("材料只含 base64url 字符", /^v1:[A-Za-z0-9_-]{128}$/.test(generated));
}

{
  delete process.env[SYSTEM_KEY_ENV];
  check("未配置时 readSystemKey 返回 null", readSystemKey() === null);
  check("未配置时 isSystemKeyConfigured 为 false", !isSystemKeyConfigured());
  check("未配置时 requireSystemKey 抛错", throws(() => requireSystemKey()));
  check("未配置时 describeSystemKey 不炸", describeSystemKey().configured === false);
}

{
  process.env[SYSTEM_KEY_ENV] = `v1:${"a".repeat(128)}`;
  const parsed = readSystemKey();
  check("解析出 v1", parsed?.version === 1);
  check("解析出材料", parsed?.material === "a".repeat(128));
}

{
  process.env[SYSTEM_KEY_ENV] = "手工填的一串没有版本前缀的密钥";
  const parsed = readSystemKey();
  check("裸值按 v1 认（站长可以手填）", parsed?.version === 1 && parsed.material.length > 0);
}

{
  process.env[SYSTEM_KEY_ENV] = "   ";
  check("只有空白视同未配置", readSystemKey() === null);
}

section("D2. describeSystemKey 不泄露密钥");

{
  const secret = `v1:${"z".repeat(128)}`;
  process.env[SYSTEM_KEY_ENV] = secret;
  const described = describeSystemKey();

  check("报告已配置", described.configured);
  check("报告版本", described.version === 1);
  check("报告长度", described.chars === 128);
  check("指纹非空且短", typeof described.fingerprint === "string" && described.fingerprint.length === 8);
  check(
    "摘要里不含密钥材料",
    !JSON.stringify(described).includes("z".repeat(20)),
    JSON.stringify(described),
  );
}

{
  process.env[SYSTEM_KEY_ENV] = `v1:${"z".repeat(128)}`;
  const first = describeSystemKey().fingerprint;
  process.env[SYSTEM_KEY_ENV] = `v1:${"y".repeat(128)}`;
  const second = describeSystemKey().fingerprint;
  check("不同的密钥指纹不同（可用于核对两边是否一致）", first !== second);
}

/* -------------------------------------------------------------------------- */
/* 收尾                                                                        */
/* -------------------------------------------------------------------------- */

if (originalSystemKey === undefined) {
  delete process.env[SYSTEM_KEY_ENV];
} else {
  process.env[SYSTEM_KEY_ENV] = originalSystemKey;
}

console.log(
  failures.length === 0
    ? `\n全部通过（${passed} 条）\n`
    : `\n${passed} 条通过，${failures.length} 条失败：\n${failures.map((f) => `  ✗ ${f}`).join("\n")}\n`,
);

process.exit(failures.length === 0 ? 0 : 1);
