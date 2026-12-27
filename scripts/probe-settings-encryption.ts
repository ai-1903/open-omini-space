/**
 * 「加密数据」的密码学原语探针。**纯计算，不写库。**
 *
 *   NODE_OPTIONS=--conditions=react-server npx tsx scripts/probe-settings-encryption.ts
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  最要紧的一条：**恢复密钥必须真的能恢复**
 * ══════════════════════════════════════════════════════════════════════════
 *
 * 这把钥匙可以被两种 KEK 包：SYSTEM_KEY 派生的那把，与站长恢复密钥派生的那把。
 * **同一把钥匙，两份包装** —— 而两份都必须解得回**逐字节相同**的材料。
 *
 * ⚠️ 这一点在新语义下比从前更要紧：切保护级别（标准 ⇄ 高级）就是**在这两份之间
 * 换**，而切换过程中有一小段**两份并存**。那一段里两把 KEK 解出来的必须是同一把
 * 钥匙 —— 否则「换包装不动数据」当场变成「换包装等于换钥匙」。
 *
 * ⚠️ 如果这一条不成立，那枚恢复密钥就只是个「转回标准前先输一次」的门，而名字叫
 * 「恢复密钥」—— 那是最坏的一种**看起来能用**：真出事那天才发现它恢复不了。
 * 所以下面用**字节级相等**去断言「两把 KEK 解出来的是同一把钥匙」，
 * 而不是断言「两次都没抛错」——后者在「各自解出了一把不同的钥匙」时也会通过。
 */

import "dotenv/config";

import {
  generateKeyMaterial,
  generateRecoveryKey,
  isWellFormedRecoveryKey,
  kekFromRecoveryKey,
  kekFromSystemKey,
  keysEqual,
  normalizeRecoveryKey,
} from "@/lib/keyring/keys";
import { looksSealed, open, openString, seal, sealString } from "@/lib/keyring/seal";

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

/** 断言某段代码会抛错。返回抛出来的那句话，好在失败时说清楚。 */
function throws(run: () => unknown): { threw: boolean; message: string } {
  try {
    run();
    return { threw: false, message: "" };
  } catch (error) {
    return {
      threw: true,
      message: error instanceof Error ? error.message : String(error),
    };
  }
}

function main() {
  /* ====================================================================== */
  /* A. 封装与解开                                                           */
  /* ====================================================================== */

  section("A. 值的封装与解开");

  const dek = generateKeyMaterial();
  check("DEK 是 32 字节", dek.length === 32, `${dek.length}`);

  const cases: Array<[string, string]> = [
    ["普通的 ASCII", "sk-live-abc123"],
    ["空字符串", ""],
    ["中文", "人机验证密钥"],
    ["表情与多字节", "🔐 key with émoji"],
    ["带换行的", "line1\nline2"],
    ["看着像密文的明文", "enc:v1:not-really"],
  ];

  for (const [label, plaintext] of cases) {
    const sealed = sealString(plaintext, dek);

    check(`${label}：往返一致`, openString(sealed, dek) === plaintext);
    check(`${label}：带 enc:v1: 前缀`, sealed.startsWith("enc:v1:"));
  }

  /*
    ⚠️ 空串那一条要单独说一句：`lib/identity/crypto.ts` 在这里踩过坑 ——
    「密文段非空」那个写法让 `decrypt(encrypt(""))` 直接抛。所以它既是**往返**，
    也是**结构下界**（iv 12 + tag 16 = 28）的回归。
  */
  check(
    "★ 空字符串也能往返（结构下界那次的回归）",
    openString(sealString("", dek), dek) === "",
  );

  /* ---- 每条密文都不一样 ----------------------------------------------- */

  const a = sealString("同一个值", dek);
  const b = sealString("同一个值", dek);

  check("★ 同一个明文两次加密得到不同的密文（IV 每次新出）", a !== b);
  check("但两次都能解回同一个明文", openString(a, dek) === openString(b, dek));

  /* ---- 篡改与错钥 ------------------------------------------------------ */

  section("A2. 篡改与错钥都要抛，不能静默返回垃圾");

  const raw = Buffer.from(a.slice("enc:v1:".length), "base64");
  raw[raw.length - 1] ^= 0x01; // 翻掉密文最后一个字节
  const tampered = `enc:v1:${raw.toString("base64")}`;

  check("★ 密文被改过一个字节 → 抛错", throws(() => openString(tampered, dek)).threw);

  const otherKey = generateKeyMaterial();
  check(
    "★ 换了密钥 → 抛错",
    throws(() => openString(a, otherKey)).threw,
  );

  check(
    "缺少前缀 → 抛错（而不是当成明文返回）",
    throws(() => openString("sk-plain", dek)).threw,
  );

  const truncated = `enc:v1:${Buffer.alloc(20).toString("base64")}`;
  check("结构不完整 → 抛错", throws(() => openString(truncated, dek)).threw);

  /* ---- looksSealed ----------------------------------------------------- */

  check("looksSealed 认得出密文", looksSealed(a));
  check("looksSealed 对明文说不是", !looksSealed("sk-plain"));
  check("looksSealed 对空串说不是", !looksSealed(""));

  /* ====================================================================== */
  /* B. 恢复密钥                                                             */
  /* ====================================================================== */

  section("B. 恢复密钥的形状");

  const recovery = generateRecoveryKey();

  check(
    "★ 五组（站主要的那个形状），每组 4 个十六进制字符",
    /^[0-9a-f]{4}(-[0-9a-f]{4}){4}$/.test(recovery),
    recovery,
  );
  check(
    "总长度 20 个十六进制字符 + 4 个分隔符 = 24（80 bit）",
    recovery.length === 24,
    `${recovery.length}`,
  );
  check("认得出它是一枚格式合法的恢复密钥", isWellFormedRecoveryKey(recovery));

  check("两枚恢复密钥不相同", generateRecoveryKey() !== generateRecoveryKey());

  /* ---- 规范化：人抄回来的样子千奇百怪 ---------------------------------- */

  section("B2. 规范化要容忍人手抄写的各种形状");

  const canonical = normalizeRecoveryKey(recovery);

  const humanForms: Array<[string, string]> = [
    ["全大写", recovery.toUpperCase()],
    ["去掉分隔符", recovery.replace(/-/g, "")],
    ["换成空格分组", recovery.replace(/-/g, " ")],
    ["全角横线（中文输入法）", recovery.replace(/-/g, "－")],
    ["行尾带换行", `${recovery}\n`],
    ["前后带空格", `  ${recovery}  `],
    ["大写 + 空格 + 换行", ` ${recovery.toUpperCase().replace(/-/g, " ")} \n`],
  ];

  for (const [label, input] of humanForms) {
    check(
      `${label} → 规范化结果相同`,
      normalizeRecoveryKey(input) === canonical,
      normalizeRecoveryKey(input),
    );
  }

  check("长度不够 → 不算合法", !isWellFormedRecoveryKey("abcd"));
  check("多了一个字符 → 不算合法", !isWellFormedRecoveryKey(`${recovery}a`));
  check("含非十六进制字符 → 不算合法", !isWellFormedRecoveryKey(recovery.replace(/[0-9a-f]/, "z")));

  check(
    "长度不对时派生 KEK 会抛（不是安静地给出一把错钥匙）",
    throws(() => kekFromRecoveryKey("abcd")).threw,
  );

  /* ====================================================================== */
  /* C. ★ 两份包装解出同一把钥匙（切保护级别靠它）                            */
  /* ====================================================================== */

  section("C. ★ 两份包装解出同一把钥匙 —— 恢复密钥真的能恢复");

  const kekSystem = kekFromSystemKey();
  const kekRecovery = kekFromRecoveryKey(recovery);

  check("两把 KEK 都是 32 字节", kekSystem.length === 32 && kekRecovery.length === 32);
  check("两把 KEK 不相同（用途派生生效）", !keysEqual(kekSystem, kekRecovery));

  check(
    "同一个 SYSTEM_KEY 两次派生出同一把 KEK（确定性）",
    keysEqual(kekSystem, kekFromSystemKey()),
  );

  const dataKey = generateKeyMaterial();

  const wrappedBySystem = seal(dataKey, kekSystem);
  const wrappedByRecovery = seal(dataKey, kekRecovery);

  check("两份包装的密文不相同（各自的 KEK 不同）", wrappedBySystem !== wrappedByRecovery);

  const viaSystem = open(wrappedBySystem, kekSystem);
  const viaRecovery = open(wrappedByRecovery, kekRecovery);

  check("SYSTEM_KEY 那条路解得回来", keysEqual(viaSystem, dataKey));
  check(
    "★ 恢复密钥那条路解出来的是**同一把**钥匙（逐字节相等）",
    keysEqual(viaRecovery, dataKey),
    `${viaRecovery.toString("hex").slice(0, 16)}… vs ${dataKey.toString("hex").slice(0, 16)}…`,
  );

  /*
    上面那条是「不抛错」之外还要求**字节相等**的原因：两份包可以各自解得
    「成功」但结果不同（比如实现里包的是别的东西），而那种情况下
    「两次都没抛错」会通过，真实后果是恢复出来的 DEK 打不开任何数据。
  */

  check(
    "★ 用错的那把 KEK 解 → 抛错（不是解出一把乱码当 DEK）",
    throws(() => open(wrappedBySystem, kekRecovery)).threw,
  );
  check(
    "另一枚恢复密钥解不开",
    throws(() =>
      open(wrappedByRecovery, kekFromRecoveryKey(generateRecoveryKey())),
    ).threw,
  );

  /* ---- 端到端：用恢复密钥解出来的 DEK 去读一个值 ----------------------- */

  const secretValue = "captcha-secret-2f8a";
  const sealedValue = sealString(secretValue, dataKey);

  const recovered = open(wrappedByRecovery, kekRecovery);

  check(
    "★ 端到端：SYSTEM_KEY 丢了的场景下，恢复密钥解出的 DEK 能读回值",
    openString(sealedValue, recovered) === secretValue,
  );

  /* ---- 规范化之后派生的 KEK 也一致 ------------------------------------ */

  check(
    "★ 大写（或带空格）抄回来的恢复密钥，派生出的 KEK 与原串一致",
    keysEqual(
      kekFromRecoveryKey(recovery.toUpperCase().replace(/-/g, " ")),
      kekRecovery,
    ),
  );

  /* ---------------------------------------------------------------------- */

  console.log(
    failures.length === 0
      ? `\n全部通过（${passed} 条）\n`
      : `\n${passed} 条通过，${failures.length} 条失败：\n${failures.map((f) => `  ✗ ${f}`).join("\n")}\n`,
  );

  process.exit(failures.length === 0 ? 0 : 1);
}

main();
