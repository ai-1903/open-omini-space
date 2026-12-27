import "server-only";

import { createHash, randomBytes } from "node:crypto";

import { and, count, desc, eq, gt, isNotNull, isNull, or } from "drizzle-orm";

import { db } from "@/lib/db";
import {
  emailVerifications,
  type emailVerificationPurposeEnum,
} from "@/lib/db/schema";
import { fail, ok, type ActionResult } from "@/lib/errors";
import { getUserByUid } from "@/lib/services/users";
import { openValue, sealValue } from "@/lib/keyring";
import { looksSealedData, readKeyId } from "@/lib/keyring/seal";
import {
  emailIndexOf,
  sealUserEmail,
} from "@/lib/services/user-protected-fields";

import {
  EMAIL_DAILY_LIMIT,
  EMAIL_RESEND_COOLDOWN_MS,
  EMAIL_VERIFICATION_TTL_MS,
  dailyWindowStart,
} from "./settings";

/**
 * 邮箱验证的令牌：发一枚、用一枚。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  四条规矩的落点
 * ══════════════════════════════════════════════════════════════════════════
 *   哈希存储   库里只存 SHA-256，明文只在邮件里
 *   30 分钟     `expiresAt`，消费时判
 *   一次性      `consumedAt`，用条件更新保证并发下也只有一次成功
 *   两条限流    重发冷却与每日上限，**从这张表本身算**（不另开计数表）
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么限流的两个数要分开报出去
 * ══════════════════════════════════════════════════════════════════════════
 * 「60 秒之后再试」与「今天已经发满了」对用户是两件事：前者等一会儿就行，后者要等到
 * 明天。合成一句「发送太频繁」会让第二种人反复点 —— 而每次点都失败，看起来像坏了。
 */

export type EmailVerificationPurpose =
  (typeof emailVerificationPurposeEnum.enumValues)[number];

/** 令牌的哈希。与 `sessions` 那边同一个做法。 */
export function hashVerificationToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/* -------------------------------------------------------------------------- */
/* 限流                                                                        */
/* -------------------------------------------------------------------------- */

/**
 * 一次发信限流判定的结果。
 *
 * `remainingToday` 在三种情形下都给：界面要显示「今天还剩几次」，而该数只在
 * 判定当时算得出来（发信之后即少一封）。上限用尽时恒为 0。
 */
export type SendGate =
  | { ok: true; remainingToday: number }
  /** 冷却期内。带上还要等多久，好让界面显示一个倒计时。 */
  | {
      ok: false;
      reason: "cooldown";
      retryAfterMs: number;
      remainingToday: number;
    }
  /** 这一天的额度用完了。 */
  | { ok: false; reason: "daily_limit"; remainingToday: 0 };

/**
 * 冷却时长可以按动作覆盖。
 *
 * 默认沿用 60 秒常量（注册、链接重置、更改邮箱、自助找回的首发都走默认）。
 * 只有自助找回的重发动作传入设置里的「邮箱验证码重发间隔」；本路径上该间隔取代
 * 60 秒，理由见 `actions/password-reset.ts` 里重发动作的注释。
 */
export type SendGateOptions = {
  cooldownMs?: number;
};

/**
 * 现在能不能给这个邮箱发一封。
 *
 * ⚠️ 按**邮箱地址**计，不按用户。防的是「对某个地址反复轰炸」—— 换邮箱的时候同一个
 * 用户会先后出现两个地址，而那时候被轰炸的是新地址。按用户计的话，一个刚改完地址的人
 * 能立刻把新地址轰满。
 */
export async function checkSendAllowed(
  email: string,
  now: Date = new Date(),
  options: SendGateOptions = {},
): Promise<SendGate> {
  const cooldownMs = options.cooldownMs ?? EMAIL_RESEND_COOLDOWN_MS;

  /*
     限流判据必须同时认两种行形态：已回填的（email_index 有值）与尚未回填的
    （只有旧明文列）。只认一种的后果是静默的 —— 要么限流失效（同一地址被轰），
    要么把正常用户误限流，两边都不报错。所以两条判据并进同一个 OR，一次计数。
  */
  const index = emailIndexOf(email);
  const matchesEmail =
    index === null
      ? eq(emailVerifications.email, email)
      : or(
          eq(emailVerifications.emailIndex, index),
          eq(emailVerifications.email, email),
        );

  const [latest] = await db
    .select({ createdAt: emailVerifications.createdAt })
    .from(emailVerifications)
    .where(matchesEmail)
    .orderBy(desc(emailVerifications.createdAt))
    .limit(1);

  const [recent] = await db
    .select({ total: count() })
    .from(emailVerifications)
    .where(
      and(
        matchesEmail,
        gt(emailVerifications.createdAt, dailyWindowStart(now)),
      ),
    );

  const sentToday = recent?.total ?? 0;
  const remainingToday = Math.max(0, EMAIL_DAILY_LIMIT - sentToday);

  if (latest) {
    const elapsed = now.getTime() - latest.createdAt.getTime();

    if (elapsed < cooldownMs) {
      return {
        ok: false,
        reason: "cooldown",
        retryAfterMs: cooldownMs - elapsed,
        remainingToday,
      };
    }
  }

  if (sentToday >= EMAIL_DAILY_LIMIT) {
    return { ok: false, reason: "daily_limit", remainingToday: 0 };
  }

  return { ok: true, remainingToday };
}

/**
 * 发信限流被挡住时给用户的提示。
 *
 * 两个数分开报出去的理由见文件头。链接链路与自助找回的验证码读同一处，免得两处
 * 各写一遍、改口径时只改到一处。
 */
export function sendGateMessage(
  gate: Extract<SendGate, { ok: false }>,
): string {
  if (gate.reason === "cooldown") {
    const seconds = Math.ceil(gate.retryAfterMs / 1000);
    return `请等待 ${seconds} 秒后再试。`;
  }

  return `今天发往此邮箱的验证邮件已达上限（${EMAIL_DAILY_LIMIT} 封），请明天再试。`;
}

/* -------------------------------------------------------------------------- */
/* 发一枚                                                                      */
/* -------------------------------------------------------------------------- */

/**
 * 生成一枚令牌。**返回的明文只此一次** —— 它随邮件发出去，库里那份是哈希。
 *
 * ⚠️ 限流在**这里面**判，不在调用方。理由是它是一个不可绕过的前提：任何一条发信路径
 * 都该先过它。放在调用点的话，新加一条路径时会漏 —— 而漏掉的表现是「多了一个能轰炸
 * 别人邮箱的入口」，不会有任何报错。
 */
export async function createVerification(input: {
  userId: string;
  email: string;
  purpose: EmailVerificationPurpose;
}): Promise<
  ActionResult<{ token: string; expiresAt: Date }>
> {
  const now = new Date();
  const gate = await checkSendAllowed(input.email, now);

  if (!gate.ok) {
    return fail("RATE_LIMITED", sendGateMessage(gate));
  }

  /*
    ⚠️ 32 字节的随机，base64url 编成 43 个字符。

    与 `sessions` 的令牌同一个量级。它短于密码、长于任何能猜的东西 —— 而这一枚令牌
    换到的是「改这个账号的邮箱」，值得按会话令牌的标准来。
  */
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(now.getTime() + EMAIL_VERIFICATION_TTL_MS);

  await db.insert(emailVerifications).values({
    userId: input.userId,
    email: input.email,
    ...(await sealUserEmail(input.email)),
    tokenHash: hashVerificationToken(token),
    purpose: input.purpose,
    expiresAt,
  });

  return ok({ token, expiresAt });
}

/* -------------------------------------------------------------------------- */
/* 用一枚                                                                      */
/* -------------------------------------------------------------------------- */

export type ConsumeVerificationResult =
  | {
      ok: true;
      userId: string;
      email: string;
      purpose: EmailVerificationPurpose;
    }
  | { ok: false; reason: "not_found" | "expired" | "used" };

/**
 * 核销一枚令牌。
 *
 * 「不存在」「过期了」「已经用过」分三种报 —— 令牌是 32 字节随机的，猜不出来，
 * 所以区分它们不会给谁一条探测的口子；而它们对用户是三句不同的话。
 *
 * ⚠️ 核销那一下用**条件更新**（`WHERE consumed_at IS NULL`）而不是
 * 「先读、再写」。同一枚链接被点两次、或者两个标签页同时打开时会并发到这里，
 * 而「先读、再写」的写法下两个请求都会读到「没用过」，于是**两件事都办成了** ——
 * 对「改邮箱」那种动作就是改了两次，而第二次用的是同一枚已经不该再有效的令牌。
 */
export async function consumeVerification(
  token: string,
  now: Date = new Date(),
): Promise<ConsumeVerificationResult> {
  const tokenHash = hashVerificationToken(token);

  const [row] = await db
    .select({
      id: emailVerifications.id,
      userId: emailVerifications.userId,
      email: emailVerifications.email,
      purpose: emailVerifications.purpose,
      expiresAt: emailVerifications.expiresAt,
      consumedAt: emailVerifications.consumedAt,
    })
    .from(emailVerifications)
    .where(eq(emailVerifications.tokenHash, tokenHash))
    .limit(1);

  if (!row) return { ok: false, reason: "not_found" };
  if (row.consumedAt) return { ok: false, reason: "used" };
  if (row.expiresAt.getTime() <= now.getTime()) {
    return { ok: false, reason: "expired" };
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
    没抢到 —— 说明上面那几行读完与这一行写之间，另一个请求先核销了。
    回「已经用过」而不是「成功」，那正是并发下正确的那一侧。
  */
  if (claimed.length === 0) return { ok: false, reason: "used" };

  return {
    ok: true,
    userId: row.userId,
    email: row.email,
    purpose: row.purpose,
  };
}

/* --- 受保护域：验证行的邮箱密文 --- */

/*
   该域曾经漏在受保护字段注册表之外（与 users.email 是同一个缺口）。该表的行
  短命（30 分钟），但同样会被轮换的退役闸门数到：某一代钥匙上只存着验证行邮箱
  密文时，闸门数到 0 就会允许删该代，而此处的密文仍引用其 —— 后果是发信与找回
  流程读不出地址。

  所以其也要有自身的清点、重写与待迁判据，并存进注册表。
*/

/* `email_verifications.email_enc` 里每个 keyId 各还有几个值在用。 */
export async function countVerificationEmailSealedByKeyId(): Promise<
  Map<string, number>
> {
  const counts = new Map<string, number>();

  const rows = await db
    .select({ value: emailVerifications.emailEnc })
    .from(emailVerifications)
    .where(isNotNull(emailVerifications.emailEnc));

  for (const row of rows) {
    const value = row.value as string | null;
    if (value === null || !looksSealedData(value)) continue;

    const keyId = readKeyId(value);
    counts.set(keyId, (counts.get(keyId) ?? 0) + 1);
  }

  return counts;
}

/** 把 `email_verifications.email_enc` 里未用当前代封存的值逐个改成当前代。 */
export async function reencryptVerificationEmailSealedToCurrent(
  currentKeyId: string,
): Promise<{ rewritten: number; alreadyCurrent: number }> {
  let rewritten = 0;
  let alreadyCurrent = 0;

  const rows = await db
    .select({ id: emailVerifications.id, value: emailVerifications.emailEnc })
    .from(emailVerifications)
    .where(isNotNull(emailVerifications.emailEnc));

  for (const row of rows) {
    const value = row.value as string | null;

    if (value === null || !looksSealedData(value)) continue;

    if (readKeyId(value) === currentKeyId) {
      alreadyCurrent += 1;
      continue;
    }

    const plaintext = await openValue(value);
    await db
      .update(emailVerifications)
      .set({ emailEnc: await sealValue("data", plaintext) })
      .where(eq(emailVerifications.id, row.id));

    rewritten += 1;
  }

  return { rewritten, alreadyCurrent };
}

/* 是否还有「旧形态」的验证行邮箱：邮箱非空、密文为空。存在性查询。 */
export async function hasPendingVerificationEmailEncryption(): Promise<boolean> {
  const [row] = await db
    .select({ id: emailVerifications.id })
    .from(emailVerifications)
    .where(
      and(
        isNotNull(emailVerifications.email),
        isNull(emailVerifications.emailEnc),
      ),
    )
    .limit(1);

  return row !== undefined;
}

/** 一张待补的验证行。`preview` 只给命令行看，不含明文。 */
export type VerificationEmailBackfillPlan = {
  id: string;
  preview: string;
};

export type VerificationEmailBackfillResult = {
  plans: VerificationEmailBackfillPlan[];
  scanned: number;
  written: number;
  remaining: number;
};

/**
 * 把验证行里「只有明文列」的地址补上密文与盲索引。
 *
 * 与用户该份回填同一形状：默认试运行、幂等、只写密文列、旧列一个字节不碰。
 * 单独成一条路径的理由是其落在另一张表上（`email_verifications`），但判据相同 ——
 * 迁完之后该域的 `hasPending` 必须变假，否则「判得动却迁不动」会把后台拦在门前。
 *
 * `uid` 可选：给命令行单行查看用（内部先按 uid 找到 userId 再收窄）。
 */
export async function backfillVerificationEmails(options?: {
  apply?: boolean;
  uid?: number;
}): Promise<VerificationEmailBackfillResult> {
  const apply = options?.apply ?? false;

  let userId: string | null = null;

  if (options?.uid !== undefined) {
    /*
      经用户中心的服务层拿该行，不直接查 users 表：check:identity 的规矩是
      用户数据只能经 lib/services/users.ts 或 lib/auth 访问。
    */
    const owner = await getUserByUid(options.uid);

    userId = owner?.id ?? null;

    if (userId === null) {
      return { plans: [], scanned: 0, written: 0, remaining: 0 };
    }
  }

  const rows = await db
    .select()
    .from(emailVerifications)
    .where(
      and(
        isNotNull(emailVerifications.email),
        isNull(emailVerifications.emailEnc),
        ...(userId === null ? [] : [eq(emailVerifications.userId, userId)]),
      ),
    );

  const plans: VerificationEmailBackfillPlan[] = [];
  let written = 0;

  for (const row of rows) {
    const sealed = await sealUserEmail(row.email);

    if (!apply) {
      plans.push({ id: row.id, preview: sealed.emailEnc.slice(0, 22) });
      continue;
    }

    /*
      两列一起写：`email_index` 是限流判据走的该列，只写密文会让上述行在
      索引该路查不到（限流静默失效）。
    */
    await db
      .update(emailVerifications)
      .set({ emailEnc: sealed.emailEnc, emailIndex: sealed.emailIndex })
      .where(eq(emailVerifications.id, row.id));

    written += 1;
  }

  const remainingRows = await db
    .select({ id: emailVerifications.id })
    .from(emailVerifications)
    .where(
      and(
        isNotNull(emailVerifications.email),
        isNull(emailVerifications.emailEnc),
        ...(userId === null ? [] : [eq(emailVerifications.userId, userId)]),
      ),
    );

  return {
    plans,
    scanned: rows.length,
    written,
    remaining: remainingRows.length,
  };
}
