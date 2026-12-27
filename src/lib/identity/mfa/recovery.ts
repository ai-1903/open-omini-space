import { randomBytes } from "node:crypto";

import { hashSecret } from "@/lib/identity/crypto";

import { invalidCode } from "./errors";

/*
  恢复码 —— 第二因素的**最后一扇门**。

  ══════════════════════════════════════════════════════════════════════════
  它存在的理由，以及它为什么不能省
  ══════════════════════════════════════════════════════════════════════════
  开了 TOTP 之后，那个六位数来自一台**用户可能弄丢、弄坏、刷机、或是卖掉**的设备。
  没有恢复码的话，「手机掉了」就等于「账号永久丢失」—— 而且没有任何人能救，
  因为服务端从头到尾都算不出用户手里那台设备上的码。

  所以恢复码不是「额外的便利」，它是**开启第二因素的前提条件**：
  接受「必须多带一样东西」的代价，换来的是「不会因为丢了一样东西而全丢」。

  ── 与 TOTP 密钥的关键区别：这里存散列 ────────────────────────────────────
  恢复码校验只需要「比对」，不需要还原 —— 所以照全项目的规矩只存 `sha256`，
  明文只在生成那一刻返回一次。这与 TOTP 密钥必须可逆加密恰成对照（见 schema 里
  那段注释），两者的差别只有一个：**服务端要不要能把它还原出来**。

  ── 纯函数 ────────────────────────────────────────────────────────────────
  不碰数据库、不碰请求上下文。发码与规范化分开，所以「生成的码」与「用户敲进来的
  码」走的是同一条规范化路径 —— 这正是两者能对得上的唯一保证。
*/

/**
 * Crockford base32 的字母表。
 *
 * ⚠️ **它刻意没有 `I` `L` `O` `U`**，这是这张表全部的卖点：
 * 手工抄写时 `I`/`1`、`L`/`1`、`O`/`0` 是最经典的两组混淆，而 `U` 被去掉是为了
 * 避免拼出脏字。字符集里没有它们，就不会抄出它们。
 *
 * 📌 顺带一提：项目里另一处用 base32 的地方（TOTP 的密钥）用的是 **RFC 4648**
 * 那个带 `I`/`L`/`O`/`U` 的字母表 —— 那**不是**不一致，而是不能换：
 * TOTP 的密钥由验证器应用解码，必须按 RFC 4648 来。
 */
const RECOVERY_ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

/** 每枚码的字符数。16 × 5 bit = **80 bit**。 */
const CODE_LENGTH = 16;

/** 每 4 个字符一组，只为了读得下来。 */
const GROUP_SIZE = 4;

/** 一次发几枚。站主对标的是 Google / Apple 那套，10 枚是通用做法。 */
export const RECOVERY_CODE_COUNT = 10;

/**
 * 生成一批恢复码，已按 `XXXX-XXXX-XXXX-XXXX` 分好组。
 *
 * ⚠️ **调用方必须在返回后立刻把它们交给用户，并且只交这一次。**
 * 库里存的是散列，服务端再也拼不回明文 —— 这不是「暂时没做读取接口」，
 * 是**做不到**。所以「列表里能再看一眼恢复码」这种需求不存在。
 *
 * 80 bit 的强度判断：这枚码只在**已经证明过密码**之后才被接受，且一次性、
 * 有次数限制。2^80 次在线猜测在任何限流下都不是可达量级。
 */
export function generateRecoveryCodes(count = RECOVERY_CODE_COUNT): string[] {
  return Array.from({ length: count }, () => formatRecoveryCode(generateOne()));
}

/** 生成一枚裸码（不带分组符）。 */
function generateOne(): string {
  // 16 个字符 × 5 bit = 80 bit = 10 字节，正好整除，不必处理余位。
  const bytes = randomBytes((CODE_LENGTH * 5) / 8);

  let output = "";

  for (let index = 0; index < CODE_LENGTH; index += 1) {
    // 从比特流里每 5 位取一个下标。10 字节 80 位，取 16 次刚好用完。
    const bitOffset = index * 5;
    const byteOffset = Math.floor(bitOffset / 8);
    const shift = 8 - 5 - (bitOffset % 8);

    const window =
      shift >= 0
        ? (bytes[byteOffset] >> shift) & 31
        : ((bytes[byteOffset] << -shift) | (bytes[byteOffset + 1] >> (8 + shift))) & 31;

    output += RECOVERY_ALPHABET[window];
  }

  return output;
}

/** 按 4 个一组加连字符。展示用。 */
export function formatRecoveryCode(code: string): string {
  const canonical = normalizeRecoveryCode(code);

  return canonical.replace(new RegExp(`(.{${GROUP_SIZE}})`, "g"), "$1-").replace(/-$/, "");
}

/**
 * 把用户敲进来的码规范化成**库里那份哈希的原文**。
 *
 * ⚠️ **这个函数是接口的一部分。** 生成、校验、比对三条路径必须都走它 ——
 * 任何一处自己写一遍「去掉横杠再大写」，都会在某个字符上分叉，
 * 而那种分叉的表现是「码明明是对的却一直说不匹配」。
 *
 * 三步：大写 → 去掉所有非字母数字 → 按 Crockford 的规则把认错的字符映射回来。
 *
 * ⚠️ 最后那步**只在解码时做**（Crockford 的规则就是「编码时不产生易混字符，
 * 解码时容忍它们」）。所以 `I`/`L` 落回 `1`、`O` 落回 `0` —— 用户看着 `1`
 * 抄成了 `I`，仍然能进去。
 */
export function normalizeRecoveryCode(input: string): string {
  const mapped = input
    .toUpperCase()
    .replace(/[^0-9A-Z]/g, "")
    .replace(/[IL]/g, "1")
    .replace(/O/g, "0");

  if (mapped.length === 0) invalidCode("恢复码是空的。");

  /*
    ⚠️ 长度不符要挡住，理由与 TOTP 那边一样：库里那个唯一索引上是 sha256，
    多一位少一位都会算出完全不同的哈希。差别在于这里**必须抛**而不是返回 null ——
    调用方拿到的是「一个格式就不对的码」，那是输入错误，不是「猜错了」。
  */
  if (mapped.length !== CODE_LENGTH) {
    invalidCode(`恢复码应当是 ${CODE_LENGTH} 位。`);
  }

  for (const character of mapped) {
    if (!RECOVERY_ALPHABET.includes(character)) {
      invalidCode(`恢复码里出现了不该有的字符「${character}」。`);
    }
  }

  return mapped;
}

/**
 * 恢复码的入库形态。
 *
 * 复用 `crypto.ts` 的 `hashSecret`（就是 `sha256Hex`），**不另写一份** ——
 * 全项目「一切密钥只存 sha256」这条规矩的落点就是那个函数，
 * 在别处再写一次 `createHash("sha256")` 的话，将来它要换算法就换不动了。
 */
export function hashRecoveryCode(code: string): string {
  return hashSecret(normalizeRecoveryCode(code));
}
