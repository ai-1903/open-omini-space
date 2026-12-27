import { randomInt } from "node:crypto";

/**
 * 管理员重置密码时用的随机口令。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么单独一个文件，而不是塞进 `password.ts`
 * ══════════════════════════════════════════════════════════════════════════
 * `password.ts` 管的是两件事：**怎么把口令变成散列**、**这个口令够不够强**。
 * 两条都与「怎么造一个口令」无关，而造口令目前只有后台用户管理一个调用方，
 * 用的还是一条**站主自己定的字符表**（见下）—— 混进去会让那个文件多出一份
 * 只对一条路径负责的约定。
 *
 * 放在 `lib/auth/` 下而不是 `lib/services/users.ts` 里，是因为它是**纯函数**：
 * 不查库、不认识任何一张表，因此可以被探针直接喂进来跑断言（见
 * `scripts/probe-users-console.ts`）。
 */

/**
 * 口令字符表。
 *
 * ── 它是站主 2026-09-12 定的 ─────────────────────────────────────────────
 * 「5 组 5 字符的大写字母 + 数字，生成时不包含 I、V、O、U、A、0、1」。
 *
 * 排除 `I` / `O` / `0` / `1` 是这类表的老规矩：手抄时它们与 `l` / `O` / `0` / `1`
 * 分不开。`A` / `U` / `V` 也被排除了 —— 理由没人写下来过，但照做：
 * **站主要改这张表时只改这一行**，下面那条断言会拦住「不小心把它改成一个
 * 认不出的形状」这种改法。
 *
 * ⚠️ **表里只放 ASCII 大写字母与数字。** 密码框在小键盘、IME、终端里都会被输入，
 * 而一个全角字符或连字符混进来时，用户看到的口令和实际能用的口令不是同一串。
 */
export const RESET_PASSWORD_ALPHABET = "BCDEFGHJKLMNPQRSTWXYZ23456789";

/** 几组。 */
export const RESET_PASSWORD_GROUPS = 5;

/** 每组几个字符。 */
export const RESET_PASSWORD_GROUP_SIZE = 5;

/**
 * 造一个随机口令，形如 `K7M2P-QX9RT-...`。
 *
 * ── 为什么用 `node:crypto` 的 `randomInt` 而不是 `Math.random()` ──────────
 * `Math.random()` 是**可预测**的伪随机（V8 里是 xorshift128+，看见若干连续输出
 * 就能推出后面的）。这个口令是**一时没法登录的人唯一的凭据** —— 谁猜中它，
 * 谁就拿到了那个账号。密码学随机源在这里不是洁癖，是这个功能的全部意义。
 *
 * `randomInt(n)` 取 `[0, n)` 上的**均匀**整数（内部拒绝采样，没有取模偏差），
 * 所以 `alphabet[randomInt(len)]` 每一位都是均匀的。
 *
 * ── 分组只影响显示 ──────────────────────────────────────────────────────
 * 连字符是给人读的（对着念、抄下来）。校验时不做任何处理 —— 它就是口令的一部分，
 * 用户原样输入即可。这与恢复密钥那条「规范化在服务端做」的约定**不同**，
 * 而差别是刻意的：恢复密钥是**用户手里已有的东西**，得容忍手抄变形；
 * 这一串是**刚显示给他看的**，照抄即可，多一层规范化只会多一处可错的代码。
 */
export function generateResetPassword(): string {
  const total = RESET_PASSWORD_GROUPS * RESET_PASSWORD_GROUP_SIZE;
  const chars: string[] = [];

  for (let index = 0; index < total; index += 1) {
    /*
      下面的 `!` 是安全的：`randomInt(len)` 的值域就是 `[0, len)`，
      取不到 `undefined`。TS 开了 `noUncheckedIndexedAccess`，它看不到那一层。
    */
    chars.push(RESET_PASSWORD_ALPHABET[randomInt(RESET_PASSWORD_ALPHABET.length)]!);
  }

  const groups: string[] = [];
  for (let start = 0; start < chars.length; start += RESET_PASSWORD_GROUP_SIZE) {
    groups.push(chars.slice(start, start + RESET_PASSWORD_GROUP_SIZE).join(""));
  }

  return groups.join("-");
}
