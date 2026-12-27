/**
 * 统一身份中心 · 第二因素（TOTP / 恢复码）的探针。
 *
 *   NODE_OPTIONS=--conditions=react-server npx tsx scripts/probe-identity-mfa.ts
 *
 * ⚠️ **必须带那面旗帜**：`lib/identity/` 下的文件都 import 了 `server-only`。
 * 不带旗标的报错是一句与本题无关的模块解析错误。
 *
 * ── 它不联网、不碰数据库、不写任何东西 ──────────────────────────────────
 * 测的全是纯函数（`mfa/totp.ts` 与 `mfa/recovery.ts`）。
 * 落库那一半在 `probe-identity-mfa-db.ts`。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  这个探针真正想抓住的四类错
 * ══════════════════════════════════════════════════════════════════════════
 *
 * 1. **算法实现得「差不多对」。** TOTP 最容易出的错是动态截断抄错一位、
 *    或者时间步用了四舍五入 —— 这类错误自己跟自己往返测永远是绿的。
 *    唯一能证伪的是 **RFC 6238 附录 B 那六组官方向量**，所以 B 段逐条断言，
 *    三种算法都跑。这些向量里的密钥是 ASCII 串（"1234567890…"），
 *    探针把它编码成 base32 再喂进去 —— 编码值是用 Python 的 base64.b32encode
 *    独立算出来写死在这里的，**不是**用被测代码生成的。
 *
 * 2. **不防重放。** 一个「码对了就通过」的实现能过掉上面所有向量。
 *    C 段专门断言同一个码在同一个窗口里只能用一次。
 *
 * 3. **窗口边界写反。** ±1 步到底包不包括当前步、`minStep` 是闭区间还是开区间，
 *    这两处差一点都只会在跨 30 秒边界时偶发，很难复现。C 段把边界两侧都钉住。
 *
 * 4. **恢复码规范化和生成走了两条路。** 那样两边会在某个字符上分叉，
 *    症状是「码明明抄对了却一直说不匹配」。D 段用易混字符（I/L/O）正面测它。
 */

import { IdentityMfaError } from "@/lib/identity/mfa/errors";
import {
  generateRecoveryCodes,
  formatRecoveryCode,
  hashRecoveryCode,
  normalizeRecoveryCode,
} from "@/lib/identity/mfa/recovery";
import {
  DEFAULT_TOTP_PARAMETERS,
  base32Decode,
  base32Encode,
  formatTotpSecret,
  generateTotpSecret,
  normalizeTotpCode,
  otpauthUri,
  timeStepFor,
  totpCode,
  verifyTotpCode,
} from "@/lib/identity/mfa/totp";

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

/** 跑一段代码，返回它抛出的 `IdentityMfaError` 的码；没抛则返回 `null`。 */
function errorCodeOf(fn: () => unknown): string | null {
  try {
    fn();
    return null;
  } catch (error) {
    return error instanceof IdentityMfaError ? error.code : `非预期错误：${String(error)}`;
  }
}

/* -------------------------------------------------------------------------- */
/* A. base32                                                                   */
/* -------------------------------------------------------------------------- */

section("A. base32（RFC 4648）");

{
  // RFC 4648 第 10 节的官方示例。取前几条 —— 它们同时钉住「不带填充」这个选择。
  const vectors: Array<[string, string]> = [
    ["", ""],
    ["f", "MY"],
    ["fo", "MZXQ"],
    ["foo", "MZXW6"],
    ["foob", "MZXW6YQ"],
    ["fooba", "MZXW6YTB"],
    ["foobar", "MZXW6YTBOI"],
  ];

  for (const [plain, expected] of vectors) {
    const encoded = base32Encode(Buffer.from(plain, "ascii"));
    check(
      `base32Encode("${plain}") === "${expected}"`,
      encoded === expected,
      `得到 "${encoded}"`,
    );
  }

  check(
    "编码结果不含填充位 `=`",
    !base32Encode(Buffer.from("foobar", "ascii")).includes("="),
  );
}

{
  // 往返：编码再解码必须回到原字节。用随机内容而不是固定串，
  // 免得恰好只覆盖到「字节数能被 5 整除」那一种长度。
  const samples = [1, 2, 3, 4, 5, 19, 20, 21, 32, 64].map((n) =>
    Buffer.from(Array.from({ length: n }, (_, index) => (index * 37 + 11) & 0xff)),
  );

  for (const sample of samples) {
    const roundTrip = base32Decode(base32Encode(sample));
    check(`${sample.length} 字节往返一致`, roundTrip.equals(sample));
  }
}

{
  check("解码忽略大小写", base32Decode("mzxw6ytboi").equals(Buffer.from("foobar")));
  check("解码忽略空格", base32Decode("MZXW 6YTB OI").equals(Buffer.from("foobar")));
  check("解码忽略连字符", base32Decode("MZXW-6YTB-OI").equals(Buffer.from("foobar")));
  check("解码忽略结尾填充", base32Decode("MZXW6YTBOI======").equals(Buffer.from("foobar")));
  check("空串抛 invalid_secret", errorCodeOf(() => base32Decode("")) === "invalid_secret");
  check(
    "非法字符抛 invalid_secret",
    errorCodeOf(() => base32Decode("MZXW1")) === "invalid_secret",
    String(errorCodeOf(() => base32Decode("MZXW1"))),
  );
}

{
  const secret = generateTotpSecret();
  check("默认密钥 20 字节 → 32 个 base32 字符", secret.length === 32, String(secret.length));
  check("两次生成不同", generateTotpSecret() !== generateTotpSecret());
  check("生成的密钥能被解码回 20 字节", base32Decode(secret).length === 20);

  const formatted = formatTotpSecret(secret);
  check("展示分组后仍能解码回同一密钥", base32Decode(formatted).equals(base32Decode(secret)));
  check("分组是 4 个一组", formatted === secret.replace(/(.{4})/g, "$1 ").trim());
}

/* -------------------------------------------------------------------------- */
/* B. RFC 6238 附录 B 的官方测试向量                                            */
/* -------------------------------------------------------------------------- */

section("B. RFC 6238 附录 B 官方测试向量（8 位码）");

/*
  ⚠️ 下面的 base32 是**用 Python 的 base64.b32encode 独立算出来**再抄进来的，
  不是用被测的 `base32Encode` 生成的 —— 否则「编码器坏了」会让向量整体偏掉，
  而断言仍然全绿（两边一起错，恰好抵消）。这条判据值得写下来：
  **向量的输入也必须来自被测代码之外。**
*/
const RFC6238_VECTORS: Array<{
  algorithm: "SHA1" | "SHA256" | "SHA512";
  secret: string;
  cases: Array<[number, string]>;
}> = [
  {
    algorithm: "SHA1",
    // ASCII "12345678901234567890"（20 字节）
    secret: "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ",
    cases: [
      [59, "94287082"],
      [1111111109, "07081804"],
      [1111111111, "14050471"],
      [1234567890, "89005924"],
      [2000000000, "69279037"],
      [20000000000, "65353130"],
    ],
  },
  {
    algorithm: "SHA256",
    // ASCII "12345678901234567890123456789012"（32 字节）
    secret: "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZA",
    cases: [
      [59, "46119246"],
      [1111111109, "68084774"],
      [1111111111, "67062674"],
      [1234567890, "91819424"],
      [2000000000, "90698825"],
      [20000000000, "77737706"],
    ],
  },
  {
    algorithm: "SHA512",
    // ASCII "1234567890123456789012345678901234567890123456789012345678901234"（64 字节）
    secret:
      "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNA",
    cases: [
      [59, "90693936"],
      [1111111109, "25091201"],
      [1111111111, "99943326"],
      [1234567890, "93441116"],
      [2000000000, "38618901"],
      [20000000000, "47863826"],
    ],
  },
];

for (const vector of RFC6238_VECTORS) {
  for (const [seconds, expected] of vector.cases) {
    const actual = totpCode(vector.secret, seconds * 1000, {
      algorithm: vector.algorithm,
      digits: 8,
      periodSeconds: 30,
    });

    check(
      `${vector.algorithm} @ T=${seconds} → ${expected}`,
      actual === expected,
      `得到 ${actual}`,
    );
  }
}

{
  // 默认值是 SHA1 / 6 位 / 30 秒。别让「改了默认值」这件事悄悄发生。
  check("默认算法是 SHA1", DEFAULT_TOTP_PARAMETERS.algorithm === "SHA1");
  check("默认位数是 6", DEFAULT_TOTP_PARAMETERS.digits === 6);
  check("默认步长是 30 秒", DEFAULT_TOTP_PARAMETERS.periodSeconds === 30);

  // 6 位码必须是 6 个字符且带前导零（不是数字本身）。
  const code = totpCode(RFC6238_VECTORS[0].secret, 1111111109 * 1000);
  check("默认参数下是 6 位", code.length === 6, code);
  check("8 位向量截断后应等于它的末 6 位", code === "081804", code);
}

/* -------------------------------------------------------------------------- */
/* C. 时间步、窗口与防重放                                                      */
/* -------------------------------------------------------------------------- */

section("C. 时间步、窗口与防重放");

{
  check("0 秒落在第 0 步", timeStepFor(0) === 0);
  check("29.999 秒仍是第 0 步", timeStepFor(29_999) === 0);
  check("30 秒进入第 1 步", timeStepFor(30_000) === 1);
  check("59 秒是第 1 步", timeStepFor(59_000) === 1);
  check("60 秒进入第 2 步", timeStepFor(60_000) === 2);
  check("接受 Date", timeStepFor(new Date(59_000)) === 1);
  check("步长可变", timeStepFor(60_000, 60) === 1);
}

{
  const secret = RFC6238_VECTORS[0].secret;
  const now = 1_234_567_890_000;
  const current = totpCode(secret, now);

  check("当前码校验通过", verifyTotpCode(secret, current, { at: now })?.step === 41152263);

  // 上一步的码在默认窗口（±1）内应当仍然有效 —— 那是给客户端时钟漂移留的。
  const previous = totpCode(secret, now - 30_000);
  const previousHit = verifyTotpCode(secret, previous, { at: now });
  check("上一步的码在窗口内有效", previousHit?.step === 41152262, JSON.stringify(previousHit));

  const next = totpCode(secret, now + 30_000);
  const nextHit = verifyTotpCode(secret, next, { at: now });
  check("下一步的码在窗口内有效", nextHit?.step === 41152264, JSON.stringify(nextHit));

  // 两步之外（±60 秒）必须失效。这是窗口的**外边界**，最容易写松。
  check("上两步的码已失效", verifyTotpCode(secret, totpCode(secret, now - 60_000), { at: now }) === null);
  check("下两步的码已失效", verifyTotpCode(secret, totpCode(secret, now + 60_000), { at: now }) === null);

  // 窗口可以调宽 —— 证明它是参数，不是写死的。
  check(
    "窗口调成 2 之后，上两步的码重新有效",
    verifyTotpCode(secret, totpCode(secret, now - 60_000), { at: now, window: 2 })?.step === 41152261,
  );
}

{
  const secret = RFC6238_VECTORS[0].secret;
  const now = 1_234_567_890_000;
  const current = totpCode(secret, now);
  const step = timeStepFor(now);

  // 防重放：把「上一次成功用过的步」传进去，同一个码就不该再通过。
  // ⚠️ 判据是**严格大于** —— 传当前步时恰好等于，所以必须不通过。
  check(
    "minStep 挡住重放（同一个码第二次不通过）",
    verifyTotpCode(secret, current, { at: now, minStep: step }) === null,
  );
  check(
    "minStep 更小时，当前码仍通过",
    verifyTotpCode(secret, current, { at: now, minStep: step - 1 })?.step === step,
  );
  check(
    "minStep 传 null 表示不启用防重放",
    verifyTotpCode(secret, current, { at: now, minStep: null })?.step === step,
  );
}

{
  const secret = RFC6238_VECTORS[0].secret;
  const now = 1_234_567_890_000;
  const current = totpCode(secret, now);

  check("码不对返回 null，不抛", verifyTotpCode(secret, "000000", { at: now }) === null);
  check("长度不对返回 null", verifyTotpCode(secret, "12345", { at: now }) === null);
  check("长度过长返回 null", verifyTotpCode(secret, "1234567", { at: now }) === null);

  // ⚠️ 带空格/连字符的输入要能读 —— 用户从验证器复制出来的常常是 `123 456`。
  const spaced = `${current.slice(0, 3)} ${current.slice(3)}`;
  check(
    "带空格的码能读",
    verifyTotpCode(secret, spaced, { at: now })?.step === timeStepFor(now),
  );

  check("规范化去空格", normalizeTotpCode(" 123 456 ") === "123456");
  check("规范化去连字符", normalizeTotpCode("123-456") === "123456");
  check("空串抛 invalid_code", errorCodeOf(() => normalizeTotpCode("  ")) === "invalid_code");
  check("非数字抛 invalid_code", errorCodeOf(() => normalizeTotpCode("12a456")) === "invalid_code");
}

{
  // 密钥本身非法时**必须抛**，而不是安静地返回 null ——
  // 两者混淆会让「库里那一行坏了」表现为「用户一直输错码」。
  check(
    "非法密钥抛 invalid_secret",
    errorCodeOf(() => totpCode("!!!!", Date.now())) === "invalid_secret",
  );
}

/* -------------------------------------------------------------------------- */
/* D. 恢复码                                                                   */
/* -------------------------------------------------------------------------- */

section("D. 恢复码");

{
  const codes = generateRecoveryCodes();
  check("默认发 10 枚", codes.length === 10, String(codes.length));
  check("两批不相同", generateRecoveryCodes()[0] !== codes[0]);
  check("可以指定枚数", generateRecoveryCodes(3).length === 3);

  check(
    "形状是 XXXX-XXXX-XXXX-XXXX（16 位 + 3 个连字符）",
    codes.every((code) => /^[0-9A-Z]{4}(-[0-9A-Z]{4}){3}$/.test(code)),
    codes[0],
  );

  const alphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
  check(
    "不含易混字符 I / L / O / U",
    codes.every((code) => [...code.replace(/-/g, "")].every((character) => alphabet.includes(character))),
    codes[0],
  );

  const unique = new Set(codes);
  check("同一批里互不相同", unique.size === codes.length);
}

{
  // ⚠️ 生成与校验必须走同一条规范化路径。这里正面测易混字符：
  // 用户看着 `1` 抄成 `I`、看着 `0` 抄成 `O`，都应当仍然认得出来。
  const code = formatRecoveryCode("ABCD1234EFGH5678");

  check("规范化去掉连字符", normalizeRecoveryCode(code) === "ABCD1234EFGH5678");
  check("规范化转大写", normalizeRecoveryCode("abcd1234efgh5678") === "ABCD1234EFGH5678");
  check("规范化去空格", normalizeRecoveryCode("ABCD 1234 EFGH 5678") === "ABCD1234EFGH5678");
  check("I 映射回 1", normalizeRecoveryCode("ABCD1234EFGH567I") === "ABCD1234EFGH5671");
  check("L 映射回 1", normalizeRecoveryCode("ABCD1234EFGH567L") === "ABCD1234EFGH5671");
  check("O 映射回 0", normalizeRecoveryCode("OBCD1234EFGH5678") === "0BCD1234EFGH5678");
  check(
    "大小写与连字符混着来也对得上",
    normalizeRecoveryCode("abcd-1234-efgh-5678") === normalizeRecoveryCode("ABCD1234EFGH5678"),
  );

  check("空串抛 invalid_code", errorCodeOf(() => normalizeRecoveryCode("   ")) === "invalid_code");
  check(
    "位数不足抛 invalid_code",
    errorCodeOf(() => normalizeRecoveryCode("ABCD1234")) === "invalid_code",
  );
  check(
    "位数超出抛 invalid_code",
    errorCodeOf(() => normalizeRecoveryCode("ABCD1234EFGH56789")) === "invalid_code",
  );
  // ⚠️ U 不在表里（避免拼出脏字），所以它**没有**映射，应当被拒。
  check(
    "表外字符 U 被拒绝",
    errorCodeOf(() => normalizeRecoveryCode("UBCD1234EFGH5678")) === "invalid_code",
  );
}

{
  const code = "ABCD1234EFGH5678";

  check("哈希是 64 位十六进制（sha256）", /^[0-9a-f]{64}$/.test(hashRecoveryCode(code)));

  // ⚠️ 这一条是 D 段的核心：**同一个码的不同写法必须哈希到同一个值**，
  // 否则用户抄写时的书写习惯会让自己的恢复码失效。
  check(
    "带连字符与不带的哈希相同",
    hashRecoveryCode(formatRecoveryCode(code)) === hashRecoveryCode(code),
  );
  check("小写与大字写的哈希相同", hashRecoveryCode(code.toLowerCase()) === hashRecoveryCode(code));
  check(
    "易混字符写法的哈希相同",
    hashRecoveryCode("ABCD1234EFGH567I") === hashRecoveryCode("ABCD1234EFGH5671"),
  );
  check("不同的码哈希不同", hashRecoveryCode("ABCD1234EFGH5679") !== hashRecoveryCode(code));
}

/* -------------------------------------------------------------------------- */
/* E. otpauth:// URI                                                           */
/* -------------------------------------------------------------------------- */

section("E. otpauth:// URI");

{
  const secret = RFC6238_VECTORS[0].secret;
  const uri = otpauthUri({ secret, accountName: "me@example.com", issuer: "iCe ID" });

  check("协议是 otpauth://totp/", uri.startsWith("otpauth://totp/"), uri);

  const parsed = new URL(uri);
  check("secret 原样带出", parsed.searchParams.get("secret") === secret);
  check("issuer 带出", parsed.searchParams.get("issuer") === "iCe ID");
  check("algorithm 默认 SHA1", parsed.searchParams.get("algorithm") === "SHA1");
  check("digits 默认 6", parsed.searchParams.get("digits") === "6");
  check("period 默认 30", parsed.searchParams.get("period") === "30");
  check(
    "标签是 Issuer:Account（两段都编码过）",
    parsed.pathname === "/iCe%20ID:me%40example.com",
    parsed.pathname,
  );
}

{
  // ⚠️ 服务名或账号名里带冒号时，标签不能被拆成两段 —— 那是标签格式的分隔符。
  const uri = otpauthUri({
    secret: "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ",
    accountName: "a:b@example.com",
    issuer: "X:Y",
  });
  const parsed = new URL(uri);

  check("服务名里的冒号被编码", parsed.pathname.includes("X%3AY"), parsed.pathname);
  check("账号名里的冒号被编码", parsed.pathname.includes("a%3Ab%40example.com"), parsed.pathname);
  check("标签里只有一个未编码的冒号", (parsed.pathname.match(/:/g) ?? []).length === 1);
}

{
  const uri = otpauthUri({
    secret: "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ",
    accountName: "me",
    issuer: "站点",
    parameters: { algorithm: "SHA512", digits: 8, periodSeconds: 60 },
  });
  const parsed = new URL(uri);

  check("自定义算法带出", parsed.searchParams.get("algorithm") === "SHA512");
  check("自定义位数带出", parsed.searchParams.get("digits") === "8");
  check("自定义步长带出", parsed.searchParams.get("period") === "60");
  check("非 ASCII 服务名被百分号编码", uri.includes("%E7%AB%99%E7%82%B9"), uri);
}

/* -------------------------------------------------------------------------- */
/* 结果                                                                        */
/* -------------------------------------------------------------------------- */

/*
  ⚠️ **退出守卫。** 上面是顺序执行的顶层代码，中途任何一个没接住的异常都会让进程
  带着非零码退出 —— 而那**看起来和「断言失败」一模一样**（都是非零、都只有半截
  输出）。这个守卫把两者分开：没走到打印结果那一步，就明说「这是失败，不是通过」，
  而不是让人对着一截日志猜自己看到的到底是哪一种。

  这条抄自 `probe-identity-console.ts`。
*/
let reported = false;

process.on("exit", () => {
  if (!reported) {
    console.error("\n⚠️ 探针在打印结果之前就退出了 —— 那是失败，不是通过。");
    process.exitCode = 1;
  }
});

console.log(`\n结果：${passed + failures.length} 条断言 —— ${passed} 通过，${failures.length} 失败。`);

if (failures.length > 0) {
  console.log("\n失败清单：");
  for (const failure of failures) console.log(`  ✗ ${failure}`);
}

reported = true;
process.exit(failures.length === 0 ? 0 : 1);
