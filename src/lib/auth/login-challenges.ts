import "server-only";

import { createHash, randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { and, eq, gt, isNull, sql } from "drizzle-orm";

import { db } from "@/lib/db";
import { loginChallenges, type SessionScope } from "@/lib/db/schema";
import { secureCookies } from "@/lib/security/cookie-security.server";

/*
  「登录到一半」那枚半会话 —— 密码对了、第二因素还没过。

  ══════════════════════════════════════════════════════════════════════════
  它在**另一张表**里，这正是整个设计的关键
  ══════════════════════════════════════════════════════════════════════════
  理由写在 `schema.ts` 的 `loginChallenges` 上面，一句话：
  **`getCurrentUser()` 读的是 `sessions`，半会话进不了那条路** ——
  不是「我们记得排除它」，是它结构上进不来。

  ⚠️ 所以这个文件里的任何东西**都不许**碰 `sessions`。一旦这里也开始签发会话，
  上面那句话就不成立了，而失效的方式是**没有任何报错**。
*/

const CHALLENGE_COOKIE = "space_mfa_challenge";
const CHALLENGE_SCOPE: Record<SessionScope, string> = {
  site: CHALLENGE_COOKIE,
  admin: CHALLENGE_COOKIE,
};

/**
 * 半会话的有效期：**5 分钟**。
 *
 * 它只需要覆盖「看一眼手机、把 6 位数敲进去」。给一天的话，一枚偷来的 cookie
 * 就变成了一张长期可用的「第二因素入场券」—— 而那恰恰是这一整套要防的东西。
 */
const CHALLENGE_TTL_MS = 5 * 60 * 1000;

/**
 * 最多试几次。超了**直接作废这个半会话**，不是清空计数重来。
 *
 * 6 位数的空间是 100 万，5 次与 100 次的区别不在暴力破解（那要几十万次），
 * 而在**给人一个明确的失败边界**：试错太多说明这个人多半该去用恢复码，
 * 而不是继续猜。
 */
export const MAX_LOGIN_CHALLENGE_ATTEMPTS = 5;

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/*
  ⚠️ `secure` 由调用方按**这一次请求的协议**给，不读 `NODE_ENV` ——
  半会话也是会话凭据，明文 http 上带 `Secure` 会让 Safari 直接丢掉它，
  表现是「验证码怎么都对不上」。判据见 `lib/security/cookie-security.ts`。
*/
async function cookieOptions(expires: Date) {
  return {
    httpOnly: true,
    secure: await secureCookies(),
    sameSite: "lax" as const,
    path: "/",
    expires,
  };
}

/** 发一枚半会话，并把令牌种进 cookie。 */
export async function startLoginChallenge(
  userId: string,
  scope: SessionScope,
): Promise<void> {
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + CHALLENGE_TTL_MS);

  /*
    同一个用户在同 scope 下的旧半会话先清掉。

    与 `createSession()` 里那句「同一个账号只保留最近一次登录」同一条理由：
    留着的话，一个开过两次登录页的人会有两枚都还能用的半会话，而
    「按错的那一次」在界面上看不出区别。
  */
  await db
    .delete(loginChallenges)
    .where(
      and(
        eq(loginChallenges.userId, userId),
        eq(loginChallenges.scope, scope),
      ),
    );

  await db.insert(loginChallenges).values({
    userId,
    tokenHash: hashToken(token),
    scope,
    expiresAt,
  });

  const store = await cookies();
  store.set(CHALLENGE_SCOPE[scope], token, await cookieOptions(expiresAt));
}

export type LoginChallengeRef = {
  id: string;
  userId: string;
  scope: SessionScope;
};

/**
 * 读出当前那枚有效的半会话，**不改动任何东西**。
 *
 * 「有效」= 没被用过 + 没过期。试错次数这里**不判** —— 那是
 * `claimLoginChallengeAttempt()` 的事，而两者的失败该说不一样的话。
 */
export async function readLoginChallenge(): Promise<LoginChallengeRef | null> {
  const store = await cookies();
  const token = store.get(CHALLENGE_COOKIE)?.value;
  if (!token) return null;

  const [row] = await db
    .select({
      id: loginChallenges.id,
      userId: loginChallenges.userId,
      scope: loginChallenges.scope,
    })
    .from(loginChallenges)
    .where(
      and(
        eq(loginChallenges.tokenHash, hashToken(token)),
        isNull(loginChallenges.consumedAt),
        gt(loginChallenges.expiresAt, new Date()),
      ),
    )
    .limit(1);

  return row ?? null;
}

/**
 * 记一次尝试，并回答「还让不让试」。
 *
 * ⚠️ **自增与判断在同一条 UPDATE 里**（`WHERE attempts < MAX`）——
 * 先读后写的话，并发提交 5 次错误验证码会让计数少涨几次，而这是**限次**，
 * 少涨一次就是多给攻击者一次机会。
 *
 * 返回 `false` = 这一枚已经试完了（或已被作废）。调用方应当把它**销毁**，
 * 并让用户重新登录 —— 不是清空计数重来。
 */
export async function claimLoginChallengeAttempt(
  id: string,
): Promise<boolean> {
  const rows = await db
    .update(loginChallenges)
    .set({ attempts: sql`${loginChallenges.attempts} + 1` })
    .where(
      and(
        eq(loginChallenges.id, id),
        isNull(loginChallenges.consumedAt),
        sql`${loginChallenges.attempts} < ${MAX_LOGIN_CHALLENGE_ATTEMPTS}`,
      ),
    )
    .returning({ id: loginChallenges.id });

  return rows.length > 0;
}

/** 用掉它（成功之后）。**一次性** —— 用完即焚。 */
export async function consumeLoginChallenge(id: string): Promise<void> {
  await db
    .update(loginChallenges)
    .set({ consumedAt: new Date() })
    .where(eq(loginChallenges.id, id));

  await clearLoginChallengeCookie();
}

/** 作废当前那枚（试错超限、或者用户主动放弃）。 */
export async function abandonLoginChallenge(): Promise<void> {
  const store = await cookies();
  const token = store.get(CHALLENGE_COOKIE)?.value;

  if (token) {
    await db
      .update(loginChallenges)
      .set({ consumedAt: new Date() })
      .where(eq(loginChallenges.tokenHash, hashToken(token)));
  }

  await clearLoginChallengeCookie();
}

/**
 * 把 cookie 抹掉。
 *
 * ⚠️ 抹 cookie **不等于**作废那一行 —— 那一行该由上面两个函数显式写
 * `consumed_at`。只抹 cookie 的话，一个还记得那串令牌的人照样能用它
 * （比如从另一个浏览器发同样的 Cookie 头）。
 */
async function clearLoginChallengeCookie(): Promise<void> {
  const store = await cookies();
  store.set(CHALLENGE_COOKIE, "", await cookieOptions(new Date(0)));
}
