/**
 * 封装与解开 —— **最底层的密码学原语，纯函数、不碰数据库、不碰主密钥**。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么它在 `lib/keyring/` 而不是 `lib/settings/`
 * ══════════════════════════════════════════════════════════════════════════
 *
 * 这几个函数原来住在 `lib/settings/encryption.ts`。它们**从来没有**属于设置 ——
 * 设置只是当时唯一的调用方。现在密钥环也要用它们（包钥匙、解钥匙），而密钥环
 * 在层次上**比设置更靠下**（设置里那些密文最终由密钥环的钥匙保护）。
 *
 * 留原地的后果是：密钥环要去 import 设置模块，而设置模块又要回头 import 密钥环
 * —— 一个循环，或者一份为了绕开它而抄出来的副本。**抄一份密码学原语是最坏的那种
 * 重复**：两份会各自漂移，而漂移的表现是「一半数据解不开」。
 *
 * 所以挪到这里：**谁在下面，谁拥有原语。**
 *
 * ⚠️ 密文格式与 `lib/identity/crypto.ts` 里那套**一字不差**（`enc:v1:` 前缀 +
 * `iv|tag|ciphertext`）—— 那是刻意的，见 `SEALED_PREFIX` 的注释。
 */

import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

/**
 * 密文前缀。
 *
 * ⚠️ **与 `lib/identity/crypto.ts` 的值一字不差**，而且是刻意的：两边判
 * 「这个值加没加密」用的是同一个判据，将来收敛成一套时不必迁移数据。
 *
 * ⚠️ 但**密钥不同**：那边的密文由 SYSTEM_KEY 直接派生的密钥保护，这边的由密钥环
 * 里的某一把保护。所以把一边的密文喂给另一边的解密函数会「认证失败」而不是静默
 * 出错 —— GCM 的认证标签在兜底。
 */
export const SEALED_PREFIX = "enc:v1:";

/** 这个值看起来是加密过的吗。未加密的值不带前缀，所以判据就是前缀。 */
export function looksSealed(value: string): boolean {
  return value.startsWith(SEALED_PREFIX);
}

/**
 * AES-256-GCM 加密。
 *
 * GCM 而不是 CBC：它自带完整性校验（认证标签），密文被篡改时解密会**抛错**，
 * 而不是悄悄返回一段垃圾。对钥匙这类数据，「静默返回错误的东西」比「报错」危险得多。
 *
 * 布局固定为 `iv(12) | tag(16) | ciphertext`，解密方按同一个长度切片。
 */
export function seal(plaintext: Buffer, key: Buffer): string {
  const iv = randomBytes(12); // GCM 的推荐长度，不是 16
  const cipher = createCipheriv("aes-256-gcm", key, iv);

  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();

  return `${SEALED_PREFIX}${Buffer.concat([iv, tag, ciphertext]).toString("base64")}`;
}

/**
 * 解密。**输入必须带前缀**（先用 `looksSealed` 判断）。
 *
 * 前缀不对、版本不认识、认证标签对不上 —— 三种情况都抛错，**没有「返回原文」这种
 * 兜底**。一个会静默返回原文的解密函数，在钥匙轮换出错时会让整个站点悄悄用错误的
 * 钥匙继续跑。
 */
export function open(payload: string, key: Buffer): Buffer {
  if (!payload.startsWith(SEALED_PREFIX)) {
    throw new Error("输入不是一个密文（缺少版本前缀）。");
  }

  const raw = Buffer.from(payload.slice(SEALED_PREFIX.length), "base64");

  /*
    ⚠️ 下界是 28（iv 12 + tag 16），**不是「密文段非空」**。

    空明文的密文段长度是 0，那是合法输入。这个判断在
    `lib/identity/crypto.ts` 里写错过一次（写成「密文段非空」），
    于是「空字符串也能往返」那条断言当场把它抓了出来。同一个坑不踩第二遍。
  */
  if (raw.length < 28) {
    throw new Error("密文结构不完整。");
  }

  const iv = raw.subarray(0, 12);
  const tag = raw.subarray(12, 28);
  const ciphertext = raw.subarray(28);

  const decipher = createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);

  // 认证失败会在这里抛，正是我们要的。
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
}

/** 字符串进、字符串出。密钥环包钥匙与加密设置值都走它。 */
export function sealString(plaintext: string, key: Buffer): string {
  return seal(Buffer.from(plaintext, "utf8"), key);
}

export function openString(payload: string, key: Buffer): string {
  return open(payload, key).toString("utf8");
}

/* -------------------------------------------------------------------------- */
/* 密文的「第二段」：是哪一把钥匙
/* -------------------------------------------------------------------------- */

/*
  ══════════════════════════════════════════════════════════════════════════
    ⚠️ 格式升到 `enc:v2:<keyId>:<b64>`，而且**不再读 v1**
  ══════════════════════════════════════════════════════════════════════════

  上面那些函数产出的仍是 `enc:v1:<b64>` —— 那是**钥匙环自己要用的格式**（包钥匙），
  因为包钥匙不需要知道「是哪一把钥匙包的」（密钥环表里已经有一行一行的记录了）。

  而**数据**的密文必须自带 `keyId`，理由见 `docs/butterfly-lock.md`：轮换之后老数据
  仍然由老钥匙保护，不带 `keyId` 就只能靠重加密全部数据来轮换 —— 今天十来个值无所谓，
  将来管文件与访客数据库时那是几百万行。

  ── ⚠️ 为什么**不做 v1 兼容读取** ────────────────────────────────────────
  站主 2026-09-12：「数据不用保留，开发服务器的数据本来就是不保留随时清除的。
  截至**没有真正的 release**，所有版本都是删档测试版。」

  于是兼容读取不仅没有必要，而且**有害**：它会为了照顾一批马上就会被删掉的数据，
  把旧的密钥派生路径永久留在代码里 —— 而那正是这次重构要拆掉的东西。一条「只为
  历史数据存在」的代码路径，在历史数据不存在之后仍然需要有人去理解它。

  所以读到 `enc:v1:` 的数据时**抛错并说清楚为什么**，而不是安静地解不开。
*/

const DATA_PREFIX = "enc:v2:";

/** 数据密文的判据。**与包钥匙那个 `enc:v1:` 是两回事**，别混。 */
export function looksSealedData(value: string): boolean {
  return value.startsWith(DATA_PREFIX);
}

/** 那个已经被弃用的格式。读到它就说明这批数据来自本版本之前。 */
export function looksLegacySealed(value: string): boolean {
  return value.startsWith("enc:v1:");
}

/**
 * 用指定的钥匙加密一个值，并把「是哪一把」写进密文。
 *
 * @param keyId 形如 `data:3`。**它就是轮换能成立的全部**。
 */
export function sealData(plaintext: string, keyId: string, key: Buffer): string {
  const payload = sealString(plaintext, key).slice(SEALED_PREFIX.length);
  return `${DATA_PREFIX}${keyId}:${payload}`;
}

/**
 * 把 `keyId` 与真正的密文体切开。
 *
 * ⚠️ **切的是最后一个冒号，不是第一个。**
 * `keyId` 自己就带冒号（`data:3`），所以第一个冒号后面的东西是 `3:<b64>` ——
 * 拿它当 keyId 会得到 `data`，于是去找一把叫「data」的钥匙，而**库里没有那一把**。
 * 症状是「所有值都读不出来」，而看起来像钥匙丢了。
 *
 * 用 `lastIndexOf` 是安全的：冒号不在 base64 的字母表里（`A-Za-z0-9+/=`，
 * base64url 另加 `-` `_`），所以密钥体里不会再出现冒号。
 *
 * ⚠️ 这个 bug 是 `probe-keyring.ts` 的 B 节当场抓出来的 —— 它第一条断言就红了。
 * 写在这里是因为它**看起来完全合理**：`indexOf` 与 `lastIndexOf` 只差三个字母。
 */
function splitData(payload: string): { keyId: string; body: string } {
  const rest = payload.slice(DATA_PREFIX.length);
  const lastColon = rest.lastIndexOf(":");

  if (lastColon <= 0) {
    throw new Error("数据密文缺少钥匙编号。");
  }

  return {
    keyId: rest.slice(0, lastColon),
    body: rest.slice(lastColon + 1),
  };
}

/** 从密文里读出 `keyId`。读不出就抛 —— 那是**损坏**，不是「没有钥匙」。 */
export function readKeyId(payload: string): string {
  if (looksLegacySealed(payload)) {
    throw new Error(
      "此值是本版本之前的格式（`enc:v1:`），当前版本不保留那批数据。" +
        "删掉它、或重新保存一次即可。",
    );
  }

  if (!looksSealedData(payload)) {
    throw new Error("输入不是一个数据密文。");
  }

  return splitData(payload).keyId;
}

/** 解开一个数据密文。`keyId` 由调用方（密钥环）解好之后传进来。 */
export function openData(payload: string, key: Buffer): string {
  return openString(`${SEALED_PREFIX}${splitData(payload).body}`, key);
}
