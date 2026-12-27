import "server-only";

import { and, eq, gt, isNull, lt } from "drizzle-orm";

import { db } from "@/lib/db";
import {
  identityWebauthnChallenges,
  type IdentityWebauthnCeremony,
} from "@/lib/db/schema";
import { randomToken } from "@/lib/identity/crypto";
import { recordEvent } from "@/lib/services/security-events";

import {
  challengeConsumed,
  challengeExpired,
  challengeMismatch,
} from "./errors";

/*
  WebAuthn 挑战的签发与消费。

  ══════════════════════════════════════════════════════════════════════════
  挑战为什么必须落库，而不是塞进一枚签名 Cookie
  ══════════════════════════════════════════════════════════════════════════
  它要同时满足三条：**一次性**、**短时**、**由服务端说了算**。

  前两条 Cookie 表达得了（带上时间戳再签个名就行）。第三条不行 ——
  Cookie 是**用户手里的东西**：他可以不带回来、可以带一份旧的回来、
  也可以把上一枚留着一小时后重放。签名只证明「这确实是我签发的」，
  证明不了「它还没被用过」。

  落库之后，「这个挑战还没被消费」是数据库说的，不是请求说的。
  形状与 `identity_authorization_codes` 完全一致（存起来、标消费、过期即拒），
  区别只在生命周期短得多。

  ── 挑战值是**明文**存的，不是散列 ──────────────────────────────────────
  与授权码相反。理由很直接：授权码是**我们签发、别人出示**，出示时只需比对，
  所以只存散列。而挑战要被**原样交回验证库**去比对 `clientDataJSON.challenge`，
  服务端必须拿得到原文。它与 TOTP 密钥同属「必须可逆」那一类，
  只是它一次性、五分钟就死，风险面小得多。
*/

/**
 * 挑战的有效期。
 *
 * 五分钟是**用户体验**与**风险暴露**之间的取值：够用户摸出手机、看一眼、
 * 用指纹确认；又不至于让一枚躺在浏览器里没人用的挑战活过一个下午。
 *
 * ⚠️ 调大它会同时放宽两条：重放窗口，以及「一个被诱导开始的仪式」的有效期。
 * 后者是 WebAuthn 里少见的真实攻击面 —— 用户被骗着开了一次注册，
 * 而那一枚挑战如果活得很久，攻击者就有更多时间来完成它。
 */
export const CHALLENGE_TTL_MS = 5 * 60 * 1000;

/**
 * 签发一枚挑战。
 *
 * ⚠️ **同一 (用户, 仪式) 下只允许有一枚活着的挑战。** 签发新的时，
 * 旧的那枚**直接删掉**。
 *
 * ── 为什么是删除，而不是「标记成已消费」 ────────────────────────────────
 * 标成已消费的话，一个**良性的**多标签行为会撞上重放检测：用户在两个标签页里
 * 各点了一次「添加 Passkey」，在第一个里完成，第二个里提交的还是**被后来那枚
 * 顶掉的**旧挑战 —— 而那条路径会记一条 80 分的 `identity.challengeReplayed`。
 * 两个标签页不是攻击，不该在安全日志里留一条最重的负面事件。
 *
 * 删掉之后，「旧的」与「从来没存在过」不可区分，于是它落进「过期 / 不存在」
 * 那条分支 —— 干净地失败，不冤枉人。**真正的重放仍然是可检测的**：
 * 那说的是同一枚挑战**已被消费之后**又被提交一次，而行还在（`consumed_at` 非空），
 * 所以那条路径一点没放宽。
 */
export async function issueChallenge(input: {
  userId: string;
  ceremony: IdentityWebauthnCeremony;
}): Promise<{ challenge: string; expiresAt: Date }> {
  const challenge = randomToken();
  const now = new Date();
  const expiresAt = new Date(now.getTime() + CHALLENGE_TTL_MS);

  await db.transaction(async (tx) => {
    await tx
      .delete(identityWebauthnChallenges)
      .where(
        and(
          eq(identityWebauthnChallenges.userId, input.userId),
          eq(identityWebauthnChallenges.ceremony, input.ceremony),
          isNull(identityWebauthnChallenges.consumedAt),
        ),
      );

    await tx.insert(identityWebauthnChallenges).values({
      userId: input.userId,
      ceremony: input.ceremony,
      challenge,
      expiresAt,
    });
  });

  return { challenge, expiresAt };
}

/**
 * 消费一枚挑战。**通过则静默返回，不通过则抛。**
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 消费必须**原子**，否则一次重放可以并发地赢两次
 * ══════════════════════════════════════════════════════════════════════════
 * 「先查有没有被消费、再写回」是两个语句，中间那个缝隙足够两个并发请求都读到
 * `consumed_at IS NULL`，然后都通过。所以判据写进 `WHERE` 里：
 * `UPDATE ... WHERE consumed_at IS NULL RETURNING` —— 数据库保证只有一行能改到，
 * 第二个请求拿到 0 行。
 *
 * 拿到 0 行之后**再**去查一次原因，只为给用户一句像话的提示。那次查询不承担
 * 任何安全判断 —— 判据已经在上面那个 `UPDATE` 里做完并且做对了。
 */
export async function consumeChallenge(input: {
  userId: string;
  ceremony: IdentityWebauthnCeremony;
  challenge: string;
}): Promise<void> {
  const now = new Date();

  const consumed = await db
    .update(identityWebauthnChallenges)
    .set({ consumedAt: now })
    .where(
      and(
        eq(identityWebauthnChallenges.challenge, input.challenge),
        eq(identityWebauthnChallenges.userId, input.userId),
        eq(identityWebauthnChallenges.ceremony, input.ceremony),
        isNull(identityWebauthnChallenges.consumedAt),
        // 过期的不能被消费 —— 否则「过期」就只是一句提示，而不是一道闸。
        gt(identityWebauthnChallenges.expiresAt, now),
      ),
    )
    .returning({ id: identityWebauthnChallenges.id });

  if (consumed.length > 0) return;

  /* ---- 走到这里说明没消费成。下面只是**归因**，不是判断。 ---- */

  const [row] = await db
    .select({
      userId: identityWebauthnChallenges.userId,
      ceremony: identityWebauthnChallenges.ceremony,
      consumedAt: identityWebauthnChallenges.consumedAt,
      expiresAt: identityWebauthnChallenges.expiresAt,
    })
    .from(identityWebauthnChallenges)
    .where(eq(identityWebauthnChallenges.challenge, input.challenge))
    .limit(1);

  /*
    ⚠️ 查无此行时**按「已过期」处理，不按「不存在」处理**，两者给用户的话也一样。
    区分它们等于告诉调用方「这枚挑战存在过、但被顶掉了还是从来没存在过」——
    对合法用户没有任何用处，对拿它当预言机的人倒是有点用。
  */
  if (!row) challengeExpired();

  /*
    ⚠️ **别人的挑战也走这里，而不是走 `challengeMismatch`。**
    否则「这枚挑战存在，只是不属于你」就成了一个可探测的事实。
    只有「同一个人的挑战、但用途对不上」才明确报 mismatch ——
    那是真出事了（拿注册的挑战去登录），值得让人看见。
  */
  if (row.userId !== input.userId) challengeExpired();

  if (row.ceremony !== input.ceremony) challengeMismatch();

  /*
    真正的重放：同一枚挑战在**已被消费之后**又被提交。
    这条是安全信号，不是用户操作失误，所以记事件（80 分那条）再抛。
  */
  if (row.consumedAt !== null) {
    await recordEvent({
      type: "identity.challengeReplayed",
      userId: input.userId,
      metadata: { ceremony: input.ceremony },
    });

    challengeConsumed();
  }

  challengeExpired();
}

/**
 * 清掉过期的挑战。**不是安全边界**（消费时已经按 `expires_at` 挡过），
 * 只是别让这张表随着时间无限长下去。
 *
 * ⚠️ 留一段宽限期再删：刚过期的行留着能让「为什么失败了」的归因说得出口
 * （见上面那个查询），当场删掉的话，用户看到的就只剩「不存在」。
 */
export async function pruneExpiredChallenges(graceMs = CHALLENGE_TTL_MS): Promise<number> {
  const cutoff = new Date(Date.now() - graceMs);

  const removed = await db
    .delete(identityWebauthnChallenges)
    .where(lt(identityWebauthnChallenges.expiresAt, cutoff))
    .returning({ id: identityWebauthnChallenges.id });

  return removed.length;
}
