/**
 * 统一身份中心 · 仪表盘探针。
 *
 *   NODE_OPTIONS=--conditions=react-server npx tsx scripts/probe-identity-console-overview.ts
 *
 * ⚠️ **它会写库。** 夹具都带 `probe-` 前缀，跑完按前缀精确自清并打印残留数。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  数字用**增量**断言，不用绝对值
 * ══════════════════════════════════════════════════════════════════════════
 * 这一页数的是全库（几个产品、几个应用、近 7 天几条事件），而库里本来就有站主的
 * 数据。断言「等于 3」会在别人往库里加一条时莫名其妙地红，而那不是回归。
 *
 * 所以每一条都是「跑一次 → 插夹具 → 再跑一次 → 差值对得上」。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  这里测的是「只跑 typecheck 看不出来」的那些东西
 * ══════════════════════════════════════════════════════════════════════════
 *   · `linked` 数的是**人**还是**行**（两条 link 属于同一个人时必须只 +1）
 *   · 近 7 天那个窗口的**边界**（8 天前的不该进来）
 *   · 告警**该响的响、不该响的不响** —— 尤其「已撤销的密钥到期」不是毛病
 *   · `warnings` 是**空**的时候真的返回空数组（而不是塞一条占位）
 */

import "dotenv/config";

import { eq, like, sql } from "drizzle-orm";

import { db } from "@/lib/db";
import {
  identityClients,
  identityInterkeys,
  identityLinks,
  identityProducts,
  securityEvents,
  users,
} from "@/lib/db/schema";
import { getIdentityOverview } from "@/lib/identity/console/overview";
import { isSystemKeyConfigured } from "@/lib/identity/system-key";
import { recordEvent } from "@/lib/services/security-events";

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

/* 退出守卫（坑 20）：挂住的用例会让 Node 提前退出，而那看起来是通过。 */
let reported = false;
process.on("exit", () => {
  if (reported) return;
  console.error("⚠️ 探针在打印结果之前就退出了 —— 那是失败，不是通过。");
  process.exitCode = 1;
});

/* -------------------------------------------------------------------------- */
/* 夹具                                                                        */
/* -------------------------------------------------------------------------- */

/*
  ⚠️ **固定的前缀，后面才叠随机段。**

  第一版只有 `Date.now()` 那一段，于是「上一次跑崩了留下的行」**既清不掉、也数不出来**：
  `cleanup()` 与残留检查都按当次的 SUFFIX 匹配，而崩掉那次的 SUFFIX 早就不同了。
  结果是「残留为 0」这条断言对**跨运行**的泄漏永远为真 —— 它只能看见这一次漏的。

  （雪梨 2026-09-12 在共享开发库里发现了两行这样的残留，正是这个探针前两次崩掉时留下的。）

  固定前缀之后，`main()` **开头先清一次**，把上一次的顺手扫掉；残留数从此是
  「库里到底有几行」，而不是「这一次跑漏了几行」。
*/
const PREFIX = "probe-overview-";
const SUFFIX = `${PREFIX}${Date.now().toString(36)}`;
const MS_PER_DAY = 86_400_000;

const EMPTY_CLIENT_ID = `${SUFFIX}-empty-redirect`;
const FILLED_CLIENT_ID = `${SUFFIX}-filled-redirect`;
const EXPIRING_KEY_ID = `${SUFFIX}-expiring`;
const REVOKED_KEY_ID = `${SUFFIX}-revoked`;

/** 事件靠 metadata 里的这个标记认领，不靠 type —— 按 type 删会误伤站主的真实日志。 */
const EVENT_MARK = { probe: SUFFIX };

/**
 * 库里有没有这一列。
 *
 * 夹具要适配**库里实际的样子**，而不是仓库里的 `schema.ts` —— 因为这两者今天不一致：
 * `identity_interkeys.secret_encrypted` 是迁移 `0026` / `0027` 加的，而那两个迁移
 * **还没合进 `main`**（冰糖正在做「从站走标准 OIDC」，已应用到共享开发库）。
 *
 * 写死一种插法的话，这个探针会因为一个**与它无关的、正在飞的上游改动**而红 ——
 * 而那种红最消耗人对测试的信任。
 */
async function hasColumn(table: string, column: string): Promise<boolean> {
  const rows = await db.execute(
    sql`select 1 from information_schema.columns
        where table_name = ${table} and column_name = ${column}`,
  );

  return rows.length > 0;
}

/**
 * 插一把 outbound 的互联密钥。
 *
 * 走裸 SQL 而不是 `db.insert(identityInterkeys)`：库上那条
 * `identity_interkeys_secret_matches_direction` 要求 outbound **必须有
 * `secret_encrypted` 且 `secret_hash` 为空**，而那一列还没进仓库的 schema。
 */
async function insertOutboundInterkey(input: {
  label: string;
  keyId: string;
  /** 两把夹具挂不同的远端 —— `remote_issuer` 上可能有一条唯一约束。 */
  remoteIssuer: string;
  status: "active" | "revoked";
  expiresAt: Date;
  withEncryptedColumn: boolean;
}) {
  const remoteIssuer = input.remoteIssuer;

  if (input.withEncryptedColumn) {
    await db.execute(sql`
      insert into identity_interkeys
        (label, key_id, secret_hash, secret_encrypted, direction, remote_issuer, status, expires_at)
      values
        (${input.label}, ${input.keyId}, ${null}, ${"enc:v2:probe-fixture:AAAA"},
         'outbound', ${remoteIssuer}, ${input.status}, ${input.expiresAt.toISOString()})
    `);
    return;
  }

  await db.execute(sql`
    insert into identity_interkeys
      (label, key_id, secret_hash, direction, remote_issuer, status, expires_at)
    values
      (${input.label}, ${input.keyId}, ${"probe-hash"},
       'outbound', ${remoteIssuer}, ${input.status}, ${input.expiresAt.toISOString()})
  `);
}

async function cleanup() {
  await db
    .delete(securityEvents)
    .where(sql`${securityEvents.metadata}->>'probe' LIKE ${`${PREFIX}%`}`);
  await db
    .delete(identityLinks)
    .where(like(identityLinks.remoteIssuer, `%${PREFIX}%`));
  await db
    .delete(identityInterkeys)
    .where(like(identityInterkeys.keyId, `%${PREFIX}%`));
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
    跑之前先清一次：把**上一次崩掉时留下的**夹具扫掉。
    没有这一下的话，那些行会被这一次的「残留为 0」判成不存在（它们的 SUFFIX 不同），
    然后在库里一直待着 —— 直到有人像雪梨那样恰好去看了一眼。
  */
  await cleanup();

  const before = await getIdentityOverview();

  /* ---- A. 形状与模式 -------------------------------------------------- */

  section("A. 形状与模式");

  check(
    "mode 是一个二选一的封闭集合",
    before.mode.role === "hub" || before.mode.role === "spoke",
  );
  check("mode.enabled 是布尔", typeof before.mode.enabled === "boolean");
  check(
    "所有数字都是非负整数",
    [
      before.users.total,
      before.users.linked,
      before.counts.products,
      before.counts.clients,
      before.counts.interkeys,
      before.recent.logins,
      before.recent.authorizations,
      before.recent.failures,
    ].every((value) => Number.isInteger(value) && value >= 0),
  );
  check(
    "`linked` 不可能多于 `total`（它是 total 的子集）",
    before.users.linked <= before.users.total,
    `linked=${before.users.linked} total=${before.users.total}`,
  );
  check(
    "warnings 是数组（空数组 = 一切正常，不许塞占位）",
    Array.isArray(before.warnings),
  );
  check(
    "每条告警都带 code 与 message",
    before.warnings.every(
      (warning) => warning.code.length > 0 && warning.message.length > 0,
    ),
  );
  check(
    "告警的 code 不重复（同一件事说两遍会让人以为有两个问题）",
    new Set(before.warnings.map((warning) => warning.code)).size ===
      before.warnings.length,
  );

  /*
    SYSTEM_KEY 那条告警**不假设环境**：开发机上它配了、CI 上可能没配。
    断言的是「它与那个判定函数一致」，而不是「它一定在 / 一定不在」。
  */
  check(
    "system_key_missing 与 isSystemKeyConfigured() 一致",
    before.warnings.some((warning) => warning.code === "system_key_missing") ===
      !isSystemKeyConfigured(),
  );

  /* ---- B. 数字是增量 -------------------------------------------------- */

  section("B. 数字");

  const [probeProduct] = await db
    .insert(identityProducts)
    .values({ slug: `${SUFFIX}-p`, name: "探针产品·仪表盘" })
    .returning({ id: identityProducts.id });

  await db.insert(identityClients).values([
    {
      productId: probeProduct.id,
      clientId: EMPTY_CLIENT_ID,
      clientSecretHash: "probe-hash",
      name: "探针应用·没有回调地址",
      clientType: "confidential",
      redirectUris: [],
      allowedOrigins: [],
      allowedScopes: ["openid"],
    },
    {
      productId: probeProduct.id,
      clientId: FILLED_CLIENT_ID,
      clientSecretHash: "probe-hash",
      name: "探针应用·回调地址齐全",
      clientType: "confidential",
      redirectUris: [`https://${SUFFIX}.example/cb`],
      allowedOrigins: [`https://${SUFFIX}.example`],
      allowedScopes: ["openid"],
    },
  ]);

  const withEncryptedColumn = await hasColumn(
    "identity_interkeys",
    "secret_encrypted",
  );

  await insertOutboundInterkey({
    label: "探针密钥",
    keyId: EXPIRING_KEY_ID,
    remoteIssuer: `https://${SUFFIX}.example`,
    status: "active",
    expiresAt: new Date(Date.now() + 10 * MS_PER_DAY),
    withEncryptedColumn,
  });

  const afterFixtures = await getIdentityOverview();

  check(
    "产品数 +1",
    afterFixtures.counts.products === before.counts.products + 1,
    `${before.counts.products} → ${afterFixtures.counts.products}`,
  );
  check(
    "应用数 +2",
    afterFixtures.counts.clients === before.counts.clients + 2,
    `${before.counts.clients} → ${afterFixtures.counts.clients}`,
  );
  check(
    "互联密钥数 +1（数的是全部，不只 active）",
    afterFixtures.counts.interkeys === before.counts.interkeys + 1,
    `${before.counts.interkeys} → ${afterFixtures.counts.interkeys}`,
  );

  /* ---- C. linked 数的是人，不是行 -------------------------------------- */

  section("C. linked：人还是行");

  /*
    ⚠️ **先看这个人此前绑定过没有** —— 下面那条断言的期望值由它决定。

    这不是多余的准备动作：`linked` 是**全库去重之后的人数**（见 `overview.ts` 的
    `countDistinct(identityLinks.userId)`），所以「两条新绑定让他 +1 还是 +0」
    完全取决于他此前在不在那个集合里。判据只能从这里来。
  */
  const [priorLink] = await db
    .select({ id: identityLinks.id })
    .from(identityLinks)
    .where(eq(identityLinks.userId, userId))
    .limit(1);
  const userWasAlreadyLinked = priorLink !== undefined;

  await db.insert(identityLinks).values([
    {
      userId,
      remoteIssuer: `https://${SUFFIX}-a.example`,
      remoteSubject: `${SUFFIX}-subject-a`,
    },
    {
      userId,
      remoteIssuer: `https://${SUFFIX}-b.example`,
      remoteSubject: `${SUFFIX}-subject-b`,
    },
  ]);

  const afterLinks = await getIdentityOverview();

  /*
    ⚠️ 这一条是这一节存在的理由：`linked` 数的是**人**，不是 `identity_links` 的行数。
    两条 link 属于同一个人，所以只要他此前不在那个集合里，就只该 +1；写成数行数的话
    这里会 +2，而症状是「绑定人数比用户数还多」—— 一眼看不出，直到有人认真比了那两个数。

    ══════════════════════════════════════════════════════════════════════════
    ⚠️ 2026-09-15：把期望值改成跟着**开跑前的状态**走
    ══════════════════════════════════════════════════════════════════════════
    它此前写死 `=== before.users.linked + 1`，那是一个**此刻为真、不恒为真**的命题：
    它假定夹具用的这个人**还没有任何绑定**。开发库刚建出来时确实如此 —— 而现在不是了
    （这个库里只有一个人，而他已经绑过一个远端），于是两条新绑定属于一个**已经被数进去**
    的人，`linked` 正确地停在原地（1 → 1），断言却报红。

    期望值由此分成两种，各自都对：
      · 他此前没绑定 → 他第一次被数进去 → **+1**（原断言那句）
      · 他此前已绑定 → 再加两条也还是同一个人 → **+0**

    ⚠️ **判别力一点没少。** 两种状态下，「数行数」的实现都会得到 +2，都会红。

    ⚠️ **这一条也不接受「跳过」。** 前提确实是「这个人此前没绑定」，但这里**不能用
    「前提不成立就跳过」**那一招 —— 跳过的代价是这一页最核心的那个判据（人 vs 行）
    在真实库里**永远不跑**，而那和一条悄悄通过的红灯一样坏。也造不出前提：让开跑前
    没有绑定，就得删掉站主真实的那条 link 或者新建一个用户，两者都是拿真实数据当夹具
    （本文件头那段纪律说的就是不要这么做）。
  */
  const expectedLinkedDelta = userWasAlreadyLinked ? 0 : 1;
  check(
    userWasAlreadyLinked
      ? "同一个人再加两条绑定不让 linked 变多（他此前已绑定，linked 早就把他数进去了）"
      : "同一个人的两条绑定只让 linked +1",
    afterLinks.users.linked === before.users.linked + expectedLinkedDelta,
    `${before.users.linked} → ${afterLinks.users.linked}`,
  );

  /* ---- D. 近 7 天 ----------------------------------------------------- */

  section("D. 近 7 天");

  const within = new Date(Date.now() - 2 * MS_PER_DAY);
  const outside = new Date(Date.now() - 8 * MS_PER_DAY);

  for (const type of ["identity.tokenIssued", "identity.authorizeGranted"]) {
    await recordEvent({ type, at: within, metadata: EVENT_MARK });
  }
  await recordEvent({
    type: "identity.handshakeFailed",
    at: within,
    metadata: EVENT_MARK,
  });
  await recordEvent({
    type: "identity.redirectMismatch",
    at: within,
    metadata: EVENT_MARK,
  });
  // 窗口**外面**的那一条：它不该被数进去。
  await recordEvent({
    type: "identity.tokenIssued",
    at: outside,
    metadata: EVENT_MARK,
  });

  const afterEvents = await getIdentityOverview();

  check(
    "登录 +1（窗口外那条没算）",
    afterEvents.recent.logins === afterFixtures.recent.logins + 1,
    `${afterFixtures.recent.logins} → ${afterEvents.recent.logins}`,
  );
  check(
    "授权 +1",
    afterEvents.recent.authorizations === afterFixtures.recent.authorizations + 1,
    `${afterFixtures.recent.authorizations} → ${afterEvents.recent.authorizations}`,
  );
  check(
    "失败 +2（两个不同的失败类型加在一起）",
    afterEvents.recent.failures === afterFixtures.recent.failures + 2,
    `${afterFixtures.recent.failures} → ${afterEvents.recent.failures}`,
  );

  /* ---- E. 告警 -------------------------------------------------------- */

  section("E. 告警");

  const redirectWarning = afterEvents.warnings.find(
    (warning) => warning.code === "client_without_redirect",
  );
  check("没有回调地址的应用触发了 client_without_redirect", Boolean(redirectWarning));
  check(
    "那条告警点名了是哪一个应用",
    Boolean(redirectWarning?.message.includes("探针应用·没有回调地址")),
    redirectWarning?.message,
  );
  check(
    "回调地址齐全的那个不在告警里",
    Boolean(
      redirectWarning && !redirectWarning.message.includes("探针应用·回调地址齐全"),
    ),
  );

  const keyWarning = afterEvents.warnings.find(
    (warning) => warning.code === "interkey_expiring",
  );
  check("30 天内到期的 active 密钥触发了 interkey_expiring", Boolean(keyWarning));
  check(
    "那条告警点名了是哪一把",
    Boolean(keyWarning?.message.includes("探针密钥")),
    keyWarning?.message,
  );

  /*
    ⚠️ 下面两条是同一个判据的两面，也是这一节最值得钉的地方：
    **「到期」本身不是问题，一把已经撤销的密钥到期是正常的。**
    不这么分的话，站主撤掉一把不再用的密钥之后会看到一条永远消不掉的告警，
    然后他就学会忽略这一栏了 —— 而这一栏是全页最值钱的东西。
  */
  await insertOutboundInterkey({
    label: "探针密钥·已撤销",
    keyId: REVOKED_KEY_ID,
    remoteIssuer: `https://${SUFFIX}-revoked.example`,
    status: "revoked",
    expiresAt: new Date(Date.now() + 5 * MS_PER_DAY),
    withEncryptedColumn,
  });

  const afterRevoked = await getIdentityOverview();
  const keyWarningAfter = afterRevoked.warnings.find(
    (warning) => warning.code === "interkey_expiring",
  );
  check(
    "已撤销的密钥再到期也不报警",
    Boolean(
      keyWarningAfter && !keyWarningAfter.message.includes("探针密钥·已撤销"),
    ),
    keyWarningAfter?.message,
  );

  /* ---- F. 自清 -------------------------------------------------------- */

  section("F. 自清");

  await cleanup();

  const leftovers = await Promise.all([
    db
      .select({ id: securityEvents.id })
      .from(securityEvents)
      .where(sql`${securityEvents.metadata}->>'probe' LIKE ${`${PREFIX}%`}`),
    db
      .select({ id: identityLinks.id })
      .from(identityLinks)
      .where(like(identityLinks.remoteIssuer, `%${PREFIX}%`)),
    db
      .select({ id: identityInterkeys.id })
      .from(identityInterkeys)
      .where(like(identityInterkeys.keyId, `%${PREFIX}%`)),
    db
      .select({ id: identityClients.id })
      .from(identityClients)
      .where(like(identityClients.clientId, `%${PREFIX}%`)),
    db
      .select({ id: identityProducts.id })
      .from(identityProducts)
      .where(like(identityProducts.slug, `%${PREFIX}%`)),
  ]);

  const names = ["事件", "绑定", "互联密钥", "应用", "产品"];
  leftovers.forEach((rows, index) => {
    check(`${names[index]}残留为 0`, rows.length === 0, String(rows.length));
  });

  /* 清完之后数字该回到起点 —— 这一条同时验证了「自清」与「增量断言」两件事。 */
  const after = await getIdentityOverview();
  check(
    "清完之后所有数字回到跑之前",
    after.users.linked === before.users.linked &&
      after.counts.products === before.counts.products &&
      after.counts.clients === before.counts.clients &&
      after.counts.interkeys === before.counts.interkeys,
    JSON.stringify({ before: before.counts, after: after.counts }),
  );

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
