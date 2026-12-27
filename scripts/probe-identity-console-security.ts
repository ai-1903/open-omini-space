/**
 * 统一身份中心 · 控制台「安全 + 授权」三页的服务层探针。
 *
 *   NODE_OPTIONS=--conditions=react-server npx tsx scripts/probe-identity-console-security.ts
 *
 * ⚠️ **它会写库。** 夹具都带 `probe-` 前缀，跑完按前缀（令牌/应用/产品/事件）精确
 * 自清并打印残留数。用的那个用户是**只读引用**的（外键需要），不修改它。
 *
 * ⚠️ **一处副作用要知情**：`recordEvent` 会顺带 upsert 那个用户的
 * `security_subjects` 行（`lastSeenAt` 推到当下）。那是它的定义行为，不是探针多做的
 * —— 而它只动 `lastSeenAt`，**不动 `firstSeenAt`**（正向加分的锚点，见该文件注释）。
 * 所以它不改任何人的分数锚点，这里也就不去删那一行（它可能是站主的真实主体行）。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  这里测的是「只跑 typecheck 看不出来」的那些东西
 * ══════════════════════════════════════════════════════════════════════════
 *   · 撤销之后那个令牌是不是**真的**不能用了（而不是只写了个时间戳）
 *   · 撤销授权有没有**连带**把令牌撤掉 —— 这一页唯一会真出事的地方
 *   · 它有没有**撤过头**：另一个应用的令牌必须原封不动
 *   · 第二次撤销会不会覆盖第一次的理由
 *   · 列表翻页的顺序是不是确定的（同毫秒建的两条，两次查询顺序必须一致）
 */

import "dotenv/config";

import { and, eq, like, sql } from "drizzle-orm";

import { db } from "@/lib/db";
import {
  identityClients,
  identityConsents,
  identityProducts,
  identityTokens,
  securityEvents,
  users,
} from "@/lib/db/schema";
import {
  isIdentityEventType,
  listIdentityEvents,
  listIdentityEventsForExport,
} from "@/lib/identity/console/audit";
import { listConsents, revokeConsent } from "@/lib/identity/console/consents";
import {
  listIdentitySessions,
  revokeSession,
} from "@/lib/identity/console/sessions";
import { isTokenUsable } from "@/lib/identity/tokens";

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

/** 等一个必定抛的异步调用，把「抛的什么」拿回来。 */
async function caught(run: () => Promise<unknown>): Promise<unknown> {
  try {
    await run();
    return null;
  } catch (error) {
    return error;
  }
}

/*
  退出守卫（坑清单第 20 条）：异步探针如果有个用例挂住了，Node 可能在它之前就退出
  —— 退出码 0、摘要不打印、后面一条断言都没跑，而**看起来是通过**。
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

/*
  ⚠️ **固定的前缀，后面才叠随机段。**

  第一版只有 `Date.now()` 那一段，于是「上一次跑崩了留下的行」**既清不掉、也数不出来**
  —— 清理与残留检查都按当次的 SUFFIX 匹配，而崩掉那次的 SUFFIX 早就不同了，
  「残留为 0」对**跨运行**的泄漏因此永远为真。（雪梨 2026-09-12 指出了这个形状，
  另一个探针上确实留下了两行。）

  固定前缀之后，`main()` **开头先清一次**，把上一次的顺手扫掉。

  ⚠️ 前缀的**形状**也是挑过的：雪梨的 `probe-identity-console.ts` 清理时用的是
  **起始匹配** `probe-console-%`，所以我的前缀**不能以 `probe-console-` 开头** ——
  否则她那一条跑起来会顺手删掉我的夹具，而她的探针看起来完全正常。
  我这边用的是包含匹配，两个字面串互不包含，两个方向都安全。
*/
const PREFIX = "probe-sec-console-";
const SUFFIX = `${PREFIX}${Date.now().toString(36)}`;
const PRODUCT_SLUG = `${SUFFIX}-product`;
const CLIENT_ID = `${SUFFIX}-client`;
/** 第二个应用：用来验证撤销**没有撤过头**。 */
const OTHER_CLIENT_ID = `${SUFFIX}-client-other`;

const HOUR = 3_600_000;

async function cleanup() {
  /*
    事件的清理靠 `metadata->>'clientId'` —— 那两处 recordEvent 都带上了它。
    不能按 `type` 删：那会把站主真实的 identity 事件一起删掉（这个库里可能已经有）。
  */
  await db
    .delete(securityEvents)
    .where(sql`${securityEvents.metadata}->>'clientId' LIKE ${`${PREFIX}%`}`);

  await db
    .delete(identityConsents)
    .where(like(identityConsents.clientId, `%${PREFIX}%`));
  await db
    .delete(identityTokens)
    .where(like(identityTokens.clientId, `%${PREFIX}%`));
  await db
    .delete(identityClients)
    .where(like(identityClients.clientId, `%${PREFIX}%`));
  await db
    .delete(identityProducts)
    .where(like(identityProducts.slug, `%${PREFIX}%`));
}

/* -------------------------------------------------------------------------- */
/* 主流程                                                                      */
/* -------------------------------------------------------------------------- */

async function main() {
  const [existingUser] = await db.select({ id: users.id }).from(users).limit(1);

  if (!existingUser) {
    console.error("✗ 库里一个用户都没有 —— 先走一遍 OOBE 或跑 pnpm db:seed。");
    process.exit(1);
  }

  const userId = existingUser.id;
  console.log(`--- 夹具后缀 ${SUFFIX} · 用户 ${userId.slice(0, 8)}… ---`);

  /*
    跑之前先清一次：把**上一次崩掉时留下的**夹具扫掉（它们的 SUFFIX 与这一次不同，
    只靠收尾那次清理是看不见的）。
  */
  await cleanup();

  const [product] = await db
    .insert(identityProducts)
    .values({ slug: PRODUCT_SLUG, name: "探针产品" })
    .returning({ id: identityProducts.id });

  await db.insert(identityClients).values([
    {
      productId: product.id,
      clientId: CLIENT_ID,
      clientSecretHash: "probe-hash",
      name: "探针应用",
      clientType: "confidential",
      redirectUris: [`https://${SUFFIX}.example/cb`],
      allowedOrigins: [`https://${SUFFIX}.example`],
      allowedScopes: ["openid", "profile"],
    },
    {
      productId: product.id,
      clientId: OTHER_CLIENT_ID,
      clientSecretHash: "probe-hash",
      name: "探针应用·另一支",
      clientType: "confidential",
      redirectUris: [`https://${SUFFIX}-other.example/cb`],
      allowedOrigins: [`https://${SUFFIX}-other.example`],
      allowedScopes: ["openid"],
    },
  ]);

  const now = Date.now();

  const inserted = await db
    .insert(identityTokens)
    .values([
      {
        tokenHash: `${SUFFIX}-refresh`,
        kind: "refresh",
        clientId: CLIENT_ID,
        userId,
        scopes: ["openid", "profile"],
        expiresAt: new Date(now + 30 * 24 * HOUR),
      },
      {
        tokenHash: `${SUFFIX}-access`,
        kind: "access",
        clientId: CLIENT_ID,
        userId,
        scopes: ["openid"],
        expiresAt: new Date(now + HOUR),
        // 混进一个令牌字段，验证 `safeMetadata` 会把它摘掉。
        metadata: { tokenKind: "access", token: "不该出现在界面上" },
      },
      {
        tokenHash: `${SUFFIX}-expired`,
        kind: "access",
        clientId: CLIENT_ID,
        userId,
        scopes: ["openid"],
        expiresAt: new Date(now - HOUR),
      },
      {
        tokenHash: `${SUFFIX}-other-client`,
        kind: "refresh",
        clientId: OTHER_CLIENT_ID,
        userId,
        scopes: ["openid"],
        expiresAt: new Date(now + 30 * 24 * HOUR),
      },
    ])
    .returning({ id: identityTokens.id, tokenHash: identityTokens.tokenHash });

  const tokenId = new Map(inserted.map((row) => [row.tokenHash, row.id]));
  const refreshId = tokenId.get(`${SUFFIX}-refresh`)!;
  const accessId = tokenId.get(`${SUFFIX}-access`)!;
  const expiredId = tokenId.get(`${SUFFIX}-expired`)!;
  const otherClientTokenId = tokenId.get(`${SUFFIX}-other-client`)!;

  /* ---- A. 会话列表 ---------------------------------------------------- */

  section("A. 会话列表");

  const listed = await listIdentitySessions({ clientId: CLIENT_ID });
  check("只列出这个应用的令牌（4 条里的 3 条）", listed.total === 3, `得到 ${listed.total}`);

  const accessRow = listed.items.find((item) => item.id === accessId)!;
  check("应用名从 identity_clients join 回来了", accessRow.clientName === "探针应用");
  check("用户称呼非空", accessRow.userLabel.length > 0, accessRow.userLabel);
  check(
    "metadata 里的令牌字段被摘掉了",
    accessRow.metadata !== null && !("token" in accessRow.metadata),
    JSON.stringify(accessRow.metadata),
  );
  check(
    "但正当字段留着（不是「含 token 就删」）",
    accessRow.metadata !== null && accessRow.metadata.tokenKind === "access",
    JSON.stringify(accessRow.metadata),
  );

  check("没过期的标成可用", accessRow.active);
  check(
    "过期的那条标成不可用",
    listed.items.find((item) => item.id === expiredId)?.active === false,
  );

  /*
    确定性排序：同毫秒建的四条，两次查询必须给出同一个顺序。
    这条断言的意义在**翻页**：顺序不稳时，第 1 页的末尾与第 2 页的开头会重复或漏项，
    而单看一次查询完全正常。
  */
  const firstPass = await listIdentitySessions({ clientId: CLIENT_ID });
  const secondPass = await listIdentitySessions({ clientId: CLIENT_ID });
  check(
    "两次查询顺序一致（翻页不会重复或漏项）",
    firstPass.items.map((item) => item.id).join() ===
      secondPass.items.map((item) => item.id).join(),
  );

  const onlyActive = await listIdentitySessions({
    clientId: CLIENT_ID,
    onlyActive: true,
  });
  check("onlyActive 排掉了过期那条", onlyActive.total === 2, `得到 ${onlyActive.total}`);

  /* ---- B. 撤销会话 ---------------------------------------------------- */

  section("B. 撤销会话");

  const emptyReason = await caught(() => revokeSession(accessId, "   "));
  check(
    "空理由被拒（库里那条「时间与理由必须同时写」的约束）",
    emptyReason !== null && (emptyReason as { code?: string }).code === "invalid_input",
    String(emptyReason),
  );

  await revokeSession(accessId, "探针：设备丢了");

  const [revokedRow] = await db
    .select({
      revokedAt: identityTokens.revokedAt,
      revokedReason: identityTokens.revokedReason,
    })
    .from(identityTokens)
    .where(eq(identityTokens.id, accessId));

  check("撤销时间写了", revokedRow.revokedAt !== null);
  check("撤销理由写了", revokedRow.revokedReason === "探针：设备丢了");
  check(
    "撤销之后它真的不可用了",
    isTokenUsable({
      kind: "access",
      revokedAt: revokedRow.revokedAt,
      expiresAt: new Date(now + HOUR),
    }) === false,
  );

  const afterRevoke = await listIdentitySessions({ clientId: CLIENT_ID });
  check(
    "列表里那条 active 变成 false",
    afterRevoke.items.find((item) => item.id === accessId)?.active === false,
  );

  await revokeSession(accessId, "探针：第二次，理由不该覆盖");
  const [twice] = await db
    .select({ revokedReason: identityTokens.revokedReason })
    .from(identityTokens)
    .where(eq(identityTokens.id, accessId));
  check(
    "第二次撤销不覆盖最初的理由",
    twice.revokedReason === "探针：设备丢了",
    String(twice.revokedReason),
  );

  const revokeEvents = await db
    .select({ id: securityEvents.id })
    .from(securityEvents)
    .where(
      and(
        eq(securityEvents.type, "identity.tokenRevoked"),
        sql`${securityEvents.metadata}->>'clientId' = ${CLIENT_ID}`,
      ),
    );
  check(
    "撤销记了一条 identity.tokenRevoked（第二次没重复记）",
    revokeEvents.length === 1,
    `得到 ${revokeEvents.length} 条`,
  );

  /* ---- C. 授权记录与撤销 ---------------------------------------------- */

  section("C. 授权记录");

  const [consent] = await db
    .insert(identityConsents)
    .values({
      userId,
      clientId: CLIENT_ID,
      scopes: ["openid", "profile"],
    })
    .returning({ id: identityConsents.id });

  const consents = await listConsents({ clientId: CLIENT_ID });
  const consentRow = consents.items.find((item) => item.id === consent.id)!;
  check("授权记录查到了", consents.total === 1, `得到 ${consents.total}`);
  check("应用名 join 到了", consentRow.clientName === "探针应用");
  check("产品名跨两层 join 到了", consentRow.productName === "探针产品", String(consentRow.productName));
  check("用户称呼非空", consentRow.userLabel.length > 0);

  await revokeConsent(consent.id);

  const [consentAfter] = await db
    .select({ revokedAt: identityConsents.revokedAt })
    .from(identityConsents)
    .where(eq(identityConsents.id, consent.id));
  check("授权自己被标了撤销", consentAfter.revokedAt !== null);

  const tokenRows = await db
    .select({
      id: identityTokens.id,
      revokedAt: identityTokens.revokedAt,
      revokedReason: identityTokens.revokedReason,
    })
    .from(identityTokens)
    .where(like(identityTokens.clientId, `%${PREFIX}%`));
  const byId = new Map(tokenRows.map((row) => [row.id, row]));
  /*
    ⚠️ 写成 `Boolean(row && row.revokedAt !== null)` 而不是 `row?.revokedAt !== null`。
    后者在**行没查到**时会得到 `undefined !== null` → `true` —— 一条查不到数据的
    断言报「通过」，正是这份探针最该避免的假绿。
  */
  const refreshRow = byId.get(refreshId);
  const expiredRow = byId.get(expiredId);
  const otherRow = byId.get(otherClientTokenId);

  check(
    "🔒 该用户在这个应用下的令牌被连带撤销（refresh 那条）",
    Boolean(refreshRow && refreshRow.revokedAt !== null),
    refreshRow ? "revokedAt 为空" : "那一行没查到",
  );
  check(
    "🔒 过期那条也一并标了（撤销不看它有没有过期）",
    Boolean(expiredRow && expiredRow.revokedAt !== null),
    expiredRow ? "revokedAt 为空" : "那一行没查到",
  );
  check(
    "🔒 撤销理由写的是这一页固定的那句",
    refreshRow?.revokedReason === "管理员撤销授权",
    String(refreshRow?.revokedReason),
  );
  /*
    这一条是「按 (user, client) 收窄」的判据。写宽了（只按 client，或按整个用户），
    另一个应用的令牌会被误撤 —— 而那在界面上看起来完全正常，用户只是「莫名其妙
    又被要求重新授权一次」。
  */
  check(
    "🔒 没有撤过头：另一个应用的令牌原封不动",
    Boolean(otherRow && otherRow.revokedAt === null),
    otherRow ? "它被误撤了" : "那一行没查到",
  );

  const consentEvents = await db
    .select({ id: securityEvents.id })
    .from(securityEvents)
    .where(
      and(
        eq(securityEvents.type, "identity.consentRevoked"),
        sql`${securityEvents.metadata}->>'clientId' = ${CLIENT_ID}`,
      ),
    );
  check("记了一条 identity.consentRevoked", consentEvents.length === 1);

  await revokeConsent(consent.id);
  const consentEventsAgain = await db
    .select({ id: securityEvents.id })
    .from(securityEvents)
    .where(
      and(
        eq(securityEvents.type, "identity.consentRevoked"),
        sql`${securityEvents.metadata}->>'clientId' = ${CLIENT_ID}`,
      ),
    );
  check(
    "重复撤销不重复记事件",
    consentEventsAgain.length === 1,
    `得到 ${consentEventsAgain.length} 条`,
  );

  /* ---- D. 审计日志 ---------------------------------------------------- */

  section("D. 审计日志");

  check("identity.tokenRevoked 是登记过的身份类型", isIdentityEventType("identity.tokenRevoked"));
  check("不带前缀的字符串不是", isIdentityEventType("tokenRevoked") === false);
  check(
    "identity. 后面接没登记的名字也不算（否则会得到一个永远空的筛选）",
    isIdentityEventType("identity.notARealEvent") === false,
  );

  const all = await listIdentityEvents();
  check(
    "默认只返回 identity.* —— 不传 type 不等于返回全表",
    all.items.every((item) => item.type.startsWith("identity.")),
  );
  check("每条都带上了注册表里的可读名", all.items.every((item) => item.label.length > 0));
  check("总数与条数自洽", all.total >= all.items.length);

  const narrowed = await listIdentityEvents({ type: "identity.consentRevoked" });
  check(
    "按类型筛到了刚才那条",
    narrowed.items.some((item) => item.id === consentEvents[0]?.id),
  );

  const future = await listIdentityEvents({ since: new Date(Date.now() + HOUR) });
  check("since 在将来时一条都没有", future.total === 0, `得到 ${future.total}`);

  /*
    ══════════════════════════════════════════════════════════════════════════
    ⚠️ 下面这一组是 2026-09-15 重写的 —— 变的是**前提**，不是行为
    ══════════════════════════════════════════════════════════════════════════
    原来这里是：

        const past = await listIdentityEvents({ until: new Date(Date.now() - 24 * HOUR) });
        check("until 在过去时一条都没有", past.total === 0, `得到 ${past.total}`);

    它要验的是「`until` 这个筛选真的生效」，而写出来的却是一个**此刻为真、不恒为真**
    的命题：它假定这张表里没有 24 小时以前的行 —— 也就是假定开发库是一张白纸。
    行为日志积了两个月之后（2026-09 的真实状态：283 条 identity 事件，其中 265 条早于
    24 小时），它成了一条永远红的断言，而 `until` 一直都是好的。

    ⚠️ **换掉它不是放宽。**「这张表里没有 24 小时以前的行」从来不是产品契约 ——
    identity 事件的保留期是 `eventTtlDays(type)`（几十天量级，见 `audit.ts` 里
    `expiresAt` 那段注释），没有任何东西保证过这个命题。它只是「筛选生效」在**空库上**
    恰好等价的一个代理，而这里现在不是空库了。所以改成直接验那件事，三面一起：

      ① 返回的每一条都不晚于 `until` —— 上界真的被应用了（`lte` 的正向语义）
      ② **正对照**：探针刚写下的那两条事件确实落在「最近一小时」这个窗口里。
         没有它的话，③ 有可能因为「事件压根没写进去」而白白为真 —— 那正是这条探针
         最该避免的假绿（本节 C 里那句 `Boolean(row && row.revokedAt !== null)`
         的注释说的是同一件事：查不到数据的断言不该报「通过」）。
      ③ 它们**不在** `until = 24 小时前` 的结果里，而且总数比不传 `until` 时严格小

    ③ 的判别力不低于原断言：`until` 一旦被忽略，排序是 `occurredAt desc`（见
    `services/security-events.ts` 的 `listRecentEvents`），探针刚写下的两条是全表最新
    的，必然落在第一页里。也就是说**在真实数据存在时它照样会红** —— 这才是「恒为真」
    的写法：无论库里有没有旧数据，它验的都是同一件事。
  */
  const isProbeEvent = (metadata: Record<string, unknown> | null): boolean =>
    typeof metadata?.clientId === "string" && metadata.clientId === CLIENT_ID;

  const recentWindow = await listIdentityEvents({
    since: new Date(Date.now() - HOUR),
  });
  check(
    "正对照：探针刚写下的事件在最近一小时的窗口里（下面那几条不靠空数据为真）",
    recentWindow.items.some((item) => isProbeEvent(item.metadata)),
    `窗口里 ${recentWindow.total} 条，探针那两条的 clientId 是 ${CLIENT_ID}`,
  );

  const untilPoint = new Date(Date.now() - 24 * HOUR);
  const past = await listIdentityEvents({ until: untilPoint });
  check(
    "until 落在过去时，返回的每一条都不晚于它",
    past.items.every((item) => item.occurredAt.getTime() <= untilPoint.getTime()),
  );
  check(
    "until 确实收窄了结果 —— 探针刚写下的那两条不在里面，且总数严格变小",
    !past.items.some((item) => isProbeEvent(item.metadata)) &&
      past.total < all.total,
    `过去窗口 ${past.total} 条，不传 until 时 ${all.total} 条`,
  );

  const exported = await listIdentityEventsForExport({ type: "identity.tokenRevoked" });
  check(
    "导出返回全部匹配行（不是一页）",
    exported.length >= 1 && exported.every((item) => item.type === "identity.tokenRevoked"),
  );
  check(
    "导出的第一条与分页的第一条是同一条",
    exported[0]?.id === (await listIdentityEvents({ type: "identity.tokenRevoked" })).items[0]?.id,
  );

  const exportOrder = await listIdentityEventsForExport({ type: "identity.tokenRevoked" });
  const pagedOrder = await listIdentityEvents({ type: "identity.tokenRevoked" });
  check(
    "导出与分页的顺序一致",
    exportOrder.map((item) => item.id).join() ===
      pagedOrder.items.map((item) => item.id).join(),
  );

  check(
    "事件带上了保留期限（日志会自己消失，不是 bug）",
    all.items.every((item) => item.expiresAt instanceof Date),
  );

  /* ---- E. 自清 -------------------------------------------------------- */

  section("E. 自清");

  await cleanup();

  const leftovers = await Promise.all([
    db
      .select({ id: securityEvents.id })
      .from(securityEvents)
      .where(sql`${securityEvents.metadata}->>'clientId' LIKE ${`${PREFIX}%`}`),
    db
      .select({ id: identityConsents.id })
      .from(identityConsents)
      .where(like(identityConsents.clientId, `%${PREFIX}%`)),
    db
      .select({ id: identityTokens.id })
      .from(identityTokens)
      .where(like(identityTokens.clientId, `%${PREFIX}%`)),
    db
      .select({ id: identityClients.clientId })
      .from(identityClients)
      .where(like(identityClients.clientId, `%${PREFIX}%`)),
    db
      .select({ id: identityProducts.id })
      .from(identityProducts)
      .where(like(identityProducts.slug, `%${PREFIX}%`)),
  ]);

  const names = ["事件", "授权", "令牌", "应用", "产品"];
  leftovers.forEach((rows, index) => {
    check(`${names[index]}残留为 0`, rows.length === 0, String(rows.length));
  });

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
