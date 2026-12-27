import "server-only";

import { createHash, randomBytes, randomInt } from "node:crypto";

import { and, desc, eq, gt, isNull, like, or, sql } from "drizzle-orm";

import { db } from "@/lib/db";
import { emailVerifications } from "@/lib/db/schema";
import { fail, ok, type ActionResult } from "@/lib/errors";
import {
  emailIndexOf,
  openEmailValue,
  sealUserEmail,
} from "@/lib/services/user-protected-fields";

import type { PasswordRecoveryPolicy } from "./settings";
import {
  checkSendAllowed,
  sendGateMessage,
  type SendGate,
} from "./verification";

/**
 * 自助找回密码的验证码与验证凭据。
 *
 * 与邮件链接链路共用 email_verifications 一张表：两条都是「发一枚、用一枚」的短时
 * 凭据，行形状相同（归属、目标地址、散列、到期、核销时刻、错误次数）。另建一张表
 * 要多一份限流读取与一处迁移，而两份限流必然漂移。
 *
 * 散列带命名空间前缀，是两条链路的分界线。存进 token_hash 的取值形如
 * recovery-code:<sha256> 或 recovery-ticket:<sha256>，而邮件链接链路算的是裸散列
 * （hashVerificationToken()），因此：
 *
 * - 链接令牌提交到自助找回链路，查不到行
 * - 6 位验证码提交给 resetPasswordWithTokenAction，同样查不到行
 *
 * 第二点是要紧的：少了前缀，一枚已经发出的验证码可以当成链接令牌提交给该动作，
 * 而该动作不要求两次输入，也不受错误次数上限约束，等于绕开自助找回多出来的两道。
 * 前缀进散列本身、不另开一列区分类型，是为了不再加一次迁移。
 *
 * 验证码是短数字，输错时算不出「用户想对哪一行」—— 只能按目标地址找出当前有效的
 * 一行，再拿该行比对。该做法与链接令牌「用散列直接定位」不同，也是错误次数上限必须
 * 有一列的原因：上限记在行上，连错若干次即让该行失效。
 *
 * 错误次数按行累加，因此并发提交不会互相抵消；核销用条件更新（consumed_at IS NULL），
 * 与 consumeVerification() 同一条判据。
 */

/** 验证码行的命名空间前缀。 */
export const RECOVERY_CODE_PREFIX = "recovery-code:";

/** 验证凭据行的命名空间前缀。 */
export const RECOVERY_TICKET_PREFIX = "recovery-ticket:";

/** 带前缀的 SHA-256。明文只出现在邮件里。 */
export function hashRecoveryValue(prefix: string, value: string): string {
  return `${prefix}${createHash("sha256").update(value).digest("hex")}`;
}

/**
 * 生成一枚定长数字验证码。
 *
 * 逐位取 randomInt(10)，不取 randomInt(10 ** length)：后者在长度变大时会越过
 * Number.MAX_SAFE_INTEGER 附近的安全区间，而且前导零会丢。逐位拼字符串则每一位
 * 都是均匀的，0 开头的验证码照常存在。
 */
export function generateRecoveryCode(length: number): string {
  let code = "";

  for (let index = 0; index < length; index += 1) {
    code += String(randomInt(10));
  }

  return code;
}

export type CreatedRecoveryCode = {
  /** 明文验证码。只此一次 —— 随邮件发出去，库里存的是散列。 */
  code: string;
  expiresAt: Date;
};

/**
 * 发一枚验证码的结果，带上限流的两个数。
 *
 * 与 `createRecoveryCode()` 的差别只在失败侧：后者把失败收敛成 `RATE_LIMITED`
 * 加一句话，够首发用；重发动作要把「还要等几秒」与「当日还剩几次」原样交给界面，
 * 所以失败的两个数不能在此处被丢掉。
 */
export type RecoveryCodeSend =
  | { ok: true; code: string; expiresAt: Date; remainingToday: number }
  | {
      ok: false;
      reason: "cooldown";
      retryAfterMs: number;
      remainingToday: number;
    }
  | { ok: false; reason: "daily_limit"; remainingToday: 0 };

/**
 * 给某个账号的目标地址发一枚验证码。
 *
 * 限流在 checkSendAllowed() 一处判，与链接链路同一个判据、同一张表：冷却与
 * 每日上限按邮箱地址算，两条链路的发出记录因此合并计数。
 *
 * `cooldownMs` 只有自助找回的重发动作会传（值是设置里的「验证码重发间隔」）；
 * 不传则用链接链路的 60 秒通用冷却。
 */
export async function sendRecoveryCode(input: {
  userId: string;
  email: string;
  codeLength: number;
  ttlSeconds: number;
  cooldownMs?: number;
}): Promise<RecoveryCodeSend> {
  const now = new Date();
  const gate = await checkSendAllowed(input.email, now, {
    cooldownMs: input.cooldownMs,
  });

  if (!gate.ok) {
    if (gate.reason === "cooldown") {
      return {
        ok: false,
        reason: "cooldown",
        retryAfterMs: gate.retryAfterMs,
        remainingToday: gate.remainingToday,
      };
    }

    return { ok: false, reason: "daily_limit", remainingToday: 0 };
  }

  const code = generateRecoveryCode(input.codeLength);
  const expiresAt = new Date(now.getTime() + input.ttlSeconds * 1000);

  await db.insert(emailVerifications).values({
    userId: input.userId,
    email: input.email,
    ...(await sealUserEmail(input.email)),
    tokenHash: hashRecoveryValue(RECOVERY_CODE_PREFIX, code),
    purpose: "reset",
    expiresAt,
  });

  /*
    发出去之后当日余量少一封。`gate.remainingToday` 是发送之前算的，
    所以此处减一：界面拿到的是「本次发完还剩几封」。
  */
  return {
    ok: true,
    code,
    expiresAt,
    remainingToday: Math.max(0, gate.remainingToday - 1),
  };
}

/** 「重新发送验证码」的回执。 */
export type RecoveryCodeResend =
  | {
      sent: true;
      codeLength: number;
      expiresInSeconds: number;
      /** 下一次可重发还需等待的毫秒数。 */
      retryAfterMs: number;
      /** 本次发完之后，该邮箱当日还可接收的验证邮件数。 */
      remainingToday: number;
    }
  | {
      sent: false;
      reason: "cooldown" | "daily_limit";
      /** 服务端给出的提示句，界面照读照显。 */
      message: string;
      /** 冷却剩余毫秒数；当日上限用尽时恒为 0。 */
      retryAfterMs: number;
      /** 当日剩余次数；上限用尽时为 0。 */
      remainingToday: number;
    };

/**
 * 重发回执的唯一构造点。匹配与不匹配两条路都走此处。
 *
 * 形状一致由构造点保证，而不是靠两处手抄：账号不存在或地址对不上时，回执与
 * 发信成功时逐字相同，本动作因此不成「某地址是否注册过」的探测接口。
 * 一旦有人给某一路单独加字段或改数字，改的必然就是本函数（探针会转红）。
 *
 * 号码映射只在此处实现一次：`retryAfterMs` 在冷却时取剩余毫秒、其余为 0 或
 * 间隔；`remainingToday` 在放行一支按「本次已发出」扣一。
 */
export function recoveryCodeResendReceipt(input: {
  policy: PasswordRecoveryPolicy;
  gate: SendGate;
}): RecoveryCodeResend {
  const cooldownMs = input.policy.resend.intervalSeconds * 1000;

  if (!input.gate.ok) {
    const failure: Extract<SendGate, { ok: false }> =
      input.gate.reason === "cooldown"
        ? {
            ok: false,
            reason: "cooldown",
            retryAfterMs: input.gate.retryAfterMs,
            remainingToday: input.gate.remainingToday,
          }
        : { ok: false, reason: "daily_limit", remainingToday: 0 };

    return {
      sent: false,
      reason: failure.reason,
      message: sendGateMessage(failure),
      retryAfterMs: failure.reason === "cooldown" ? failure.retryAfterMs : 0,
      remainingToday: failure.remainingToday,
    };
  }

  return {
    sent: true,
    codeLength: input.policy.codeLength,
    expiresInSeconds: input.policy.codeTtlSeconds,
    retryAfterMs: cooldownMs,
    remainingToday: Math.max(0, input.gate.remainingToday - 1),
  };
}

/**
 * 走完重发的全部判定：限流、是否真的发一枚、回执。
 *
 * 两条路的差别只有「发不发」：账号定位不到时（`matchedUserId` 为 null）不写发送
 * 记录，但回执仍从 `recoveryCodeResendReceipt()` 出来，与真发成功一支同形。
 * 明文验证码随返回值交给调用方去发信；未发信时为 null。
 */
export async function prepareRecoveryCodeResend(input: {
  policy: PasswordRecoveryPolicy;
  email: string;
  /** 「邮箱 + iCerya ID」定位到的账号；未定位到就是 null（不发信）。 */
  matchedUserId: string | null;
  now?: Date;
}): Promise<{ receipt: RecoveryCodeResend; code: string | null }> {
  const cooldownMs = input.policy.resend.intervalSeconds * 1000;
  const gate = await checkSendAllowed(
    input.email,
    input.now ?? new Date(),
    { cooldownMs },
  );

  if (!gate.ok) {
    return {
      receipt: recoveryCodeResendReceipt({ policy: input.policy, gate }),
      code: null,
    };
  }

  if (input.matchedUserId === null) {
    return {
      receipt: recoveryCodeResendReceipt({ policy: input.policy, gate }),
      code: null,
    };
  }

  const sent = await sendRecoveryCode({
    userId: input.matchedUserId,
    email: input.email,
    codeLength: input.policy.codeLength,
    ttlSeconds: input.policy.codeTtlSeconds,
    cooldownMs,
  });

  if (!sent.ok) {
    /*
      限流没过。最常见的原因是两次点击几乎同时到达（先到的一次已经写了发送记录），
      也可能只是首次判定之后又过了一瞬。两个数照原样交回。
    */
    const failure: Extract<SendGate, { ok: false }> =
      sent.reason === "cooldown"
        ? {
            ok: false,
            reason: "cooldown",
            retryAfterMs: sent.retryAfterMs,
            remainingToday: sent.remainingToday,
          }
        : { ok: false, reason: "daily_limit", remainingToday: 0 };

    return {
      receipt: recoveryCodeResendReceipt({ policy: input.policy, gate: failure }),
      code: null,
    };
  }

  return {
    receipt: recoveryCodeResendReceipt({ policy: input.policy, gate }),
    code: sent.code,
  };
}

/**
 * `sendRecoveryCode()` 的 ActionResult 包装，给首发路径使用。
 *
 * 首发只需要「成没成 + 一句能显示的话」，限流细节由 `sendGateMessage()` 收进
 * 该句里。保留本函数是为了不动既有调用点与探针的返回形状。
 */
export async function createRecoveryCode(input: {
  userId: string;
  email: string;
  codeLength: number;
  ttlSeconds: number;
  cooldownMs?: number;
}): Promise<ActionResult<CreatedRecoveryCode>> {
  const sent = await sendRecoveryCode(input);

  if (!sent.ok) {
    /*
      限流没过。折进 `sendGateMessage()` 要求的形状：当日上限用尽时余量为 0，
      冷却则带上真实剩余毫秒数。
    */
    const failure: Extract<SendGate, { ok: false }> =
      sent.reason === "cooldown"
        ? {
            ok: false,
            reason: "cooldown",
            retryAfterMs: sent.retryAfterMs,
            remainingToday: sent.remainingToday,
          }
        : { ok: false, reason: "daily_limit", remainingToday: 0 };

    return fail("RATE_LIMITED", sendGateMessage(failure));
  }

  return ok({ code: sent.code, expiresAt: sent.expiresAt });
}

export type RecoveryCodeCheck =
  | { ok: true; userId: string; email: string }
  /** 验证码不对、已过期、已核销，或次数已达上限。四种情形对调用方是同一件事。 */
  | { ok: false };

/**
 * 校验一枚验证码。
 *
 * 判据按顺序：地址下是否存在当前有效的验证码行，散列是否相等，是否还有剩余次数。
 * 散列不相等时先累加错误次数（达到上限即核销该行），再返回失败。
 */
export async function checkRecoveryCode(input: {
  email: string;
  code: string;
  maxAttempts: number;
  now?: Date;
}): Promise<RecoveryCodeCheck> {
  const now = input.now ?? new Date();

  const index = emailIndexOf(input.email);

  const [row] = await db
    .select({
      id: emailVerifications.id,
      userId: emailVerifications.userId,
      email: emailVerifications.email,
      tokenHash: emailVerifications.tokenHash,
      attempts: emailVerifications.attempts,
    })
    .from(emailVerifications)
    .where(
      and(
        /*
          与 checkSendAllowed 同一条口径：两种行形态都要认，否则「用验证码找回」
          在回填过半时会认不出部分行的归属地址。
        */
        (index === null
          ? eq(emailVerifications.email, input.email)
          : or(
              eq(emailVerifications.emailIndex, index),
              eq(emailVerifications.email, input.email),
            )),
        like(emailVerifications.tokenHash, `${RECOVERY_CODE_PREFIX}%`),
        isNull(emailVerifications.consumedAt),
        gt(emailVerifications.expiresAt, now),
      ),
    )
    .orderBy(desc(emailVerifications.createdAt))
    .limit(1);

  if (!row) return { ok: false };

  const expected = hashRecoveryValue(RECOVERY_CODE_PREFIX, input.code);

  if (row.tokenHash !== expected) {
    const spent = row.attempts + 1;

    await db
      .update(emailVerifications)
      .set({
        attempts: sql`${emailVerifications.attempts} + 1`,
        /*
          达到上限即让该行立即失效，而不是等到过期：验证码是短数字，把次数留在
          「还可以再试」的状态等于把穷举窗口留到有效期结束。
        */
        ...(spent >= input.maxAttempts ? { consumedAt: now } : {}),
      })
      .where(eq(emailVerifications.id, row.id));

    return { ok: false };
  }

  const claimed = await db
    .update(emailVerifications)
    .set({ consumedAt: now })
    .where(
      and(
        eq(emailVerifications.id, row.id),
        isNull(emailVerifications.consumedAt),
      ),
    )
    .returning({ id: emailVerifications.id });

  /*
    没抢到 —— 两次提交并发到了同一行，另一次先核销了。回失败，与「已经用过」同一条。
  */
  if (claimed.length === 0) return { ok: false };

  return { ok: true, userId: row.userId, email: row.email };
}

/**
 * 身份验证通过之后发一张凭据，供设置新密码一步使用。
 *
 * 凭据与验证码分成两行，而不是拿验证码本身当凭据：验证码在校验时已经核销，而核销
 * 与真正改口令之间还隔着用户输入两次新密码的时间。凭据是 32 字节随机的，猜不出来，
 * 有效期由设置项决定。
 */
export async function createRecoveryTicket(input: {
  userId: string;
  email: string;
  ttlSeconds: number;
  now?: Date;
}): Promise<ActionResult<{ ticket: string; expiresAt: Date }>> {
  const now = input.now ?? new Date();
  const ticket = randomBytes(32).toString("base64url");
  const expiresAt = new Date(now.getTime() + input.ttlSeconds * 1000);

  /*
     双写。该处曾经漏掉：票据行只写了明文列，平时靠消费端的回退照常可用，
    但停写旧列、旧列被删之后其既无密文也无明文，`consumeRecoveryTicket` 取不到地址。
    探针里该条「email_verifications 的每一处 insert 都双写」的台账判据就是为此加的。
  */
  await db.insert(emailVerifications).values({
    userId: input.userId,
    email: input.email,
    ...(await sealUserEmail(input.email)),
    tokenHash: hashRecoveryValue(RECOVERY_TICKET_PREFIX, ticket),
    purpose: "reset",
    expiresAt,
  });

  return ok({ ticket, expiresAt });
}

export type RecoveryTicketResult =
  | { ok: true; userId: string; email: string }
  | { ok: false };

/**
 * 核销一张凭据。
 *
 * 与 consumeVerification() 同一条判据：条件更新保证并发下只有一次成功。查不到、
 * 已过期、已核销三种情形合成同一个失败 —— 用户能做的都是重新申请验证码。
 */
export async function consumeRecoveryTicket(
  ticket: string,
  now: Date = new Date(),
): Promise<RecoveryTicketResult> {
  const tokenHash = hashRecoveryValue(RECOVERY_TICKET_PREFIX, ticket);

  const [row] = await db
    .select({
      id: emailVerifications.id,
      userId: emailVerifications.userId,
      email: emailVerifications.email,
      emailEnc: emailVerifications.emailEnc,
      expiresAt: emailVerifications.expiresAt,
      consumedAt: emailVerifications.consumedAt,
    })
    .from(emailVerifications)
    .where(eq(emailVerifications.tokenHash, tokenHash))
    .limit(1);

  if (!row || row.consumedAt) return { ok: false };
  if (row.expiresAt.getTime() <= now.getTime()) return { ok: false };

  const claimed = await db
    .update(emailVerifications)
    .set({ consumedAt: now })
    .where(
      and(
        eq(emailVerifications.id, row.id),
        isNull(emailVerifications.consumedAt),
      ),
    )
    .returning({ id: emailVerifications.id });

  if (claimed.length === 0) return { ok: false };

  return {
    ok: true,
    userId: row.userId,
    /*
      邮箱在该层解开：调用方拿其去发信。返回密文的表现是「信发不出去」，或者
      更糟 —— 发给一串 enc:v2:。密文为空时退回旧列，所以两种行形态都对。
    */
    email: (await openEmailValue(row.emailEnc, row.email)) ?? row.email,
  };
}
