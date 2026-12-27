/**
 * OAuth 同意记录的探针。
 *
 *   NODE_OPTIONS=--conditions=react-server npx tsx scripts/probe-oauth-consent.ts
 *
 * **要连开发库**（共享资源）。夹具带固定前缀，跑前跑后都清。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它钉的是哪几件
 * ══════════════════════════════════════════════════════════════════════════
 *
 * 这一块此前**从来没人写过**（表建好了、控制台在读它，但没有任何写入路径），
 * 所以这里的第一组断言其实是「它到底写没写」。
 *
 * 后面几组钉的是会**悄悄错**的地方：
 *
 *   1. **覆盖，不是相等。** 已授 `read` 又来要 `read write` → 必须重新征询。
 *      写成相等的话，方向相反的那一半会错：已授 `read write` 而这次只要 `read`
 *      会被判成「没同意过」，于是每次都要再问一遍 —— 而重复确认会训练人闭着眼点同意。
 *   2. **并集，不是覆盖写。** 第二次只请求 `read` 时，记录不该从 `read write`
 *      退回 `read` —— 用户并没有撤销过什么。
 *   3. **撤销之后重新授权是新插一行**，不是把旧行改活。把旧行改活会擦掉
 *      「什么时候撤的」，而那是那一页存在的意义。
 */

import "dotenv/config";

import { and, eq, isNull } from "drizzle-orm";

import { db } from "../src/lib/db";
import { identityClients, identityConsents, identityProducts, users } from "../src/lib/db/schema";
import { coveringConsentExists, recordConsent } from "../src/lib/identity/oauth/consent";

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

/* -------------------------------------------------------------------------- */
/* 夹具                                                                        */
/* -------------------------------------------------------------------------- */

const SUFFIX = `probe-consent-${Date.now().toString(36)}`;

async function cleanup(): Promise<void> {
  // 先删客户端与用户 —— 同意记录挂在它们下面，外键会级联。
  await db.delete(identityClients).where(eq(identityClients.clientId, SUFFIX));
  await db.delete(identityProducts).where(eq(identityProducts.slug, SUFFIX));
  await db.delete(users).where(eq(users.username, SUFFIX));
}

/** 库里那条**有效**记录的范围。断言的是库里写了什么，不是函数返回了什么。 */
async function activeScopes(userId: string): Promise<string[]> {
  const rows = await db
    .select({ scopes: identityConsents.scopes })
    .from(identityConsents)
    .where(
      and(
        eq(identityConsents.userId, userId),
        eq(identityConsents.clientId, SUFFIX),
        isNull(identityConsents.revokedAt),
      ),
    )
    .limit(1);

  return rows.length === 0 ? [] : rows[0].scopes;
}

/** 全部记录（含已撤销的）—— 用来验证「撤销后重新授权是新插一行」。 */
async function allRows(userId: string) {
  return db
    .select({ scopes: identityConsents.scopes, revokedAt: identityConsents.revokedAt })
    .from(identityConsents)
    .where(
      and(eq(identityConsents.userId, userId), eq(identityConsents.clientId, SUFFIX)),
    );
}

async function revokeAll(userId: string): Promise<void> {
  await db
    .update(identityConsents)
    .set({ revokedAt: new Date() })
    .where(
      and(eq(identityConsents.userId, userId), eq(identityConsents.clientId, SUFFIX)),
    );
}

/* -------------------------------------------------------------------------- */
/* 跑                                                                          */
/* -------------------------------------------------------------------------- */

async function main() {
  await cleanup();

  const [product] = await db
    .insert(identityProducts)
    .values({ slug: SUFFIX, name: "同意探针产品" })
    .returning({ id: identityProducts.id });

  await db.insert(identityClients).values({
    productId: product.id,
    clientId: SUFFIX,
    clientSecretHash: "probe-hash",
    name: "同意探针应用",
    clientType: "confidential",
    redirectUris: [`https://${SUFFIX}.example/cb`],
    allowedOrigins: [`https://${SUFFIX}.example`],
    allowedScopes: ["openid", "profile"],
  });

  const [user] = await db
    .insert(users)
    .values({
      username: SUFFIX,
      email: `${SUFFIX}@probe.invalid`,
      nickname: SUFFIX,
      passwordHash: null,
    })
    .returning({ id: users.id });

  const userId = user.id;
  const clientId = SUFFIX;

  /* ---- 一、没有记录时 ---------------------------------------------------- */

  section("一、没有记录时");

  check(
    "没同意过 -> 要求 read 时要征询",
    (await coveringConsentExists({ userId, clientId, scopes: ["read"] })) === false,
  );

  check(
    "没同意过 -> 一个权限都不要时不征询",
    (await coveringConsentExists({ userId, clientId, scopes: [] })) === true,
  );

  /* ---- 二、记下 read 之后 ------------------------------------------------ */

  section("二、同意 read 之后");

  await recordConsent({ userId, clientId, scopes: ["read"] });

  check("库里真的写了", (await activeScopes(userId)).includes("read"));
  check(
    "要 read -> 不征询",
    (await coveringConsentExists({ userId, clientId, scopes: ["read"] })) === true,
  );
  check(
    "要 read 与 read（重复项）-> 不征询",
    (await coveringConsentExists({ userId, clientId, scopes: ["read", "read"] })) === true,
  );

  /*
    ⚠️ 这一条是整块最要紧的：**覆盖，不是相等**。

    已授 read 而这次要 read+write，必须重新征询 —— 多出来的那一项用户没同意过。
    判成「已授权」的话，一个应用只要先骗一个窄权限，之后就能悄悄扩权。
  */
  check(
    "要 read 与 write -> 要征询（覆盖判据）",
    (await coveringConsentExists({ userId, clientId, scopes: ["read", "write"] })) === false,
  );

  /* ---- 三、再同意 write 之后 --------------------------------------------- */

  section("三、再同意 read + write 之后");

  await recordConsent({ userId, clientId, scopes: ["read", "write"] });

  check(
    "要 read 与 write -> 不征询",
    (await coveringConsentExists({ userId, clientId, scopes: ["read", "write"] })) === true,
  );

  /*
    ⚠️ 并集，不是覆盖写。再同意一次更窄的 `read` 之后，`write` 不该消失 ——
    用户没有撤销过任何东西，记录缩水等于替他撤销。
  */
  await recordConsent({ userId, clientId, scopes: ["read"] });

  const merged = await activeScopes(userId);

  check("并集：窄的一次同意不让范围缩水", merged.includes("write") && merged.includes("read"));
  check(
    "并集之后要 write 仍然不征询",
    (await coveringConsentExists({ userId, clientId, scopes: ["write"] })) === true,
  );
  check("有效记录仍然只有一行", (await allRows(userId)).length === 1);

  /* ---- 四、撤销之后 ------------------------------------------------------ */

  section("四、撤销之后");

  await revokeAll(userId);

  check(
    "撤销过 -> 要 read 时重新征询",
    (await coveringConsentExists({ userId, clientId, scopes: ["read"] })) === false,
  );

  await recordConsent({ userId, clientId, scopes: ["profile"] });

  const rows = await allRows(userId);

  /*
    ⚠️ 重新授权是**新插一行**，不是把旧的改活。

    「什么时候授权的、什么时候撤的」是那一页存在的意义；把旧行改活会擦掉那段历史，
    事后就没法回答「他上次是什么时候撤的」。
  */
  check("撤销后重新授权 -> 库里两行（一活一撤）", rows.length === 2, `实际 ${rows.length} 行`);
  check("其中恰好一行是有效的", rows.filter((r) => r.revokedAt === null).length === 1);

  const fresh = await activeScopes(userId);

  check("新的那条是这次的范围，没并上旧的", fresh.join(",") === "profile", fresh.join(","));

  await cleanup();
  await cleanup(); // 幂等，跑两次不该报错

  console.log(`\n通过 ${passed} · 失败 ${failures.length}`);

  if (failures.length > 0) {
    console.log("\n失败的断言：");
    for (const f of failures) console.log(`  - ${f}`);
    process.exit(1);
  }
}

main().catch(async (error) => {
  console.error(error);
  await cleanup().catch(() => {});
  process.exit(1);
});
