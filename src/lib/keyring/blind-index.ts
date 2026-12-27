/**
 * 盲索引：把「按明文等值查」变成「按不可逆的索引值等值查」。
 *
 * ── 其解决什么 ---
 * 邮箱一旦加密，`lower(email) = ?` 此类查询就用不上了（同一个明文每次的密文都不同，
 * 而且库里也读不出明文来比较）。于是另存一列索引值：
 *
 *     email_index = HMAC-SHA256(blindIndexKey(), "users.email" + NUL + 归一化明文)
 *
 * 查的时候拿同一把钥匙算出同一个索引值，按索引列查。索引值不可逆，所以库被
 * 单独拿走时看不出原文。
 *
 * ── 其换来的与付出的 ---
 *   · 换来：唯一性索引、等值查找、限流计数都能照旧建立在索引列上；
 *   · 付出：泄露等值模式（两个索引值相同 = 两个明文相同），而且低熵值（邮箱、
 *     17 位数字 ID）能被持有索引钥匙的人离线枚举。属该条路的固有代价，不是
 *     实现缺陷 —— 见 `keys.ts` 里 BLIND_INDEX_PURPOSE 该段。
 *
 * ── 归一化是判据的一部分 ---
 * `normalizeIndexValue()` 必须与写入端、查询端用同一个：写的时候归一化，
 * 查的时候也归一化，否则同一个邮箱会算出两个索引值，症状是「明明注册过却说没注册」。
 * 归一化的口径与旧索引 `lower(email)` 一致：去首尾空白 + 转小写。
 */

import { createHmac } from "node:crypto";

import { blindIndexKey } from "./keys";

/**
 * 索引值的归一化口径。写入与查询必须都走同一个函数。
 */
export function normalizeIndexValue(value: string): string {
  return value.trim().toLowerCase();
}

/**
 * 算一个索引值。`namespace` 把不同用途隔开（同一个明文在不同列上得到不同索引值），
 * 例如 `"users.email"` 与 `"email_verifications.email"`。
 *
 *  `namespace` 参与 HMAC 输入，所以其上线后不可更改 —— 改了等于全站索引列一起
 * 失效。分隔符用 NUL：邮箱里不可能出现其，于是 `("a", "bc")` 与 `("ab", "c")`
 * 不会撞到同一个索引值。
 */
export function blindIndex(namespace: string, value: string): string {
  const hmac = createHmac("sha256", blindIndexKey());

  hmac.update(namespace);
  hmac.update("\0");
  hmac.update(normalizeIndexValue(value));

  return hmac.digest("base64url");
}

/**
 * 算索引值，算不出来时返回 `null`。
 *
 * 唯一的失败原因是主密钥没配（`requireSystemKey()` 抛）。该时不能让查询直接
 * 失败：读路径上还有旧明文列可以退回（加列与切换之间的过渡期）。所以返回 null，
 * 由调用方决定退回明文列 —— 过渡期里「主密钥没配」只该表现为「查得慢一点」，
 * 不该表现为「登不进来」。
 */
export function tryBlindIndex(namespace: string, value: string): string | null {
  try {
    return blindIndex(namespace, value);
  } catch {
    return null;
  }
}
