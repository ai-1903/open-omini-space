import "server-only";

import { createHash, randomBytes } from "node:crypto";

import { IDENTITY_NAME } from "@/lib/brand";

/*
  SYSTEM_KEY —— 全站主密钥。

  ── 它是什么 ───────────────────────────────────────────────────────────────
  统一身份中心的**根**。它本身不做任何业务，**只用来包住密钥环**
  （`lib/keyring/keys.ts` 的 `kekFromSystemKey()`）—— 而密钥环里放着数据钥匙、
  签名钥匙这些真正在用的东西。这也是为什么它「不可轮换」不构成实质限制：
  换主密钥只是把密钥环里的行**重包一遍**，数据与签名身份一个字节都不动。

  ⚠️ 从前它还被 `deriveKey()` 用来派生各种子密钥（签 ID Token 的钥匙就是这么来的）。
  那条路**已经删掉了** —— 它让签名身份与主密钥绑死，换主密钥就等于让所有接入方
  的 JWKS 作废。理由写在 `crypto.ts` 尾部。

  ── 现在不能轮换，但实现必须为轮换留好路 ───────────────────────────────────
  站主明确要求「目前不可轮换，但需要做好未来支持轮换的准备」。做法是**把版本号
  写进值本身**（`v1:…`），让所有使用点都经过 `readSystemKey()` 这一个出口。
  将来轮换时长这样：

    1. `.env` 里同时放 `v2:…`，旧值挪到 `SYSTEM_KEY_PREVIOUS`；
    2. 新写入一律用 v2 派生的密钥；
    3. 读取时按密文前缀（`enc:v1:` / `enc:v2:`）挑对应的密钥去解。

  ⚠️ **因此任何地方都不准直接读 `process.env.SYSTEM_KEY`。** 那样写出来的代码
  在轮换那天会集体失忆 —— 而症状是「一部分密钥解不开」，极难定位。

  ── 长度 ───────────────────────────────────────────────────────────────────
  站主原话是「一串 128 位的密钥」。这里按**128 个字符**实现（96 字节随机数经
  base64url 恰好是 128 字符）。它远超过密码学所需的强度，且与「128 位」的字面
  理解一致 —— 两者都不算错，取字面更省一次来回。
*/

export const SYSTEM_KEY_ENV = "SYSTEM_KEY";

/** 生成的密钥材料长度（字符）。96 字节 base64url = 128 字符。 */
const MATERIAL_CHARS = 128;
const MATERIAL_BYTES = 96;
const CURRENT_VERSION = 1;

export type ParsedSystemKey = {
  /** 密钥版本。将来轮换时靠它分辨用哪一把去解密。 */
  version: number;
  /** 密钥材料本身。**绝不允许出现在日志、错误消息或 UI 里。** */
  material: string;
};

/* -------------------------------------------------------------------------- */
/* 生成                                                                        */
/* -------------------------------------------------------------------------- */

/**
 * 生成一串新的 SYSTEM_KEY，形如 `v1:<128 个字符>`。
 *
 * 由「后台的密钥生成功能」与「容器首次启动」两处调用，**两处必须用同一个函数** ——
 * 各写一份的话，迟早有一份的字符集或长度会不一样，而那种不一致只在轮换时才暴露。
 *
 * `version` 默认是当前版本（1），只有**主密钥轮换**会传别的值 ——
 * 轮换生成的是 `v2:…`。⚠️ 版本号是**数据的一部分**：它写进 `keyring_entries`
 * 的 `wrapped_by`，而删除旧行时正是按它挑的（见 `lib/keyring/index.ts`
 * 的 `dropMasterGeneration`）。传错了会删到不该删的行。
 */
export function generateSystemKey(version: number = CURRENT_VERSION): string {
  if (!Number.isSafeInteger(version) || version < 1) {
    throw new Error(`SYSTEM_KEY 的版本号应当是正整数，收到 ${version}。`);
  }

  const material = randomBytes(MATERIAL_BYTES).toString("base64url");

  // 96 字节的 base64url 恰好是 128 字符。这条断言存在的意义：将来谁调整了
  // MATERIAL_BYTES，会在这里当场炸掉，而不是悄悄生成一串长度不对的密钥 ——
  // 「128 位」是站主明确定过的规格，不该是一个只写在注释里的巧合。
  if (material.length !== MATERIAL_CHARS) {
    throw new Error(
      `SYSTEM_KEY 材料长度应为 ${MATERIAL_CHARS} 字符，实际 ${material.length}（检查 MATERIAL_BYTES）`,
    );
  }

  return `v${version}:${material}`;
}

/* -------------------------------------------------------------------------- */
/* 读取                                                                        */
/* -------------------------------------------------------------------------- */

/**
 * 读出并解析 SYSTEM_KEY。未配置时返回 `null`（**不抛错**）——
 * 调用方需要据此判断「加密能力是否可用」，而不是让站点起不来。
 *
 * 没有版本前缀的裸值按 v1 认：站长手动填一串随机字符串是合理用法，
 * 不该因为少了 `v1:` 就拒绝启动。
 */
export function readSystemKey(): ParsedSystemKey | null {
  const raw = process.env[SYSTEM_KEY_ENV]?.trim();
  if (!raw) return null;

  const matched = /^v(\d+):(.+)$/.exec(raw);
  if (matched) {
    const version = Number.parseInt(matched[1], 10);
    if (!Number.isSafeInteger(version) || version < 1) return null;
    return { version, material: matched[2] };
  }

  return { version: CURRENT_VERSION, material: raw };
}

export function isSystemKeyConfigured(): boolean {
  return readSystemKey() !== null;
}

/**
 * 拿主密钥的派生输入（ikm）。**未配置就抛错** —— 调用它的地方都是「已经确定要用
 * 加密能力」的路径，此时静默降级成明文存储是更坏的结果。
 */
export function requireSystemKey(): Buffer {
  const parsed = readSystemKey();
  if (!parsed) {
    throw new Error(
      `${SYSTEM_KEY_ENV} 未配置。${IDENTITY_NAME}的加密能力依赖它。` +
        `请在 .env 里补一行，值用 generateSystemKey() 生成。`,
    );
  }
  return Buffer.from(parsed.material, "utf8");
}

/* -------------------------------------------------------------------------- */
/* 描述（可安全展示）                                                           */
/* -------------------------------------------------------------------------- */

/**
 * 供后台「密钥管理」页展示的摘要。**刻意不返回材料本身**，只给一个指纹，
 * 让站长能核对「两边配的是不是同一把」，而界面上、日志里都不会出现密钥。
 *
 * 指纹取 SHA-256 的前 8 个十六进制字符：足以区分不同密钥，又不足以反推。
 */
/**
 * 一份材料的指纹。**可以公开** —— 它用来核对「两处配的是不是同一把」。
 *
 * ⚠️ 抽出来单独一个函数，是因为**主密钥轮换**要在材料还没写进 `.env` 的时候
 * 就把它算出来（见 `services/master-rotation.ts`）：那时 `describeSystemKey()`
 * 读到的还是**旧的**那一把，而站长需要的恰恰是「我马上要粘进去的那一串长什么样」。
 */
export function fingerprintOfMaterial(material: string): string {
  return createHash("sha256").update(material).digest("hex").slice(0, 8);
}

export function describeSystemKey(): {
  configured: boolean;
  version: number | null;
  chars: number;
  fingerprint: string | null;
} {
  const parsed = readSystemKey();
  if (!parsed) {
    return { configured: false, version: null, chars: 0, fingerprint: null };
  }

  return {
    configured: true,
    version: parsed.version,
    chars: parsed.material.length,
    fingerprint: fingerprintOfMaterial(parsed.material),
  };
}
