import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

import { invalidCode, invalidSecret } from "./errors";

/*
  TOTP（RFC 6238）与它脚下的 base32（RFC 4648）。

  ══════════════════════════════════════════════════════════════════════════
  这个文件是**纯函数**：不碰数据库、不碰请求上下文、不读任何设置。
  ══════════════════════════════════════════════════════════════════════════
  与 `lib/settings/encryption.ts` 同一个形状 —— 密码学原语单独一层，好被探针
  直接喂官方向量（RFC 6238 附录 B 那八组）而不必建一个用户、开一个会话。

  ⚠️ **不引第三方包。** 一个 HMAC 加一次动态截断，`node:crypto` 全都有；
  引包换来的是「多一个供应链面」，而不是「少写三十行」。

  ⚠️ **本文件里的一切都不可信，输入全都来自用户**：`secret` 可能是他手抄错了
  一位的 base32，`code` 可能是他粘进来的带空格版本。所以两者都先规范化，且
  规范化失败要抛**具体**的错误码 —— 见 `errors.ts` 里那条「码要稳定且有限」。
*/

/* -------------------------------------------------------------------------- */
/* 参数                                                                        */
/* -------------------------------------------------------------------------- */

/**
 * HMAC 的散列算法。**大写**，与 `node:crypto` 的 `createHmac` 同名。
 *
 * ⚠️ 只列这三个。`createHmac` 接受任意 OpenSSL 摘要名，而开放那个字符串等于
 * 把「用户可控的算法名」交给密码学库 —— RFC 6238 只定义了这三种，
 * 超出范围的应当在这里就被挡住。
 */
export type TotpAlgorithm = "SHA1" | "SHA256" | "SHA512";

export type TotpParameters = {
  algorithm: TotpAlgorithm;
  /** 验证码位数，6–8。 */
  digits: number;
  /** 时间步长（秒）。 */
  periodSeconds: number;
};

/**
 * 出厂默认值 —— 也正是 RFC 6238 附录 B 那组互操作测试向量用的参数。
 *
 * ⚠️ **它们会被逐行写进数据库**（`identity_totp_credentials` 的三列），
 * 而不是每次校验时现读这个常量。理由见 schema 里那段注释：将来把默认值调强时，
 * 老密钥必须仍按**当初**的参数校验，否则升级那一刻所有已开启的人被锁在门外。
 * 所以这里的默认值只用于**新签发**，永远不用于解释一条已存在的记录。
 */
export const DEFAULT_TOTP_PARAMETERS: TotpParameters = {
  algorithm: "SHA1",
  digits: 6,
  periodSeconds: 30,
};

/** 校验时允许前后各偏移几步。1 步 = ±30 秒，覆盖客户端的时钟漂移。 */
export const DEFAULT_TOTP_WINDOW = 1;

/** 共享密钥的字节数。160 bit 是 RFC 4226 第 4 节建议的下限。 */
const SECRET_BYTES = 20;

/* -------------------------------------------------------------------------- */
/* base32                                                                      */
/* -------------------------------------------------------------------------- */

/** RFC 4648 的字母表。⚠️ **没有 `=` 填充位** —— 见 `base32Encode` 的说明。 */
const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

/**
 * 编码成 **不带填充** 的大写 base32。
 *
 * ⚠️ **不带 `=`。** otpauth 的实践（Google Authenticator、1Password、Apple
 * 密码都是这样）是不带填充的，而 RFC 4648 允许带。带上之后**多数应用仍能识别**，
 * 于是这个选择看起来无所谓 —— 直到某个应用不识别，而用户看到的是「密钥无效」，
 * 根本不会想到是填充位的锅。既然两种都合法，选用户那边更常见的那个。
 */
export function base32Encode(bytes: Uint8Array): string {
  let buffer = 0;
  let bits = 0;
  let output = "";

  for (const byte of bytes) {
    buffer = (buffer << 8) | byte;
    bits += 8;

    while (bits >= 5) {
      output += BASE32_ALPHABET[(buffer >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }

  // 剩下的不足 5 位，左移到高位再取一次 —— 这是「补零到字节边界」的等价写法。
  if (bits > 0) output += BASE32_ALPHABET[(buffer << (5 - bits)) & 31];

  return output;
}

/**
 * 解码 base32。**刻意宽容**：大小写、空格、连字符、结尾的 `=` 全接受。
 *
 * ⚠️ 宽容不是偷懒，是因为这个串要**经过人的手**：用户从屏幕上抄到纸上、再从纸上
 * 敲进验证器应用，中间会掺进空格、会把 `l` 写成 `1`、会连着 `=` 一起复制。
 * 严格按 RFC 只认大写无空格的话，这些全都是「密钥无效」——
 * 而它们其实完全是同一个密钥。
 *
 * 分组符（`-`）与空白是**我们自己在展示时加的**（让 32 个字符读得下来），
 * 所以必须能读回来。
 */
export function base32Decode(input: string): Buffer {
  const cleaned = input
    .toUpperCase()
    .replace(/[\s-]/g, "")
    .replace(/=+$/, "");

  if (cleaned.length === 0) invalidSecret("密钥是空的。");

  let buffer = 0;
  let bits = 0;
  const output: number[] = [];

  for (const character of cleaned) {
    const index = BASE32_ALPHABET.indexOf(character);

    if (index === -1) {
      invalidSecret(`密钥里出现了 base32 之外的字符「${character}」。`);
    }

    buffer = (buffer << 5) | index;
    bits += 5;

    if (bits >= 8) {
      output.push((buffer >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }

  return Buffer.from(output);
}

/** 生成一枚新的共享密钥，编码成 base32。 */
export function generateTotpSecret(bytes = SECRET_BYTES): string {
  return base32Encode(randomBytes(bytes));
}

/**
 * 把密钥按 4 个字符一组分开，只为了**读得下来**。
 *
 * ⚠️ 分组符是**展示层**的东西，不是密钥的一部分 —— 所以 `base32Decode` 必须
 * 能把它去掉。反过来说，「库里的密钥」永远是不带分组符的那个原串，展示时现算。
 */
export function formatTotpSecret(secret: string): string {
  return secret.replace(/(.{4})/g, "$1 ").trim();
}

/* -------------------------------------------------------------------------- */
/* 生成与校验                                                                  */
/* -------------------------------------------------------------------------- */

/**
 * 某一时刻落在第几个时间步。
 *
 * ⚠️ 用 `Math.floor` 而不是四舍五入：时间步是**左闭右开**的区间，四舍五入会让
 * 窗口边界处出现两个相邻步各占半秒的怪状态。
 */
export function timeStepFor(
  at: number | Date,
  periodSeconds = DEFAULT_TOTP_PARAMETERS.periodSeconds,
): number {
  const milliseconds = at instanceof Date ? at.getTime() : at;

  return Math.floor(milliseconds / 1000 / periodSeconds);
}

/**
 * 算出某个时间步的验证码。
 *
 * RFC 4226 的动态截断：HMAC 的最后 4 bit 决定从第几个字节开始取 4 个字节，
 * 再按位数取模 —— 这样每一位都是均匀的，而不是简单截断（后者高位偏斜）。
 */
export function totpCode(
  secret: string,
  at: number | Date = Date.now(),
  parameters: Partial<TotpParameters> = {},
): string {
  const { algorithm, digits, periodSeconds } = { ...DEFAULT_TOTP_PARAMETERS, ...parameters };
  const step = timeStepFor(at, periodSeconds);

  return totpCodeForStep(secret, step, { algorithm, digits, periodSeconds });
}

/** `totpCode` 的内核：直接按**时间步**算，绕过时间换算。校验路径要走这个。 */
function totpCodeForStep(
  secret: string,
  step: number,
  parameters: TotpParameters,
): string {
  const key = base32Decode(secret);

  // 时间步是 64 位大端整数。JS 的 number 到 2^53 都能精确表示，
  // 而 2^53 个 30 秒 ≈ 85 亿年 —— 够用，不必上 BigInt。
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));

  const digest = createHmac(parameters.algorithm, key).update(counter).digest();

  const offset = digest[digest.length - 1] & 0x0f;
  const truncated =
    ((digest[offset] & 0x7f) << 24) |
    (digest[offset + 1] << 16) |
    (digest[offset + 2] << 8) |
    digest[offset + 3];

  return String(truncated % 10 ** parameters.digits).padStart(parameters.digits, "0");
}

/** 规范化用户输入的验证码：去掉空格与连字符。**非数字一律拒绝。** */
export function normalizeTotpCode(input: string): string {
  const cleaned = input.replace(/[\s-]/g, "");

  if (cleaned.length === 0) invalidCode("验证码是空的。");
  if (!/^\d+$/.test(cleaned)) invalidCode();

  return cleaned;
}

/**
 * 校验一枚验证码。**命中就返回它对应的时间步，没命中返回 `null`。**
 *
 * ── 为什么返回步号，而不是一个布尔值 ──────────────────────────────────────
 * 调用方拿到步号才能写回 `last_used_step`（防重放）。返回布尔值的话，
 * 调用方还得自己再算一次「刚才那个码是哪一步的」—— 那就是同一件事的第二份实现，
 * 而两份实现迟早会在窗口边界处给出不同的答案。
 *
 * ── 为什么「不命中」不是错误 ──────────────────────────────────────────────
 * 用户输错一位是**日常**，不是异常。抛异常会让调用方用 `try/catch` 表达一个
 * 正常的二分支，而且很容易顺手把「密钥非法」也一起吞掉 —— 那个才是真异常。
 * 所以：**输入本身有问题（不是数字、密钥不是 base32）才抛**，码不对只是 `null`。
 *
 * ⚠️ `minStep` 就是防重放的那道闸：传上一次成功用过的步号，**只接受严格更大的**。
 * 同一个六位数在它 30 秒的窗口内可以被重复提交，没有这道闸的话，一个被偷看到的
 * 码（肩窥、截屏、日志）在窗口内仍然有效。
 */
export function verifyTotpCode(
  secret: string,
  code: string,
  options: {
    at?: number | Date;
    /** 前后各允许偏移几步。 */
    window?: number;
    parameters?: Partial<TotpParameters>;
    /** 只接受**严格大于**这个步号的命中。传上一次成功的步号。 */
    minStep?: number | null;
  } = {},
): { step: number } | null {
  const parameters = { ...DEFAULT_TOTP_PARAMETERS, ...options.parameters };
  const window = options.window ?? DEFAULT_TOTP_WINDOW;
  const center = timeStepFor(options.at ?? Date.now(), parameters.periodSeconds);
  const expectedLength = parameters.digits;

  const submitted = normalizeTotpCode(code);

  /*
    ⚠️ **长度不符就直接返回，不进 HMAC。** 不只是省一次计算：`timingSafeEqual`
    在长度不等时**抛异常**（它拒绝比较不同长度的缓冲区），所以这里必须先挡住。
  */
  if (submitted.length !== expectedLength) return null;

  let matched: number | null = null;

  /*
    ⚠️ **不提前 return。** 窗口内每个候选步都要算完、都要比较一次 ——
    提前退出会让「第 1 个候选就命中」比「第 3 个才命中」快一截，
    于是一个能反复提问的人可以从响应时间反推出「正确的那一步离现在多远」。
    窗口只有 3 步时这点差别微不足道，但正确的形状不该因为「这里量不出来」而写错。
  */
  for (let offset = -window; offset <= window; offset += 1) {
    const step = center + offset;

    if (options.minStep !== null && options.minStep !== undefined && step <= options.minStep) {
      continue;
    }

    const candidate = totpCodeForStep(secret, step, parameters);

    if (constantTimeEquals(candidate, submitted) && matched === null) {
      matched = step;
    }
  }

  return matched === null ? null : { step: matched };
}

/**
 * 定长字符串的常量时间比较。
 *
 * 抄 `lib/identity/crypto.ts` 里 `verifySecret` 的做法：长度不等先返回 `false`
 * （长度本身不是秘密 —— 验证码永远是 6 位），相等才交给 `timingSafeEqual`。
 */
function constantTimeEquals(left: string, right: string): boolean {
  const a = Buffer.from(left);
  const b = Buffer.from(right);

  if (a.length !== b.length) return false;

  return timingSafeEqual(a, b);
}

/* -------------------------------------------------------------------------- */
/* otpauth:// URI                                                              */
/* -------------------------------------------------------------------------- */

/**
 * 生成验证器应用认的那条 `otpauth://` 链接。
 *
 * ⚠️ **它带着密钥原文。** 这一条串等同于密码：谁截图到它，谁就能生成有效的码。
 * 所以它只在**开启那一刻**返回一次，之后任何读取路径都不许再拼它出来
 * （与 client secret、恢复码同一条规矩）。服务层那边有对应的守卫。
 *
 * 标签的形状 `Issuer:Account` 是 Key URI Format 约定的：验证器应用从**标签**里
 * 拆出所属服务并分组，而 `issuer` 查询参数是给不认识标签格式的应用兜底的。
 * 两个都写，历史上有应用只读其中一个。
 */
export function otpauthUri(input: {
  secret: string;
  /** 展示在验证器里的账号名（本站用邮箱或用户名）。 */
  accountName: string;
  /** 服务名 —— 一般就是站点名。 */
  issuer: string;
  parameters?: Partial<TotpParameters>;
}): string {
  const { algorithm, digits, periodSeconds } = {
    ...DEFAULT_TOTP_PARAMETERS,
    ...input.parameters,
  };

  /*
    ⚠️ 标签里的冒号是**分隔符**，所以服务名与账号名里的冒号必须先编码掉，
    否则「A:B」这个名字的账号会被验证器读成「服务 A、账号 B」。
    `encodeURIComponent` 会把 `:` 编成 `%3A`，正好。
  */
  const label = `${encodeURIComponent(input.issuer)}:${encodeURIComponent(input.accountName)}`;

  const query = new URLSearchParams({
    secret: input.secret,
    issuer: input.issuer,
    algorithm,
    digits: String(digits),
    period: String(periodSeconds),
  });

  return `otpauth://totp/${label}?${query.toString()}`;
}
