import "server-only";

import { and, count, desc, eq, isNull } from "drizzle-orm";

import { db } from "@/lib/db";
import {
  identityRecoveryCodes,
  identityTotpCredentials,
  identityWebauthnCredentials,
} from "@/lib/db/schema";
import { revokeSessionsExcept } from "@/lib/auth/session-store";
import { openValue, sealValue } from "@/lib/keyring";
import { findIdentityById } from "@/lib/identity/directory";
import { recordEvent } from "@/lib/services/security-events";
import { getCommittedSettingValue } from "@/lib/services/settings";

import { issueChallenge, consumeChallenge } from "./challenges";
import {
  alreadyEnrolled,
  codeAlreadyUsed,
  conflict,
  invalidSecret,
  lastCredential,
  notConfirmed,
  notEnrolled,
} from "./errors";
import { generateRecoveryCodes, hashRecoveryCode } from "./recovery";
import type { RelyingParty } from "./relying-party";
import {
  logPasskeyFailure,
  type ClientHint,
  type PasskeyFailureInput,
} from "./failure-log";
import {
  DEFAULT_TOTP_PARAMETERS,
  generateTotpSecret,
  formatTotpSecret,
  otpauthUri,
  verifyTotpCode,
} from "./totp";
import {
  buildAuthenticationOptions,
  buildRegistrationOptions,
  verifyAuthentication,
  verifyRegistration,
  type PasskeyDescriptor,
  type RegisteredPasskey,
} from "./webauthn";
import type {
  AuthenticationResponseJSON,
  RegistrationResponseJSON,
} from "@simplewebauthn/server";

/*
  第二因素凭据的注册表 —— **按用户维度**，任何用户都能用。

  ══════════════════════════════════════════════════════════════════════════
  这一层是什么，以及它为什么不是「后台控制台服务层」
  ══════════════════════════════════════════════════════════════════════════
  `console/` 下那些文件跑在**站长点鼠标那一刻**，它们假定调用者是管理员。
  这一层跑在**任何一个人点鼠标那一刻**，而且将来还要跑在**登录那一刻**
  （第二因素校验）—— 后者根本没有管理员，只有一个还没被证明是谁的访客。

  所以这一层的每一个函数都收 `userId` 参数，**不自己去找「当前用户是谁」**。
  取当前用户是调用方的事（路由处理器用会话、登录流程用那个半会话）。
  少这一条，将来接登录时就会有人在这里写出「取当前登录用户」——
  而在登录那一刻，那正是**还没确定的东西**。

  ── 与 `console/` 共用什么 ────────────────────────────────────────────────
  错误形状（`IdentityMfaError`）、审计事件、分页工具。**不共用**
  「取当前管理员」那套便捷函数 —— 见上。

  ⚠️ 这一层**直查 `identity_*` 表**，而且**不查 `users`**
  （要用户资料就经 `directory.ts` 转手）。两条都是 `pnpm check:identity` 强制的。
*/

/* -------------------------------------------------------------------------- */
/* 状态                                                                        */
/* -------------------------------------------------------------------------- */

export type MfaStatus = {
  totp: {
    /**
     * **已确认**的 TOTP 才算开启 —— 生成过密钥但没验过码的那条不算。
     * 这与 schema 里 `confirmed_at` 那条注释是同一件事的两个说法。
     */
    enabled: boolean;
    /** 生成过密钥、还差最后一步。界面上要能看出来。 */
    pending: boolean;
    confirmedAt: Date | null;
  };
  passkeys: number;
  /** 还剩几枚没用过的恢复码。 */
  recoveryCodesRemaining: number;
};

/** 一次读齐三种凭据的状态。**这是「用户现在到底开了几重验证」的唯一入口。** */
export async function getMfaStatus(userId: string): Promise<MfaStatus> {
  const [totpRows, passkeyRows, recoveryRows] = await Promise.all([
    db
      .select({
        confirmedAt: identityTotpCredentials.confirmedAt,
      })
      .from(identityTotpCredentials)
      .where(eq(identityTotpCredentials.userId, userId))
      .limit(1),
    db
      .select({ total: count() })
      .from(identityWebauthnCredentials)
      .where(eq(identityWebauthnCredentials.userId, userId)),
    db
      .select({ total: count() })
      .from(identityRecoveryCodes)
      .where(
        and(
          eq(identityRecoveryCodes.userId, userId),
          isNull(identityRecoveryCodes.usedAt),
        ),
      ),
  ]);

  const totp = totpRows[0] ?? null;

  return {
    totp: {
      enabled: totp?.confirmedAt != null,
      pending: totp !== null && totp.confirmedAt === null,
      confirmedAt: totp?.confirmedAt ?? null,
    },
    passkeys: passkeyRows[0]?.total ?? 0,
    recoveryCodesRemaining: recoveryRows[0]?.total ?? 0,
  };
}

/* -------------------------------------------------------------------------- */
/* TOTP：开启                                                                  */
/* -------------------------------------------------------------------------- */

export type TotpEnrollment = {
  /** base32 密钥。**只在这一次返回。** */
  secret: string;
  /** 分组之后的同一串，给用户手抄用。 */
  formattedSecret: string;
  /** 喂给二维码的 `otpauth://` 链接。**它等同于密码** —— 同样只返回这一次。 */
  otpauthUri: string;
};

/**
 * 第一步：生成一枚密钥，落一条**未确认**的记录。
 *
 * ⚠️ **未确认的行不算开启。** 用户可以随时重来 —— 再调一次这个函数会直接覆盖
 * 掉上一条。这与 schema 里那段（「少了这一步，一次扫码没走完就会留下一条既没密钥
 * 也没恢复码的半开凭据」）是同一件事的两端。
 *
 * ⚠️ 密钥是**加密后**入库的（`encryptString`，SYSTEM_KEY 派生）。
 * 全项目只有这里和「蝴蝶锁」需要可逆存值，理由见 schema 里 `secret_encrypted`
 * 那段：服务端得算得出用户屏幕上那个六位数，散列做不到。
 */
export async function startTotpEnrollment(input: {
  userId: string;
  /** 展示在验证器里的账号名。 */
  accountName: string;
  /** 服务名（站点名）。 */
  issuer: string;
}): Promise<TotpEnrollment> {
  const existing = await db
    .select({
      id: identityTotpCredentials.id,
      confirmedAt: identityTotpCredentials.confirmedAt,
    })
    .from(identityTotpCredentials)
    .where(eq(identityTotpCredentials.userId, input.userId))
    .limit(1);

  const current = existing[0];

  if (current && current.confirmedAt !== null) {
    /*
      ⚠️ **已开启时不许再走一次开启流程。** 允许的话，那一步会把用户的密钥换掉 ——
      而他手里的验证器还是旧的，于是他会**被自己刚开的第二因素关在门外**。
      要换密钥的正确路径是「先关、再开」，那两步各自要证明身份。
    */
    alreadyEnrolled("双重验证");
  }

  const secret = generateTotpSecret();

  await db.transaction(async (tx) => {
    // 允许覆盖未确认的那条：用户扫了码没走完，重新点一次「开启」应当能重来。
    if (current) {
      await tx.delete(identityTotpCredentials).where(eq(identityTotpCredentials.id, current.id));
    }

    await tx.insert(identityTotpCredentials).values({
      userId: input.userId,
      secretEncrypted: await sealValue("data", secret),
      algorithm: DEFAULT_TOTP_PARAMETERS.algorithm,
      digits: DEFAULT_TOTP_PARAMETERS.digits,
      periodSeconds: DEFAULT_TOTP_PARAMETERS.periodSeconds,
      confirmedAt: null,
    });
  });

  return {
    secret,
    formattedSecret: formatTotpSecret(secret),
    otpauthUri: otpauthUri({
      secret,
      accountName: input.accountName,
      issuer: input.issuer,
    }),
  };
}

/**
 * 第二步：验一次码，确认开启，并**当场发下恢复码**。
 *
 * ── 为什么恢复码必须在这一刻发 ────────────────────────────────────────────
 * 因为这是用户**唯一一次**既能看到它们、又还没把自己锁在外面。放到「以后再生成」
 * 就是把「有没有恢复码」交给用户的拖延 —— 而丢了手机的那一刻才发现没有，
 * 已经太晚了。所以这两件事绑在同一个动作里，不给中间状态。
 *
 * 返回值里的 `recoveryCodes` **只此一次**：库里存的是散列，服务端拼不回来。
 */
export async function confirmTotpEnrollment(input: {
  userId: string;
  code: string;
  /*
    ⚠️ **必填，而且故意不给默认值。**

    「哪些会话不要撤」只有知道这一次请求的那一层答得出来 ——
    也就是 Server Action / route handler，它们用 `currentSessionTokenHashes()` 取。
    给一个默认值（比如 `[]` = 全撤）会让下一个调用方**默默**漏掉它，而漏掉的后果是
    「用户在自己正在操作的浏览器上被踢出去」—— 一个不报错、只在真人那里看得见的毛病。
    必填则让他**编译不过**，必须停下来想一次。
  */
  keepSessionHashes: readonly string[];
}): Promise<{ recoveryCodes: string[]; revokedSessions: number }> {
  const [row] = await db
    .select()
    .from(identityTotpCredentials)
    .where(eq(identityTotpCredentials.userId, input.userId))
    .limit(1);

  if (!row) notEnrolled("双重验证");
  if (row.confirmedAt !== null) alreadyEnrolled("双重验证");

  const secret = await openValue(row.secretEncrypted);

  const matched = verifyTotpCode(secret, input.code, {
    parameters: {
      algorithm: normalizeAlgorithm(row.algorithm),
      digits: row.digits,
      periodSeconds: row.periodSeconds,
    },
  });

  if (!matched) {
    /*
      ⚠️ 这一条**要记事件**：密码对、码不对，正是「有人拿到了密码在试第二关」
      的特征。单次权重压得低（15，与登录失败同档），价值全在重复叠加。
    */
    await recordEvent({
      type: "identity.totpFailed",
      userId: input.userId,
      metadata: { phase: "confirm" },
    });

    conflict("验证码不正确。请确认验证器里的时间和本机一致，再试一次。");
  }

  const recoveryCodes = generateRecoveryCodes();

  await db.transaction(async (tx) => {
    await tx
      .update(identityTotpCredentials)
      .set({ confirmedAt: new Date(), lastUsedStep: matched.step })
      .where(eq(identityTotpCredentials.id, row.id));

    // 重新开启时旧恢复码一律作废 —— 留着的话，上一轮发出去那张纸还有效。
    await tx
      .delete(identityRecoveryCodes)
      .where(eq(identityRecoveryCodes.userId, input.userId));

    await tx.insert(identityRecoveryCodes).values(
      recoveryCodes.map((code) => ({
        userId: input.userId,
        codeHash: hashRecoveryCode(code),
      })),
    );
  });

  await recordEvent({
    type: "identity.totpEnabled",
    userId: input.userId,
    metadata: { recoveryCodes: recoveryCodes.length },
  });

  /*
    ══════════════════════════════════════════════════════════════════════
      别处的会话到此为止
    ══════════════════════════════════════════════════════════════════════
    开启双重验证的人通常以为「其他设备上还登录着」这件事已经一并断了。
    不断的话，那些会话继续有效 —— 而他刚刚做了一件自认为提高了安全性的动作。

    ⚠️ **用 `keepSessionHashes` 把调用方那几枚留下来，其余全撤。**
    全撤（`revokeUserSessions()`）会把**当前这个浏览器**也踢出去 ——
    他刚在这个界面上点完「开启」，下一秒被弹回登录页。那不是在保护他。

    ⚠️ 顺序：放在 `recordEvent()` **之后**。反过来的话，撤销失败会让这条
    「开了双重验证」的事件也一起丢掉，而那时凭据已经落库 —— 日志与事实对不上。

    📌 返回撤掉了几条，是为了让界面**说实话**：没有别的设备时不该提示
    「其他设备已退出登录」。

    📌 **这里不读 cookie。** 「哪些算别处」由调用方给（见上面那个必填参数的说明）——
    这一层一旦自己读请求，任何没有请求的调用方（脚本、cron、服务层探针）就进不来了。
  */
  const revokedSessions = await revokeSessionsExcept(
    input.userId,
    input.keepSessionHashes,
  );

  return { recoveryCodes, revokedSessions };
}

/**
 * 便利包装：自己解析展示用的账号名与服务名，再走上面那一步。
 *
 * ⚠️ 这两个值**只影响验证器里显示成什么**，不参与任何判断 ——
 * 所以它们可以随便改，改了也不会让已有的凭据失效。这与 `rpID`（改了会）不同。
 *
 * ── 账号名用 `username`，不用 `email` ────────────────────────────────────
 * 它会显示在验证器应用的账号列表里，而那是一块**半公开**的界面
 * （旁边的人可能看得到屏幕、截图可能被发出去）。用户名是他登录时会敲的东西，
 * 认得出；邮箱则多带一份身份信息，而这里并不需要它来区分谁是谁。
 * 同一个理由写在 `startPasskeyRegistration` 的 `displayName` 那处 ——
 * 两处保持一致。
 *
 * 服务名取站点名，读不到就退回 `iCe ID`（身份中心自己的产品名）。
 */
export async function beginTotpEnrollment(userId: string): Promise<TotpEnrollment> {
  const profile = await findIdentityById(userId);

  if (!profile) notEnrolled("此账号");

  const siteName = (await getCommittedSettingValue<string>("site.title", "")).trim();

  return startTotpEnrollment({
    userId,
    accountName: profile.username,
    issuer: siteName.length > 0 ? siteName : "iCe ID",
  });
}

/* -------------------------------------------------------------------------- */
/* TOTP：校验与关闭                                                            */
/* -------------------------------------------------------------------------- */

/**
 * 校验一次第二因素。**命中 TOTP 就返回，没命中再试恢复码。**
 *
 * ⚠️ 顺序不能反。恢复码是**消耗品**（用一次少一枚），把它放在前面的话，
 * 一个输入「000000」的用户会平白消耗掉一枚 —— 而 TOTP 的六位数与恢复码的
 * 16 位在长度上就分得开，先试 TOTP 不会误伤任何一次恢复码输入。
 *
 * 返回 `{ method }` 而不是布尔值：调用方要据此记不同的事件，
 * 而「哪些方法用过」这件事**只有这里知道**。
 */
export async function verifySecondFactor(input: {
  userId: string;
  code: string;
}): Promise<{ method: "totp" | "recovery" }> {
  const [row] = await db
    .select()
    .from(identityTotpCredentials)
    .where(eq(identityTotpCredentials.userId, input.userId))
    .limit(1);

  if (!row) notEnrolled("双重验证");
  if (row.confirmedAt === null) notConfirmed("双重验证");

  const parameters = {
    algorithm: normalizeAlgorithm(row.algorithm),
    digits: row.digits,
    periodSeconds: row.periodSeconds,
  };

  /* ---- 先试 TOTP ---- */

  /*
    ⚠️ 密钥解不开（换了 SYSTEM_KEY、或者这一行坏了）时 `secret` 为 `null`，
    但**不在这里抛** —— 继续往下试恢复码。那正是恢复码存在的意义：
    它是用户在这种局面下唯一的出路。真正的诊断走审计事件。
  */
  let secret: string | null = null;

  try {
    secret = await openValue(row.secretEncrypted);
  } catch {
    secret = null;
  }

  if (secret !== null) {
    let matched: { step: number } | null = null;

    try {
      matched = verifyTotpCode(secret, input.code, {
        parameters,
        // ⚠️ 防重放：同一个码用过一次就不再接受。只增不减。
        minStep: row.lastUsedStep ?? null,
      });
    } catch {
      matched = null;
    }

    if (matched) {
      await db
        .update(identityTotpCredentials)
        .set({ lastUsedStep: matched.step })
        .where(eq(identityTotpCredentials.id, row.id));

      return { method: "totp" };
    }
  }

  /* ---- 再试恢复码 ---- */

  const used = await consumeRecoveryCode({ userId: input.userId, code: input.code });

  if (used) return { method: "recovery" };

  /*
    ══════════════════════════════════════════════════════════════════════
    ⚠️ 走到这里之前，先分清楚「码不对」与「码对但是用过了」
    ══════════════════════════════════════════════════════════════════════
    两者都表现为「没通过」，但**用户该做的事完全不同**：
    码不对 → 去核对验证器；码用过了 → 核对多少遍都没用，该等下一个。

    这不是假想的场景，是**登录之后马上做一个敏感动作**就会撞上的：
    用户用一个码登录（那一步把它标记成用过了），紧接着进设置页要关掉
    第二因素，验证器上显示的**还是同一串数字** —— 他输进去，被拒。
    没有这条判断的话，他会看到「验证码或恢复码不正确」，
    然后一遍遍重试同一个必然失败的码，直到 30 秒后它自己变了。

    判据：把防重放关掉再算一次（`minStep: null`），看它是不是一个**对的**码；
    是的话，再看它落在的那一步是不是已经被用掉了。
    */
  if (secret !== null && row.lastUsedStep !== null) {
    let replayed: { step: number } | null = null;

    try {
      replayed = verifyTotpCode(secret, input.code, { parameters, minStep: null });
    } catch {
      replayed = null;
    }

    if (replayed && replayed.step <= row.lastUsedStep) codeAlreadyUsed();
  }

  await recordEvent({
    type: "identity.totpFailed",
    userId: input.userId,
    metadata: { phase: "verify" },
  });

  conflict("验证码或恢复码不正确。");
}

/**
 * 用掉一枚恢复码。**只有真正用掉才返回 `true`。**
 *
 * ⚠️ 与挑战一样，这里也是**原子**的：判据写在 `WHERE used_at IS NULL` 里，
 * `RETURNING` 拿到行才算用掉。先查再写的话，两个并发请求能同时用掉同一枚。
 */
export async function consumeRecoveryCode(input: {
  userId: string;
  code: string;
}): Promise<boolean> {
  let codeHash: string;

  try {
    /*
      ⚠️ 格式不对**不是错误，只是没命中** —— 用户完全可能把 TOTP 的六位数
      输进了恢复码这条路径，那是日常操作，不该抛。真正抛的是「空串」这种
      连规范化都做不了的输入。
    */
    codeHash = hashRecoveryCode(input.code);
  } catch {
    return false;
  }

  const consumed = await db
    .update(identityRecoveryCodes)
    .set({ usedAt: new Date() })
    .where(
      and(
        eq(identityRecoveryCodes.codeHash, codeHash),
        eq(identityRecoveryCodes.userId, input.userId),
        isNull(identityRecoveryCodes.usedAt),
      ),
    )
    .returning({ id: identityRecoveryCodes.id });

  if (consumed.length === 0) return false;

  await recordEvent({
    type: "identity.recoveryCodeUsed",
    userId: input.userId,
    /*
      ⚠️ **不记是哪一枚**（不记下标、不记哈希前缀）。恢复码的值是凭据，
      而 `metadata` 那一列不索引、也不加密 —— 把它的任何可识别部分写进去，
      等于在日志里多留一份可以拿来对的东西。
    */
    metadata: { phase: "second-factor" },
  });

  return true;
}

/**
 * 换一批恢复码。旧的**当场全部作废**。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 这里**必须**先证明一次身份 —— 这是整个文件里最容易被漏掉的一道闸
 * ══════════════════════════════════════════════════════════════════════════
 * 恢复码是**能直接通过第二因素**的东西。所以「重发一批」这个动作，
 * 等价于**凭空造出一把新的万能钥匙**。
 *
 * 少了这道校验，局面是这样的：攻击者偷到一个会话 Cookie（XSS、共享电脑没退、
 * 代理日志里的一条），点一下「重新生成恢复码」，手里就有了一份**永久有效**的
 * 第二因素。他不需要密码、不需要验证器、也不需要用户那张纸 ——
 * 第二因素从「多一道门」变成「一道他可以自己配钥匙的门」。
 *
 * 要求现场提供一枚 TOTP 码或一枚恢复码，就把这件事重新绑回「他得先有那台设备
 * 或那张纸」。这也正是 Google / Apple 在重发恢复码时都要求重验一次的原因。
 *
 * ⚠️ 用**恢复码**来重发是允许的，而且必须允许 —— 那正是丢了手机的人唯一的出路。
 * 代价是他用掉一枚、换回十枚，净赚九枚。
 */
export async function regenerateRecoveryCodes(input: {
  userId: string;
  code: string;
}): Promise<{ recoveryCodes: string[] }> {
  const [row] = await db
    .select({ confirmedAt: identityTotpCredentials.confirmedAt })
    .from(identityTotpCredentials)
    .where(eq(identityTotpCredentials.userId, input.userId))
    .limit(1);

  if (!row) notEnrolled("双重验证");
  if (row.confirmedAt === null) notConfirmed("双重验证");

  await verifySecondFactor({ userId: input.userId, code: input.code });

  const recoveryCodes = generateRecoveryCodes();

  await db.transaction(async (tx) => {
    await tx
      .delete(identityRecoveryCodes)
      .where(eq(identityRecoveryCodes.userId, input.userId));
    await tx.insert(identityRecoveryCodes).values(
      recoveryCodes.map((code) => ({
        userId: input.userId,
        codeHash: hashRecoveryCode(code),
      })),
    );
  });

  await recordEvent({
    type: "identity.recoveryCodesRegenerated",
    userId: input.userId,
    metadata: { count: recoveryCodes.length },
  });

  return { recoveryCodes };
}

/**
 * 关闭双重验证。**必须先证明身份** —— 要么一枚有效的 TOTP 码，
 * 要么一枚没用过的恢复码。
 *
 * ⚠️ 这一条不能省。关闭第二因素是一个**由已登录会话就能完成**的动作，
 * 而「已登录会话」恰恰是攻击者拿到的东西。要求一次第二因素，
 * 就把「偷到一个 cookie」与「拿到账号」重新分开了 ——
 * 这正是 Google / Apple 在关掉 2FA 时都要你再验一次的原因。
 */
export async function disableTotp(input: {
  userId: string;
  code: string;
  /** 与 `confirmTotpEnrollment()` 同一个参数、同一条理由（那边写得详细）。 */
  keepSessionHashes: readonly string[];
}): Promise<{ revokedSessions: number }> {
  const [row] = await db
    .select({ confirmedAt: identityTotpCredentials.confirmedAt })
    .from(identityTotpCredentials)
    .where(eq(identityTotpCredentials.userId, input.userId))
    .limit(1);

  if (!row) notEnrolled("双重验证");
  if (row.confirmedAt === null) notConfirmed("双重验证");

  // 走同一套校验，所以恢复码也能用来关闭 —— 那正是丢了验证器的人需要的路。
  await verifySecondFactor({ userId: input.userId, code: input.code });

  await db.transaction(async (tx) => {
    await tx
      .delete(identityTotpCredentials)
      .where(eq(identityTotpCredentials.userId, input.userId));
    await tx
      .delete(identityRecoveryCodes)
      .where(eq(identityRecoveryCodes.userId, input.userId));
  });

  await recordEvent({ type: "identity.totpDisabled", userId: input.userId });

  /*
    ⚠️ **关闭这一条同样要撤，理由却与开启那边不同 —— 别把它当成复制粘贴。**

    开启时撤的是「用户以为已经断了」的那些会话；关闭时撤的是**曾经被第二因素
    保护过、而现在已经不是**的那些。留着它们，等于让一批在更高门槛下建立起来的
    会话继续以更低的门槛有效。

    📌 实现上与开启那一条共用同一个函数：保留调用方那几枚、断掉别处。
    由用户自己关掉双重验证的人，不该在同一个界面上被踢出去。
  */
  const revokedSessions = await revokeSessionsExcept(
    input.userId,
    input.keepSessionHashes,
  );

  return { revokedSessions };
}

/* -------------------------------------------------------------------------- */
/* Passkey                                                                     */
/* -------------------------------------------------------------------------- */

export type PasskeySummary = {
  id: string;
  /** 用户起的名字。 */
  name: string;
  /** 计数恒为 0 的那些（已同步到云端）。列表里要标出来 —— 见 `webauthn.ts`。 */
  backedUp: boolean;
  deviceType: string;
  createdAt: Date;
  lastUsedAt: Date | null;
};

/** 某个人的全部 Passkey，新的在前。 */
export async function listPasskeys(userId: string): Promise<PasskeySummary[]> {
  const rows = await db
    .select({
      id: identityWebauthnCredentials.id,
      name: identityWebauthnCredentials.name,
      backedUp: identityWebauthnCredentials.backedUp,
      deviceType: identityWebauthnCredentials.deviceType,
      createdAt: identityWebauthnCredentials.createdAt,
      lastUsedAt: identityWebauthnCredentials.lastUsedAt,
    })
    .from(identityWebauthnCredentials)
    .where(eq(identityWebauthnCredentials.userId, userId))
    /*
      ⚠️ 次级排序键用 `id`，理由与 `console/shared.ts` 的 `stableOrder` 一样：
      只按 `createdAt` 排的话，同一毫秒建出来的两条在翻页时会飘。
      这张表数据量小、这轮也不分页，但形状不该因为「现在够小」而写错。
    */
    .orderBy(desc(identityWebauthnCredentials.createdAt), identityWebauthnCredentials.id);

  return rows;
}

/** 库里那一条的完整凭据，喂给断言校验。**不对外的形状。** */
async function findPasskeyByCredentialId(credentialId: string) {
  const [row] = await db
    .select()
    .from(identityWebauthnCredentials)
    .where(eq(identityWebauthnCredentials.credentialId, credentialId))
    .limit(1);

  return row ?? null;
}

/** 某个人已登记的凭据描述符，用来喂 `excludeCredentials` / `allowCredentials`。 */
export async function passkeyDescriptorsFor(userId: string): Promise<PasskeyDescriptor[]> {
  const rows = await db
    .select({
      credentialId: identityWebauthnCredentials.credentialId,
      transports: identityWebauthnCredentials.transports,
    })
    .from(identityWebauthnCredentials)
    .where(eq(identityWebauthnCredentials.userId, userId));

  return rows.map((row) => ({ credentialId: row.credentialId, transports: row.transports }));
}

/**
 * 注册第一步：签发挑战 + 生成注册选项。
 *
 * ⚠️ 顺序是**先落库、再返回**：`issueChallenge` 写完才把选项交出去。
 * 反过来会留下一个窗口，让并发的重放请求用同一个挑战再走一遍。
 */
export async function startPasskeyRegistration(input: {
  userId: string;
  rp: RelyingParty;
}) {
  const profile = await findIdentityById(input.userId);

  if (!profile) notEnrolled("此账号");

  const challenge = await issueChallenge({
    userId: input.userId,
    ceremony: "registration",
  });

  const options = await buildRegistrationOptions({
    rp: input.rp,
    user: {
      id: profile.id,
      username: profile.username,
      /*
        ⚠️ `displayName` 用昵称，兜底用用户名 —— **不要用邮箱**。
        它会显示在验证器的选择列表里，而那是设备上一块半公开的界面
        （别人可能看得到你的屏幕），没必要把邮箱摆上去。
      */
      displayName: profile.nickname || profile.username,
    },
    challenge: challenge.challenge,
    excludeCredentials: await passkeyDescriptorsFor(input.userId),
  });

  return { options, challenge: challenge.challenge };
}

/**
 * 失败出口的统一包装：抛错时先落一条失败事件，再把原错误抛出去。
 *
 * 抛出去而不是就地吞掉，是因为调用方的分支判据（错误码、HTTP 状态、界面文案）
 * 一条都不该被日志改变 —— 日志是旁路，不是控制流。
 */
type PasskeyFailureContext = Omit<PasskeyFailureInput, "error" | "detail">;
/** 各出口共用的一半：除 exit 之外的上下文。 */
type PasskeyFailureBase = Omit<PasskeyFailureContext, "exit">;

async function logPasskeyFailureOnThrow<T>(
  context: PasskeyFailureContext,
  run: () => Promise<T>,
): Promise<T> {
  try {
    return await run();
  } catch (error) {
    await logPasskeyFailure({ ...context, error });
    throw error;
  }
}

/**
 * 注册第二步：校验响应、落库。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 账号**已经有第二因素**时，这一步要求 `stepUpCode`
 * ══════════════════════════════════════════════════════════════════════════
 * 「登记一条新 Passkey」是**能永久接管账号**的动作：新凭据一旦落库，
 * 它就是一把能过第二因素的钥匙，而且**不会过期**。
 *
 * 而这一步的入口只是一个**已登录会话**。会话被偷（XSS、没退出的共享电脑、
 * 代理日志）之后，攻击者掏出自己的手机走一遍注册仪式 —— 凭据是他自己的，
 * 从那以后他随时能进来，用户改密码也赶不走他。
 *
 * 所以只要账号**已经**有第二因素（TOTP 或已有的 Passkey），就必须现场再验一次。
 * 这也是 Google / GitHub 添加安全钥匙时都要你重输密码（或过一遍现有因素）的原因。
 *
 * ⚠️ **账号还没有任何第二因素时不要求** —— 否则就成了死锁：
 * 第一次开启时手里没有任何东西可以「再验一次」。那不是安全，那是打不开的门。
 *
 * ⚠️ 与 `regenerateRecoveryCodes` 同理，用**恢复码**也能过这一关：
 * 丢了验证器的人正是要靠它把新设备加回来。
 *
 * ⚠️ 挑战**在校验之前**就消费掉。反过来（先验后消费）的话，一个伪造的响应
 * 也能把挑战烧掉 —— 那是一条免费的拒绝服务：只要发两次坏请求，
 * 用户正在做的那次注册就永远完不成。
 */
export async function finishPasskeyRegistration(input: {
  userId: string;
  rp: RelyingParty;
  challenge: string;
  response: RegistrationResponseJSON;
  /** 用户给这条凭据起的名字。留空则按设备类型给一个默认名。 */
  name?: string | null;
  /** 现有一枚 TOTP 码 / 恢复码，或一次已完成的断言。**账号已有第二因素时必填。** */
  stepUp?: StepUpProof | null;
  /** 请求侧线索（UA 粗档）。只进失败事件的 metadata，不参与任何判断。 */
  clientHint?: ClientHint | null;
}): Promise<PasskeySummary> {
  /*
    登记有四个失败出口（现场确认、消费挑战、校验响应、凭据冲突），此前四者全无日志。
    每个出口各自落一条事件，metadata 里带 exit 与诊断细节 —— 用户看到的仍是同一句
    不细分的提示，而站长能在日志里看出断在哪一步。
  */
  const failure = {
    type: "identity.passkeyRegistrationFailed",
    ceremony: "registration",
    userId: input.userId,
    rp: input.rp,
    clientHint: input.clientHint ?? null,
  } as const satisfies PasskeyFailureBase;

  await logPasskeyFailureOnThrow({ ...failure, exit: "stepUp" }, () =>
    assertStepUp({
      userId: input.userId,
      rp: input.rp,
      stepUp: input.stepUp ?? null,
      action: "添加 Passkey",
    }),
  );

  await logPasskeyFailureOnThrow({ ...failure, exit: "challenge" }, () =>
    consumeChallenge({
      userId: input.userId,
      ceremony: "registration",
      challenge: input.challenge,
    }),
  );

  const registered: RegisteredPasskey = await logPasskeyFailureOnThrow(
    { ...failure, exit: "verify" },
    () =>
      verifyRegistration({
        rp: input.rp,
        response: input.response,
        expectedChallenge: input.challenge,
      }),
  );

  /*
    ⚠️ 同一个凭据 ID 只能属于一个人。数据库那条唯一索引会挡住重复插入，
    但在这里先查一次，是为了给出一句像话的话 —— 唯一索引报出来的是一句
    Postgres 的约束冲突，对用户毫无意义。
  */
  const existing = await findPasskeyByCredentialId(registered.credentialId);

  if (existing) {
    await logPasskeyFailure({
      ...failure,
      exit: "conflict",
      detail: {
        reason:
          existing.userId === input.userId
            ? "credential_already_registered"
            : "credential_owned_by_another_user",
        credentialId: registered.credentialId,
        aaguid: registered.aaguid,
        deviceType: registered.deviceType,
        backedUp: registered.backedUp,
      },
    });

    conflict(
      existing.userId === input.userId
        ? "这条凭据已经登记过了。"
        : "这条凭据已经绑在另一个账号上了。",
    );
  }

  const name = (input.name ?? "").trim() || defaultPasskeyName(registered.deviceType);

  const [row] = await db
    .insert(identityWebauthnCredentials)
    .values({
      userId: input.userId,
      credentialId: registered.credentialId,
      publicKey: registered.publicKey,
      counter: registered.counter,
      transports: registered.transports,
      name,
      aaguid: registered.aaguid,
      deviceType: registered.deviceType,
      backedUp: registered.backedUp,
    })
    .returning({
      id: identityWebauthnCredentials.id,
      name: identityWebauthnCredentials.name,
      backedUp: identityWebauthnCredentials.backedUp,
      deviceType: identityWebauthnCredentials.deviceType,
      createdAt: identityWebauthnCredentials.createdAt,
      lastUsedAt: identityWebauthnCredentials.lastUsedAt,
    });

  await recordEvent({
    type: "identity.passkeyRegistered",
    userId: input.userId,
    metadata: { deviceType: registered.deviceType, backedUp: registered.backedUp },
  });

  return row;
}

/** 没起名字时给一个默认的 —— 列表里总得有个能认出来的东西。 */
function defaultPasskeyName(deviceType: string): string {
  return deviceType === "multiDevice" ? "同步的 Passkey" : "这台设备";
}

/**
 * 断言第一步：签发挑战 + 生成断言选项。
 *
 * ⚠️ **`userId` 是必填的，没有「免用户名」那种用法。**
 *
 * 这不是没做完，是有意的收窄。「不传 userId、让验证器弹选择列表」那种用法
 * 属于**可发现凭据（discoverable credential）**，它是**免密登录**那条路 ——
 * 也就是「只凭一个 Passkey 就进来，不要密码」。
 *
 * 而这一轮做的是**第二因素**：密码已经验过了，这里只是再加一道。
 * 那条路对挑战的形状有额外要求（挑战在拿到 `userHandle` 之前不能绑定到某个人），
 * 也就是挑战表那张 `user_id` 得可空 —— 那是一个**新的数据模型**，
 * 不该为了「顺手支持一下」而在这一轮塞进来。
 *
 * 等免密登录真的要做时，这里放开才是对的；现在还收着，是因为放开的成本
 * 不只是把 `userId` 变成可选。
 */
export async function startPasskeyAuthentication(input: {
  rp: RelyingParty;
  userId: string;
}) {
  const challenge = await issueChallenge({
    userId: input.userId,
    ceremony: "authentication",
  });

  const options = await buildAuthenticationOptions({
    rp: input.rp,
    challenge: challenge.challenge,
    allowCredentials: await passkeyDescriptorsFor(input.userId),
  });

  return { options, challenge: challenge.challenge };
}

/**
 * 断言第二步：校验响应、回写计数与最后使用时间。
 *
 * ⚠️ **`userId` 是由 `credential_id` 反查出来的，不是从请求里拿的。**
 * 请求里那个 `userHandle` 是客户端自述、可以随便填 —— 用它来定位账号，
 * 等于让调用方决定「这次登录是谁」。`response.id` 也只用来**查**，
 * 查出来的那一行的 `userId` 才是身份。
 */
export async function finishPasskeyAuthentication(input: {
  rp: RelyingParty;
  challenge: string;
  response: AuthenticationResponseJSON;
  /** 请求侧线索（UA 粗档）。只进失败事件的 metadata，不参与任何判断。 */
  clientHint?: ClientHint | null;
  /**
   * 访客标识。可选，只在「凭据反查失败」的匿名路径上用来归因 ——
   * 该时刻服务层拿不到账号（挑战绑在 user_id 上，而查不到凭据即无 user_id），
   * 有访客标识时至少能回答「同一个访客试了几次」。
   *
   * 由路由层从设备 Cookie 传入（见 `/api/identity/mfa/passkeys/assertion` 的 PUT）。
   * 其余调用方（登录流程、找回密码）目前不传：走的是服务层直调，手边无请求，
   * 该情形下本值为 null，事件仍然照常落（只是少了归因维度）。
   */
  deviceId?: string | null;
}): Promise<{ userId: string; passkeyId: string }> {
  const stored = await findPasskeyByCredentialId(input.response.id);

  /*
    ⚠️ 查不到就直接拒，**连挑战都不消费**。
    这里没有「谁」可以用来消费它 —— 挑战绑在某个 `user_id` 上，而我们现在
    恰恰不知道是哪个。硬去猜一个的后果比留一条五分钟就过期的行严重得多。
  */
  if (!stored) {
    /*
      登录时还不知道是谁（凭据反查失败），因此该事件无操作者，
      另落一条系统日志 —— 见 failure-log.ts 里两级记录的分工。
    */
    await logPasskeyFailure({
      type: "identity.passkeyAssertionFailed",
      ceremony: "assertion",
      exit: "credentialLookup",
      userId: null,
      rp: input.rp,
      clientHint: input.clientHint ?? null,
      deviceId: input.deviceId ?? null,
      detail: { reason: "credential_not_registered" },
    });

    conflict("该凭据未登记过。");
  }

  /*
    断言侧同样两个失败出口（消费挑战、校验响应）。操作者来自凭据反查，不是请求。
  */
  const failure = {
    type: "identity.passkeyAssertionFailed",
    ceremony: "assertion",
    userId: stored.userId,
    rp: input.rp,
    clientHint: input.clientHint ?? null,
  } as const satisfies PasskeyFailureBase;

  await logPasskeyFailureOnThrow({ ...failure, exit: "challenge" }, () =>
    consumeChallenge({
      userId: stored.userId,
      ceremony: "authentication",
      challenge: input.challenge,
    }),
  );

  const assertion = await logPasskeyFailureOnThrow(
    { ...failure, exit: "verify" },
    () =>
      verifyAuthentication({
        rp: input.rp,
        response: input.response,
        expectedChallenge: input.challenge,
        stored: {
          credentialId: stored.credentialId,
          publicKey: stored.publicKey,
          counter: stored.counter,
          backedUp: stored.backedUp,
        },
      }),
  );

  await db
    .update(identityWebauthnCredentials)
    .set({
      /*
        ⚠️ 同步型凭据**不写回计数** —— 理由在 `webauthn.ts` 的
        `assertionCredential()` 那段：多台设备共用一个凭据时计数会互相盖小，
        下一次就成了「倒退」，而那条判断会把合法登录拒掉。
        `verifyAuthentication` 已经把这种凭据的 `newCounter` 换回原值，
        所以这里照写是安全的；在这里再显式判一次反而会出现两份判据。
      */
      counter: assertion.newCounter,
      lastUsedAt: new Date(),
    })
    .where(eq(identityWebauthnCredentials.id, stored.id));

  return { userId: stored.userId, passkeyId: stored.id };
}

/**
 * 删掉一条 Passkey。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 「最后一条」的判据比骨架页上写的更窄，这是有意的
 * ══════════════════════════════════════════════════════════════════════════
 * 骨架页写的是「不能移除最后一个」。照字面实现的话，一个**已经开了 TOTP** 的人
 * 也删不掉他最后一条 Passkey —— 而那不会让他失去任何东西（他还有验证器）。
 *
 * 真正要防的只有一件事：**把用户自己的最后一道第二因素删掉**。
 * 所以判据是「这是最后一条 Passkey **且** TOTP 没开」。
 *
 * ⚠️ 与「界面不渲染那个按钮」是两回事 —— 这条必须在这里，因为绕过界面的调用
 * （脚本、将来的 API）照样能删。与 `console/shared.ts` 里 `systemLocked` 同理。
 */
export async function removePasskey(input: {
  userId: string;
  passkeyId: string;
}): Promise<void> {
  const [target] = await db
    .select({ id: identityWebauthnCredentials.id })
    .from(identityWebauthnCredentials)
    .where(
      and(
        eq(identityWebauthnCredentials.id, input.passkeyId),
        eq(identityWebauthnCredentials.userId, input.userId),
      ),
    )
    .limit(1);

  // 查不到就当作不存在。**不区分「不存在」与「是别人的」** —— 后者会泄露
  // 「这个 id 是别人的一条凭据」这个事实。
  if (!target) conflict("这条凭据不存在。");

  const status = await getMfaStatus(input.userId);

  if (status.passkeys <= 1 && !status.totp.enabled) {
    lastCredential("这条 Passkey");
  }

  await db
    .delete(identityWebauthnCredentials)
    .where(eq(identityWebauthnCredentials.id, target.id));

  await recordEvent({
    type: "identity.passkeyRemoved",
    userId: input.userId,
    metadata: { remaining: Math.max(0, status.passkeys - 1) },
  });
}

/** 给一条 Passkey 改名字。**只改标签，不碰任何凭据本身。** */
export async function renamePasskey(input: {
  userId: string;
  passkeyId: string;
  name: string;
}): Promise<void> {
  const name = input.name.trim();

  if (name.length === 0) conflict("名字不能是空的。");
  if (name.length > 64) conflict("名字最长 64 个字符。");

  /*
    ⚠️ `where` 里**必须同时**有 `userId` —— 只按 id 更新的话，
    一个知道别人凭据 id 的调用方就能改掉别人的标签（IDOR）。
    与 `removePasskey` 同一个形状：归属校验写进 SQL，不靠先查一次。
  */
  const updated = await db
    .update(identityWebauthnCredentials)
    .set({ name })
    .where(
      and(
        eq(identityWebauthnCredentials.id, input.passkeyId),
        eq(identityWebauthnCredentials.userId, input.userId),
      ),
    )
    .returning({ id: identityWebauthnCredentials.id });

  if (updated.length === 0) conflict("这条凭据不存在。");

  await recordEvent({ type: "identity.passkeyRenamed", userId: input.userId });
}

/* -------------------------------------------------------------------------- */
/* 升级验证（step-up）                                                          */
/* -------------------------------------------------------------------------- */

/**
 * 「再证明一次你是你」的两种方式。
 *
 * ⚠️ **两种都要有，缺一不可。**
 *
 * 只认验证码的话，一个**只登记了 Passkey、没开 TOTP** 的账号就永远加不了
 * 第二条 Passkey —— 而他手里根本没有可以输的码。那不是安全，是死锁。
 *
 * 只认断言的话，TOTP 用户会被迫在每一步都摸一次手机，而他可能正在换设备、
 * 旧的那台已经不在手边。
 *
 * 所以两种并列：**手边有什么就用什么**。
 */
export type StepUpProof =
  | { kind: "code"; code: string }
  | { kind: "assertion"; challenge: string; response: AuthenticationResponseJSON };

/**
 * 公共闸门：**账号已经有第二因素时，必须先证明一次。**
 *
 * ⚠️ 没有第二因素的账号**直接放行** —— 那是新用户第一次开启，
 * 要求他证明一件他还不可能拥有的东西，就是把他永久挡在门外。
 *
 * ⚠️ 断言那条路走的是 `finishPasskeyAuthentication` —— 全套校验
 * （挑战一次性、origin、rpIdHash、签名、用户在场）一条不少，
 * **不是**「检查一下有没有这条凭据」那种轻量判断。
 * 然后还要再确认一次「刚通过的那个人**就是**当前这个人」：
 * 断言成功只说明「某个人过了」，而我们要的是「**他**过了」。
 */
export async function assertStepUp(input: {
  userId: string;
  rp: RelyingParty;
  stepUp: StepUpProof | null;
  /** 用在哪句话里（「添加 Passkey 之前需要先验证一次」）。 */
  action: string;
}): Promise<void> {
  const status = await getMfaStatus(input.userId);
  const hasFactor = status.totp.enabled || status.passkeys > 0;

  if (!hasFactor) return;

  if (!input.stepUp) {
    conflict(`此账号已启用第二因素，${input.action}前需先验证一次。`);
  }

  if (input.stepUp.kind === "code") {
    /*
      ⚠️ 只登记了 Passkey 的账号没有码可输。这时候说清楚「请改用 Passkey 确认」，
      而不是让 `verifySecondFactor` 抛一句「双重验证尚未开启」——
      后者对用户毫无信息量，他会以为是自己没开过什么设置。
    */
    if (!status.totp.enabled) {
      conflict("此账号未启用双重验证，请改用 Passkey 确认。");
    }

    await verifySecondFactor({ userId: input.userId, code: input.stepUp.code });
    return;
  }

  const assertion = await finishPasskeyAuthentication({
    rp: input.rp,
    challenge: input.stepUp.challenge,
    response: input.stepUp.response,
  });

  /*
    ⚠️ 这一步不能省。`finishPasskeyAuthentication` 证明的是
    「**某条**已登记的凭据刚刚被验证器签了名」，它返回的 `userId` 是从
    `credential_id` 反查出来的。不比对的话，一个登录着的 A 只要拿到
    B 的一条凭据（比如共用电脑上 B 忘了清理），就能完成 A 的 step-up。
  */
  if (assertion.userId !== input.userId) {
    conflict("这次确认用的凭据不属于当前账号。");
  }
}

/* -------------------------------------------------------------------------- */
/* 小工具                                                                      */
/* -------------------------------------------------------------------------- */

/**
 * 把库里那一列字符串收窄成 `TotpAlgorithm`。
 *
 * ⚠️ 那一列是 `text` 而不是枚举（将来要能加算法而不迁移），所以类型上是开放的。
 * 认不出的值**不能默默当成 SHA1** —— 那会让一条坏记录表现成「用户一直输错码」。
 * 抛 `invalid_secret`，把「这一行坏了」与「码不对」分开。
 */
function normalizeAlgorithm(value: string): "SHA1" | "SHA256" | "SHA512" {
  if (value === "SHA1" || value === "SHA256" || value === "SHA512") return value;

  invalidSecret(`这条记录里的算法是「${value}」，本版本不认识它。`);
}
