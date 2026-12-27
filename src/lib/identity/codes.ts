import "server-only";

import { and, eq, isNull } from "drizzle-orm";

import { db } from "@/lib/db";
import { identityAuthorizationCodes } from "@/lib/db/schema";

import { hashSecret, randomToken } from "./crypto";
import { evaluateTokenPkce, type PkcePolicyClient } from "./oauth/pkce";

/*
  授权码的签发与兑换。

  ══════════════════════════════════════════════════════════════════════════
  三条不变量，每一条都对应一种真实的攻击
  ══════════════════════════════════════════════════════════════════════════

  1. **只用一次。** 重复兑换 = 有人在抢在我们前面换了。RFC 6749 §4.1.2 要求
     这时**撤销此前由该码签发的一切**（那是账号接管的信号）。本文件把
     「这是重放」明确报给调用方（`replayed: true`），由它决定怎么处置 ——
     撤销动作涉及令牌表，不属于这一层。

  2. **换它的人必须和发起授权的是同一个客户端，回调地址也必须一模一样。**
     这两条是绑在一起的：授权码是**通过浏览器**送回去的，能被截获；
     而 PKCE 与「回调地址必须与授权时一致」共同保证截获者换不走。

  3. **60 秒。** 它只够走完一次跳转。窗口越长，被截获的码越有用。
*/

/** 授权码的寿命。RFC 6749 §4.1.2 建议「不超过几分钟」，这里取更短的。 */
const CODE_TTL_MS = 60 * 1000;

export type IssuedAuthorizationCode = {
  /** **明文**。只在这一刻存在，之后库里只有它的哈希。 */
  code: string;
  expiresAt: Date;
};

export async function issueAuthorizationCode(input: {
  clientId: string;
  userId: string;
  redirectUri: string;
  scopes: readonly string[];
  codeChallenge: string | null;
  codeChallengeMethod: string | null;
  nonce: string | null;
}): Promise<IssuedAuthorizationCode> {
  const code = randomToken(32);
  const expiresAt = new Date(Date.now() + CODE_TTL_MS);

  await db.insert(identityAuthorizationCodes).values({
    codeHash: hashSecret(code),
    clientId: input.clientId,
    userId: input.userId,
    redirectUri: input.redirectUri,
    scopes: [...input.scopes],
    codeChallenge: input.codeChallenge,
    codeChallengeMethod: input.codeChallengeMethod,
    nonce: input.nonce,
    expiresAt,
  });

  return { code, expiresAt };
}

export type CodeExchangeResult =
  | {
      ok: true;
      userId: string;
      scopes: string[];
      nonce: string | null;
      authTime: Date;
    }
  | {
      ok: false;
      description: string;
      /**
       * 这个码**已经被兑换过**。调用方应当把它当成一次攻击信号：
       * 记 `identity.codeReplayed` 事件，并撤销该用户在该应用下的令牌。
       */
      replayed: boolean;
      /**
       * 重放时带上 —— 调用方要靠它去撤销那一组令牌。
       *
       * 「码不存在」那种情况没有它：那一行根本没查到，也就没有「谁的令牌要撤」
       * 这个问题。（可选，而不是 `null`，正是为了让这两种情况在类型上可分辨。）
       */
      userId?: string;
    };

/**
 * 兑换授权码。
 *
 * ⚠️ **消费是原子的。** 用一条带 `consumed_at IS NULL` 条件的 UPDATE 来「占住」
 * 这个码，再根据受影响的行数判断有没有抢到 —— 而不是先查后改。后者在并发下
 * 有一个真实的竞态：两个请求同时读到「未消费」，然后都成功兑换，于是同一份
 * 授权换出两组令牌。
 */
export async function exchangeAuthorizationCode(input: {
  code: string;
  clientId: string;
  redirectUri: string;
  codeVerifier: string | null;
  clientPolicy?: PkcePolicyClient;
  clientAuthenticatedWithSecret?: boolean;
}): Promise<CodeExchangeResult> {
  const codeHash = hashSecret(input.code);

  const [row] = await db
    .select()
    .from(identityAuthorizationCodes)
    .where(eq(identityAuthorizationCodes.codeHash, codeHash))
    .limit(1);

  /*
    ⚠️ 认不出来时不区分「没有这个码」与「码不属于这个客户端」——
    对外的说法必须一致，否则就成了一个能探测「某个码存不存在」的接口。
  */
  if (!row) {
    return { ok: false, description: "授权码无效。", replayed: false };
  }

  if (row.consumedAt !== null) {
    // 重放。这一条比「无效」严重得多，所以单独标出来。
    return {
      ok: false,
      description: "该授权码已经被使用过了。",
      replayed: true,
      userId: row.userId,
    };
  }

  if (row.clientId !== input.clientId) {
    return { ok: false, description: "授权码无效。", replayed: false };
  }

  /*
    回调地址必须与授权那一刻**逐字符一致**。这不是重复劳动：授权码是明文经过
    浏览器的，而这一步保证「能把码送到哪」在签发时就定死了。
  */
  if (row.redirectUri !== input.redirectUri) {
    return { ok: false, description: "授权码无效。", replayed: false };
  }

  if (row.expiresAt.getTime() <= Date.now()) {
    return { ok: false, description: "授权码已过期。", replayed: false };
  }

  /*
    PKCE。**先验密码学，再占用这个码** —— 顺序反了的话，一个拿错 verifier 的
    请求会把码消费掉，而合法的那一方随后就兑换不了了（一种免费的拒绝服务）。
  */
  const pkceVerdict = evaluateTokenPkce({
    client: input.clientPolicy ?? {
      clientType: "public",
      authorizationSecurityMode: "enhanced",
    },
    clientAuthenticatedWithSecret: input.clientAuthenticatedWithSecret ?? false,
    storedChallenge: row.codeChallenge,
    storedChallengeMethod: row.codeChallengeMethod,
    codeVerifier: input.codeVerifier,
  });

  if (!pkceVerdict.ok) {
    return { ok: false, description: pkceVerdict.description, replayed: false };
  }

  /*
    到此为止都是「读」，现在才是原子占用：谁把 `consumed_at` 从 NULL 改成非 NULL，
    谁就拿到这个码。受影响行数为 0 说明有并发的另一次兑换抢先了 —— 那同样是重放。
  */
  const claimed = await db
    .update(identityAuthorizationCodes)
    .set({ consumedAt: new Date() })
    .where(
      and(
        eq(identityAuthorizationCodes.id, row.id),
        isNull(identityAuthorizationCodes.consumedAt),
      ),
    )
    .returning({ id: identityAuthorizationCodes.id });

  if (claimed.length === 0) {
    return {
      ok: false,
      description: "该授权码已经被使用过了。",
      replayed: true,
      userId: row.userId,
    };
  }

  return {
    ok: true,
    userId: row.userId,
    scopes: row.scopes,
    nonce: row.nonce,
    authTime: row.authTime,
  };
}
