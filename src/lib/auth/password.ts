import "server-only";

import {
  randomBytes,
  scrypt as scryptCallback,
  timingSafeEqual,
  type ScryptOptions,
} from "node:crypto";
import { promisify } from "node:util";

import {
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
} from "@/lib/auth/password-constants";

/**
 * `promisify` 会把重载签名压扁，只保留第一个（不带 options 的那个），
 * 因此这里显式标注我们实际用的形态。
 */
const scrypt = promisify(scryptCallback) as (
  password: string | Buffer,
  salt: string | Buffer,
  keylen: number,
  options: ScryptOptions,
) => Promise<Buffer>;

/**
 * 口令散列。
 *
 * 用 Node 内置的 scrypt，而不是 argon2 / bcrypt：本项目在容器里构建，
 * 原生模块会引入一整套编译依赖，而 scrypt 是内置的、内存硬（memory-hard）
 * 的 KDF，对离线爆破的抵抗力足够。
 *
 * 存储格式：`scrypt$N$r$p$salt$hash`
 * 参数写进字符串里，因此日后调参不会让旧口令失效 —— 校验时读的是这条记录
 * 自己的参数。这是可演进的关键：不解码就无法调参的设计迟早要强制所有人改密码。
 */

const N = 16384; // CPU/内存开销，2^14
const r = 8; // 块大小
const p = 1; // 并行度
const KEY_LENGTH = 64;
const SALT_LENGTH = 16;

/** 生成 `scrypt$N$r$p$salt$hash` 形式的散列。 */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(SALT_LENGTH);
  const derived = (await scrypt(password.normalize("NFKC"), salt, KEY_LENGTH, {
    N,
    r,
    p,
  })) as Buffer;

  return [
    "scrypt",
    N,
    r,
    p,
    salt.toString("base64"),
    derived.toString("base64"),
  ].join("$");
}

/**
 * 校验口令。
 *
 * 一律用 `timingSafeEqual` 比对，不用 `===` —— 字符串比较会在第一个不同的
 * 字节处提前返回，攻击者能据此逐字节推断散列值（时序侧信道）。
 *
 * 格式不认识、或任何一步解析失败，都返回 false 而不是抛错：一处坏数据不该
 * 让整个登录接口 500。
 */
export async function verifyPassword(
  password: string,
  stored: string,
): Promise<boolean> {
  try {
    const parts = stored.split("$");
    if (parts.length !== 6 || parts[0] !== "scrypt") return false;

    const [, nRaw, rRaw, pRaw, saltB64, hashB64] = parts;

    const costN = Number(nRaw);
    const costR = Number(rRaw);
    const costP = Number(pRaw);

    if (!Number.isFinite(costN) || !Number.isFinite(costR) || !Number.isFinite(costP)) {
      return false;
    }

    const salt = Buffer.from(saltB64, "base64");
    const expected = Buffer.from(hashB64, "base64");

    /*
      长度检查必须在这里，而且不能只靠下面的 timingSafeEqual。

      `Buffer.from` 遇到不合法的 base64 会**静默返回空 Buffer**，不抛错。
      如果不拦住，`expected.length` 就是 0，scrypt 会以 keylen=0 派生出另一个
      空 Buffer，两个空 Buffer 相等 —— 于是任意口令都能通过校验。一条损坏的
      散列记录就等于一个万能钥匙。

      （这是实测发现的：`scrypt$16384$8$1$@@@$@@@` 曾让任意口令返回 true。）
    */
    if (salt.length !== SALT_LENGTH) return false;
    if (expected.length !== KEY_LENGTH) return false;

    // 成本参数也要设上限，否则数据库里一个 N=2^30 的值就能让校验卡死进程。
    if (costN < 2 || costN > 1 << 20) return false;
    if (costR < 1 || costR > 32) return false;
    if (costP < 1 || costP > 16) return false;

    const derived = await scrypt(password.normalize("NFKC"), salt, KEY_LENGTH, {
      N: costN,
      r: costR,
      p: costP,
    });

    return timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

/**
 * 口令强度要求。
 *
 * 只强制长度与常见弱口令，不强制"必须有大写+数字+符号" —— 那类规则会把
 * 用户推向 `Password1!` 这样的可预测组合，实际熵反而更低。
 *
 * 长度常量定义在 `password-constants.ts`，因为客户端表单也要用，而本模块
 * 含 `server-only`。
 */
export { PASSWORD_MIN_LENGTH, PASSWORD_MAX_LENGTH };

const COMMON_WEAK = new Set([
  "password",
  "password1",
  "12345678",
  "123456789",
  "qwertyui",
  "admin123",
  "letmein1",
  "iloveyou",
]);

export function checkPasswordStrength(password: string): string | null {
  if (password.length < PASSWORD_MIN_LENGTH) {
    return `密码至少需要 ${PASSWORD_MIN_LENGTH} 位。`;
  }

  if (password.length > PASSWORD_MAX_LENGTH) {
    return `密码不能超过 ${PASSWORD_MAX_LENGTH} 位。`;
  }

  if (COMMON_WEAK.has(password.toLowerCase())) {
    return "此密码过于常见，请更换。";
  }

  // 全部相同字符（aaaaaaaa）没有实际熵。
  if (/^(.)\1+$/.test(password)) {
    return "密码不能是重复的单个字符。";
  }

  return null;
}
