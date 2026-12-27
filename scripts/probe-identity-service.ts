/**
 * 统一身份中心 · 服务层探针。
 *
 *   NODE_OPTIONS=--conditions=react-server npx tsx scripts/probe-identity-service.ts
 *
 * ⚠️ **它会写库。** 所有夹具都带 `probe-` 前缀，跑完按前缀精确自清，
 * 并打印残留数（四项都应为 0）。它**不动库里的真实数据** —— 用的那个用户
 * 是只读引用的（外键需要），不修改它。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  这里测的是「只跑 typecheck 看不出来」的那些东西
 * ══════════════════════════════════════════════════════════════════════════
 * 类型能保证签名对，保证不了：
 *
 *   - 授权码**用过一次之后还能不能再换一次**（重放）
 *   - 拿错 verifier 的请求会不会把码**消费掉**（于是合法那一方兑换不了）
 *   - 撤销令牌之后它是不是真的查不出来了
 *   - 限流第 N+1 次是不是真的被拦
 *
 * 这几条都是「实现看起来对、实际不对」的典型位置。
 */

import "dotenv/config";

import { eq, like, or } from "drizzle-orm";

import { db } from "@/lib/db";
import {
  identityAuthorizationCodes,
  identityClients,
  identityProducts,
  identityRateLimits,
  identityTokens,
  users,
} from "@/lib/db/schema";
import {
  exchangeAuthorizationCode,
  issueAuthorizationCode,
} from "@/lib/identity/codes";
import { challengeFromVerifier } from "@/lib/identity/oauth/pkce";
import {
  consumeRateLimit,
  rateLimitBucket,
} from "@/lib/identity/rate-limits";
import {
  ROTATION_REASON,
  findToken,
  isTokenUsable,
  issueTokenPair,
  revokeToken,
  revokeTokensForClient,
} from "@/lib/identity/tokens";

/* -------------------------------------------------------------------------- */
/* 断言                                                                        */
/* -------------------------------------------------------------------------- */

let passed = 0;
const failures: string[] = [];

function check(label: string, condition: boolean, detail = "") {
  if (condition) {
    passed += 1;
    console.log(`  ✓ ${label}`);
  } else {
    failures.push(`${label}${detail ? ` — ${detail}` : ""}`);
    console.log(`  ✗ ${label}${detail ? ` — ${detail}` : ""}`);
  }
}

function section(title: string) {
  console.log(`\n${title}`);
}

/*
  退出守卫（坑清单第 20 条）：异步探针如果有个用例挂住了，Node 可能在它之前
  就退出 —— 退出码 0、摘要不打印、后面一条断言都没跑，而**看起来是通过**。
*/
let reported = false;
process.on("exit", () => {
  if (reported) return;
  console.error("⚠️ 探针在打印结果之前就退出了 —— 那是失败，不是通过。");
  process.exitCode = 1;
});

/* -------------------------------------------------------------------------- */
/* 夹具名字                                                                    */
/* -------------------------------------------------------------------------- */

const SUFFIX = `probe-${Date.now().toString(36)}`;
const PRODUCT_SLUG = `${SUFFIX}-product`;
const CLIENT_ID = `${SUFFIX}-client`;
const REDIRECT_URI = `https://${SUFFIX}.example/oauth/callback`;
const BUCKET = rateLimitBucket("probe", "client", SUFFIX);

const VERIFIER = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
const CHALLENGE = challengeFromVerifier(VERIFIER);

async function cleanup(userId: string) {
  await db
    .delete(identityRateLimits)
    .where(like(identityRateLimits.bucketKey, `%${SUFFIX}%`));
  await db
    .delete(identityTokens)
    .where(
      or(
        eq(identityTokens.clientId, CLIENT_ID),
        like(identityTokens.clientId, `%${SUFFIX}%`),
      ),
    );
  await db
    .delete(identityAuthorizationCodes)
    .where(eq(identityAuthorizationCodes.clientId, CLIENT_ID));
  await db
    .delete(identityClients)
    .where(like(identityClients.clientId, `%${SUFFIX}%`));
  await db
    .delete(identityProducts)
    .where(like(identityProducts.slug, `%${SUFFIX}%`));
  // 用户只是被引用，不删 —— 它可能是站主的真实账号。
  void userId;
}

/* -------------------------------------------------------------------------- */
/* 主流程                                                                      */
/* -------------------------------------------------------------------------- */

async function main() {
  /* ---- 准备 ---------------------------------------------------------- */

  const [existingUser] = await db.select({ id: users.id }).from(users).limit(1);

  if (!existingUser) {
    console.error("✗ 库里一个用户都没有 —— 先走一遍 OOBE 或跑 pnpm db:seed。");
    process.exit(1);
  }

  const userId = existingUser.id;
  console.log(`--- 夹具后缀 ${SUFFIX} · 用户 ${userId.slice(0, 8)}… ---`);

  const [product] = await db
    .insert(identityProducts)
    .values({ slug: PRODUCT_SLUG, name: "探针产品" })
    .returning({ id: identityProducts.id });

  await db.insert(identityClients).values({
    productId: product.id,
    clientId: CLIENT_ID,
    clientSecretHash: "probe-hash",
    name: "探针应用",
    clientType: "confidential",
    redirectUris: [REDIRECT_URI],
    allowedOrigins: [`https://${SUFFIX}.example`],
    allowedScopes: ["openid", "profile"],
  });

  /* ---- A. 授权码 ------------------------------------------------------ */

  section("A. 授权码");

  const issued = await issueAuthorizationCode({
    clientId: CLIENT_ID,
    userId,
    redirectUri: REDIRECT_URI,
    scopes: ["openid", "profile"],
    codeChallenge: CHALLENGE,
    codeChallengeMethod: "S256",
    nonce: "probe-nonce",
  });

  check("签发出一个码", issued.code.length > 0);
  check("寿命在 60 秒上下", issued.expiresAt.getTime() - Date.now() <= 60_000);

  {
    // 库里存的是哈希，不是明文 —— 这条是「库被读走也不等于身份被冒充」的前提。
    const [row] = await db
      .select({ codeHash: identityAuthorizationCodes.codeHash })
      .from(identityAuthorizationCodes)
      .where(eq(identityAuthorizationCodes.clientId, CLIENT_ID))
      .limit(1);

    check("库里存的不是明文", row !== undefined && row.codeHash !== issued.code);
    check("存的是 64 位十六进制摘要", /^[0-9a-f]{64}$/.test(row?.codeHash ?? ""));
  }

  {
    // 先拿一个错的 verifier 去换 —— 它必须失败，**而且不能把码消费掉**。
    const wrong = await exchangeAuthorizationCode({
      code: issued.code,
      clientId: CLIENT_ID,
      redirectUri: REDIRECT_URI,
      codeVerifier: `${VERIFIER}-tampered`,
    });

    check("错误的 verifier 换不到", !wrong.ok);

    // 这一条是关键：码必须还能用。否则任何人都能靠发一个坏请求把别人的授权作废。
    const good = await exchangeAuthorizationCode({
      code: issued.code,
      clientId: CLIENT_ID,
      redirectUri: REDIRECT_URI,
      codeVerifier: VERIFIER,
    });

    check("PKCE 失败之后，正确的 verifier 仍然换得到", good.ok, good.ok ? "" : good.description);
    check("换回来的 user 是发起授权的那个人", good.ok && good.userId === userId);
    check("scope 原样带回来", good.ok && good.scopes.join(",") === "openid,profile");
    check("nonce 原样带回来", good.ok && good.nonce === "probe-nonce");
  }

  {
    // 重放：同一个码再换一次。
    const again = await exchangeAuthorizationCode({
      code: issued.code,
      clientId: CLIENT_ID,
      redirectUri: REDIRECT_URI,
      codeVerifier: VERIFIER,
    });

    check("重放被拒绝", !again.ok);
    check("而且被标记为 replayed（调用方据此记攻击事件）", !again.ok && again.replayed === true);
  }

  {
    // 另一个客户端拿这个码来换 —— 必须拒绝。
    const other = await issueAuthorizationCode({
      clientId: CLIENT_ID,
      userId,
      redirectUri: REDIRECT_URI,
      scopes: ["openid"],
      codeChallenge: CHALLENGE,
      codeChallengeMethod: "S256",
      nonce: null,
    });

    const stolen = await exchangeAuthorizationCode({
      code: other.code,
      clientId: `${SUFFIX}-someone-else`,
      redirectUri: REDIRECT_URI,
      codeVerifier: VERIFIER,
    });

    check("别的 client_id 换不走", !stolen.ok);

    // 回调地址也要一致。
    const wrongUri = await exchangeAuthorizationCode({
      code: other.code,
      clientId: CLIENT_ID,
      redirectUri: `${REDIRECT_URI}-other`,
      codeVerifier: VERIFIER,
    });

    check("回调地址不一致时换不走", !wrongUri.ok);

    // 库里的码没被上面两次失败尝试消费掉。
    const stillGood = await exchangeAuthorizationCode({
      code: other.code,
      clientId: CLIENT_ID,
      redirectUri: REDIRECT_URI,
      codeVerifier: VERIFIER,
    });

    check("两次失败的尝试都没有消费掉这个码", stillGood.ok, stillGood.ok ? "" : stillGood.description);
  }

  {
    const unknown = await exchangeAuthorizationCode({
      code: "probe-does-not-exist",
      clientId: CLIENT_ID,
      redirectUri: REDIRECT_URI,
      codeVerifier: VERIFIER,
    });

    check("不存在的码被拒绝", !unknown.ok);
    check(
      "「不存在」与「不属于你」对外是同一句话（不给探测接口）",
      !unknown.ok && unknown.description === "授权码无效。",
      !unknown.ok ? unknown.description : "",
    );
  }

  /* ---- B. 令牌 -------------------------------------------------------- */

  section("B. 令牌");

  const pair = await issueTokenPair({
    clientId: CLIENT_ID,
    userId,
    scopes: ["openid"],
  });

  check("access 与 refresh 是两个不同的值", pair.accessToken !== pair.refreshToken);

  /*
    `refreshToken` 现在是可空的 —— 没有 `offline_access` 就不签发。
    默认（不传 includeRefresh）是签发，所以这里断言它有。
    取出来存成一个非空局部变量，免得下面每处都写一次 `?? ""`。
  */
  check("默认会签发 refresh token", pair.refreshToken !== null);
  const refreshToken = pair.refreshToken ?? "";

  {
    const access = await findToken(pair.accessToken);
    check("按明文能查到 access", access !== null);
    check("kind 是 access", access?.kind === "access");
    check("新签的令牌可用", access !== null && isTokenUsable(access, "access"));
    check("access 拿去当 refresh 用会被 kind 检查挡住", access !== null && !isTokenUsable(access, "refresh"));

    const refresh = await findToken(refreshToken);
    check("kind 是 refresh", refresh?.kind === "refresh");
  }

  {
    check("乱编的令牌查不到", (await findToken("probe-nope")) === null);
  }

  {
    // 撤销之后必须查不出来（用 isTokenUsable 判）。
    const revoked = await revokeToken(
      (await findToken(pair.accessToken))!.tokenHash,
      "探针撤销",
    );
    check("撤销返回 true", revoked);

    const after = await findToken(pair.accessToken);
    check("撤销之后不可用", after !== null && !isTokenUsable(after));
    check("撤销原因被记下", after?.revokedReason === "探针撤销");

    const twice = await revokeToken(
      (await findToken(pair.accessToken))!.tokenHash,
      "第二次撤销",
    );
    check("重复撤销返回 false（不覆盖最初的原因）", !twice);

    const final = await findToken(pair.accessToken);
    check("原因仍是第一次那个", final?.revokedReason === "探针撤销");
  }

  {
    // refresh 仍然是好的 —— 撤销 access 不该连带撤销 refresh。
    const refresh = await findToken(refreshToken);
    check("撤销 access 不影响 refresh", refresh !== null && isTokenUsable(refresh));
  }

  {
    /*
      **刷新令牌重用检测的数据前提。**

      ⚠️ 检测本身在 token 端点里（要发 HTTP 请求才跑得到），这一节测的是它依赖的
      那件事：**被轮换掉的令牌必须留下一个可辨认的标记**。判据是
      `revokedReason === ROTATION_REASON`，而那个字符串必须与端点用的是同一个 ——
      抄成两段的话，改了一处另一处就静默失配，而失效的表现是「重用检测永远不触发」，
      只在出事的第天才发现。
    */
    const rotating = await issueTokenPair({
      clientId: CLIENT_ID,
      userId,
      scopes: ["openid"],
    });
    const rotatingRefresh = rotating.refreshToken ?? "";

    await revokeToken(
      (await findToken(rotatingRefresh))?.tokenHash ?? "",
      ROTATION_REASON,
    );

    const rotated = await findToken(rotatingRefresh);
    check(
      "被轮换的 refresh 留下可辨认的标记",
      rotated?.revokedReason === ROTATION_REASON,
      String(rotated?.revokedReason),
    );
    check("那个标记不是随便一个字符串", ROTATION_REASON.length > 0);
  }

  {
    // 反方向：**别的原因**撤销的令牌不该被误判成「重用」——
    // 误判的后果是把一个正常登出的用户整条链撤掉。
    const other = await issueTokenPair({
      clientId: CLIENT_ID,
      userId,
      scopes: ["openid"],
    });
    const otherRefresh = other.refreshToken ?? "";

    await revokeToken(
      (await findToken(otherRefresh))?.tokenHash ?? "",
      "用户登出",
    );

    const revokedOther = await findToken(otherRefresh);
    check(
      "别的原因撤销的不会被误判成重用",
      revokedOther?.revokedReason !== ROTATION_REASON,
      String(revokedOther?.revokedReason),
    );
  }

  {
    // 批量撤销（授权码重放时的处置）。
    const count = await revokeTokensForClient(userId, CLIENT_ID, "探针批量撤销");
    check("批量撤销至少撤到了 refresh", count >= 1);

    const refresh = await findToken(refreshToken);
    check("批量撤销之后 refresh 不可用", refresh !== null && !isTokenUsable(refresh));
  }

  /* ---- C. 限流 -------------------------------------------------------- */

  section("C. 限流");

  {
    const limit = 3;
    const windowMs = 60_000;

    const results = [];
    for (let i = 0; i < limit + 1; i += 1) {
      results.push(
        await consumeRateLimit({ bucketKey: BUCKET, limit, windowMs }),
      );
    }

    check(`前 ${limit} 次放行`, results.slice(0, limit).every((r) => r.allowed));
    check(`第 ${limit + 1} 次被拦`, results[limit].allowed === false);
    check("被拦时 remaining 是 0", results[limit].remaining === 0);
    check("第一次的 remaining 是 limit-1", results[0].remaining === limit - 1);
    check("limit 原样回报", results[0].limit === limit);

    // 换一个桶 —— 计数独立。这一条挡的是「换 client_id 就重置计数」那种绕过。
    const otherBucket = await consumeRateLimit({
      bucketKey: rateLimitBucket("probe", "client", `${SUFFIX}-other`),
      limit,
      windowMs,
    });
    check("另一个桶不受影响", otherBucket.allowed && otherBucket.remaining === limit - 1);
  }

  /* ---- 清理 ----------------------------------------------------------- */

  section("清理");

  await cleanup(userId);

  const leftoverCodes = await db
    .select({ id: identityAuthorizationCodes.id })
    .from(identityAuthorizationCodes)
    .where(like(identityAuthorizationCodes.clientId, `%${SUFFIX}%`));
  const leftoverTokens = await db
    .select({ id: identityTokens.id })
    .from(identityTokens)
    .where(like(identityTokens.clientId, `%${SUFFIX}%`));
  const leftoverClients = await db
    .select({ id: identityClients.id })
    .from(identityClients)
    .where(like(identityClients.clientId, `%${SUFFIX}%`));
  const leftoverProducts = await db
    .select({ id: identityProducts.id })
    .from(identityProducts)
    .where(like(identityProducts.slug, `%${SUFFIX}%`));

  check("授权码残留为 0", leftoverCodes.length === 0, String(leftoverCodes.length));
  check("令牌残留为 0", leftoverTokens.length === 0, String(leftoverTokens.length));
  check("应用残留为 0", leftoverClients.length === 0, String(leftoverClients.length));
  check("产品残留为 0", leftoverProducts.length === 0, String(leftoverProducts.length));

  /* ---- 摘要 ----------------------------------------------------------- */

  reported = true;
  console.log(
    failures.length === 0
      ? `\n全部通过（${passed} 条）\n`
      : `\n${passed} 条通过，${failures.length} 条失败：\n${failures.map((f) => `  ✗ ${f}`).join("\n")}\n`,
  );

  process.exit(failures.length === 0 ? 0 : 1);
}

main().catch((error: unknown) => {
  console.error("\n✗ 探针自己崩了：", error);
  process.exit(1);
});
