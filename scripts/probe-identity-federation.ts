/**
 * 统一身份中心 · 从站（联邦）的探针：自托管配置、轮换、JIT 建号。
 *
 *   NODE_OPTIONS=--conditions=react-server npx tsx scripts/probe-identity-federation.ts
 *
 * ⚠️ **它会写库，而且会动「本站自身」那一套。** 所以它的规矩是：
 *
 *   - **跑之前先看**：如果站长的站已经配过自托管（`is_system` 那条在），
 *     这一节**整个跳过**，只做只读检查 —— 探针不该动真实配置。
 *   - 没配过才建、建完**删掉**，并把库还原成「没配过」的样子。
 *   - JIT 那一节建的账号带 `probe-` 前缀，跑完按前缀精确删除。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  两条最要紧的断言
 * ══════════════════════════════════════════════════════════════════════════
 *
 * 1. **轮换之后，那两半仍然指向同一个 secret**（`secretsMatch === true`）。
 *    轮换要改两处（clients 的哈希 + interkeys 的密文），而两处不一致时
 *    **本站自己的登录会彻底坏掉**，症状是「登录一直失败」——看不出是密钥问题。
 *    这一条是那个事务的全部理由。
 *
 * 2. **同一个 `sub` 第二次来，不能建出第二个账号**。JIT 靠 `(issuer, subject)`
 *    认人；那条唯一索引写错或者查询写漏一个条件，表现是「同一个人每登录一次
 *    就多一个账号」—— 而那是几天后才会被发现的。
 */

import "dotenv/config";

import { and, eq, like, or } from "drizzle-orm";

import { db } from "@/lib/db";
import {
  identityClients,
  identityInterkeys,
  identityLinks,
  identityProducts,
  users,
} from "@/lib/db/schema";
import { hashSecret } from "@/lib/identity/crypto";
import { findOrCreateLocalUser } from "@/lib/identity/jit";
import {
  describeSelfHosting,
  provisionSelfHosting,
  rotateSelfSecret,
} from "@/lib/identity/self-hosting";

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

let reported = false;
process.on("exit", () => {
  if (reported) return;
  console.error("⚠️ 探针在打印结果之前就退出了 —— 那是失败，不是通过。");
  process.exitCode = 1;
});

/* -------------------------------------------------------------------------- */

const SUFFIX = `probe-${Date.now().toString(36)}`;
const FAKE_ISSUER = "https://hub.probe.invalid";

/** 把探针建的自托管三件套删干净。**只删我们建的** —— 见文件头的规矩。 */
async function teardownSelfHosting() {
  await db
    .delete(identityInterkeys)
    .where(eq(identityInterkeys.isSelf, true));
  await db.delete(identityClients).where(eq(identityClients.isSystem, true));
  await db.delete(identityProducts).where(eq(identityProducts.isSystem, true));
}

async function cleanupJit() {
  // 先删链接（外键是 cascade，但显式删更清楚），再删用户。
  const probes = await db
    .select({ id: users.id })
    .from(users)
    .where(like(users.username, `${SUFFIX}%`));

  for (const row of probes) {
    await db.delete(identityLinks).where(eq(identityLinks.userId, row.id));
    await db.delete(users).where(eq(users.id, row.id));
  }
}

async function main() {
  console.log(`--- 夹具后缀 ${SUFFIX} ---`);

  /* ====================================================================== */
  /* A. 自托管                                                              */
  /* ====================================================================== */

  section("A. 本站自身的自动配置");

  const before = await describeSelfHosting();
  const weOwnIt = !before.provisioned;

  if (!weOwnIt) {
    /*
      ⚠️ 站长已经配过了 —— **一个字都不动**。

      探针删掉它 = 把站长的站弄坏（从站登录会立刻失败）。所以这里只做只读检查。
    */
    console.log("  ℹ️  检测到站长的站点已经配过自托管 —— 本节只做只读检查，不建不删。");
    check("已配过时 describe 说 provisioned", before.provisioned);
    check("clientId 非空", before.clientId !== null);
    check(
      "两半 secret 一致",
      before.secretsMatch === true,
      String(before.secretsMatch),
    );
  } else {
    const first = await provisionSelfHosting({
      siteName: "探针站点",
      issuer: FAKE_ISSUER,
    });

    check("第一次建出了东西", first.created);
    check("拿到了 clientId", first.clientId.length > 0);
    check("拿到了明文 secret（只此一次）", (first.clientSecret?.length ?? 0) > 0);

    const state = await describeSelfHosting();
    check("describe 说已配置", state.provisioned);
    check(
      "★ 哈希那半与密文那半是同一个 secret",
      state.secretsMatch === true,
      String(state.secretsMatch),
    );

    /* ---- 幂等 ---------------------------------------------------------- */

    const second = await provisionSelfHosting({
      siteName: "探针站点",
      issuer: FAKE_ISSUER,
    });

    check("第二次什么都没建（幂等）", !second.created);
    check("第二次的 clientId 与第一次相同", second.clientId === first.clientId);
    check(
      "第二次不返回明文（读不回来，那是设计）",
      second.clientSecret === null,
    );
    check(
      "幂等之后两半仍然一致（没有被重建冲掉）",
      (await describeSelfHosting()).secretsMatch === true,
    );

    /* ---- 自回调地址 ---------------------------------------------------- */

    const [client] = await db
      .select({ redirectUris: identityClients.redirectUris })
      .from(identityClients)
      .where(eq(identityClients.isSystem, true))
      .limit(1);

    check(
      "自回调地址指向联邦的回调端点",
      Array.isArray(client?.redirectUris) &&
        client.redirectUris.some((uri) =>
          uri.endsWith("/api/identity/federation/callback"),
        ),
      JSON.stringify(client?.redirectUris),
    );

    /* ---- 轮换 ---------------------------------------------------------- */

    section("A2. 轮换 + 一键注入");

    const rotated = await rotateSelfSecret();
    check("轮换成功", rotated.ok);

    const afterRotate = await describeSelfHosting();
    check("轮换没有换 clientId", afterRotate.clientId === first.clientId);

    /*
      ★ 这一条是整个事务存在的理由：轮换要改两处，而两处不一致时本站自己的
      登录会彻底坏掉，症状是「登录一直失败」——看不出是密钥的问题。
    */
    check(
      "★ 轮换之后那两半仍然指向同一个 secret",
      afterRotate.secretsMatch === true,
      String(afterRotate.secretsMatch),
    );

    if (rotated.ok) {
      check("轮换出的 secret 确实变了", rotated.clientSecret !== first.clientSecret);

      // 直接验证：新明文 → 哈希 → 与库里那一列对上。
      const [row] = await db
        .select({ secretHash: identityClients.clientSecretHash })
        .from(identityClients)
        .where(eq(identityClients.isSystem, true))
        .limit(1);

      check(
        "新 secret 的哈希就是库里那一列",
        row?.secretHash === hashSecret(rotated.clientSecret),
      );
    }

    /* ---- 半成品可修（雪梨报的那个状态）--------------------------------- */

    section("A3. 半成品可修 —— 应用在、互联密钥不在");

    /*
      造出雪梨 2026-09-12 撞到的那个状态：**只删互联密钥那一行**。

      她那边是因为 `encryptString` 在第三段抛了（worktree 的 `.env` 缺
      `SYSTEM_KEY`）才留下前两段。这里直接把它摆出来 —— 探针要测的是
      **它能不能被修回来**，不是当初怎么来的。
    */
    await db
      .delete(identityInterkeys)
      .where(eq(identityInterkeys.isSelf, true));

    const half = await describeSelfHosting();
    check("半成品状态下 describe 说「没配过」", !half.provisioned);
    check("但产品还在", half.productId !== null);
    check("应用也还在", half.clientId !== null);

    /*
      ★ 这一条就是那个 bug 本身。

      修之前：函数按写死的 slug `self` 去插产品，撞
      `identity_products_slug_unique` → 抛。于是它**认为该建、却建不下去**，
      只能手工 SQL 收拾。

      修之后：判据统一成 `is_system`、逐件看缺哪一件，只补缺的那一件。
    */
    const repaired = await provisionSelfHosting({
      siteName: "探针站点",
      issuer: FAKE_ISSUER,
    });

    check("★ 半成品能被补齐，而不是撞唯一约束", repaired.created);
    check("补齐时沿用原来的 clientId", repaired.clientId === first.clientId);

    const afterRepair = await describeSelfHosting();
    check("补齐之后三件套齐了", afterRepair.provisioned);
    check(
      "★ 而且两半指向同一个 secret（补齐不是两边各写各的）",
      afterRepair.secretsMatch === true,
      String(afterRepair.secretsMatch),
    );

    const systemProducts = await db
      .select({ id: identityProducts.id })
      .from(identityProducts)
      .where(eq(identityProducts.isSystem, true));

    check(
      "★ 没有顺手建出第二个产品",
      systemProducts.length === 1,
      `${systemProducts.length} 个`,
    );

    // 补齐之后仍然幂等 —— 别修完就变成「每次都要重建」。
    const afterRepairAgain = await provisionSelfHosting({
      siteName: "探针站点",
      issuer: FAKE_ISSUER,
    });

    check("补齐之后仍然是幂等的", !afterRepairAgain.created);
  }

  /* ====================================================================== */
  /* B. JIT 建号                                                            */
  /* ====================================================================== */

  section("B. JIT 建号");

  const subject = `${SUFFIX}-subject`;

  const created = await findOrCreateLocalUser({
    issuer: FAKE_ISSUER,
    subject,
    email: `${SUFFIX}@probe.invalid`,
    name: `${SUFFIX} 用户`,
  });

  check("第一次来 → 建了账号", created.ok && created.created);

  if (created.ok) {
    const again = await findOrCreateLocalUser({
      issuer: FAKE_ISSUER,
      subject,
      email: `${SUFFIX}@probe.invalid`,
      name: `${SUFFIX} 用户`,
    });

    check("同一个 sub 第二次来 → 复用，不新建", again.ok && !again.created);
    check(
      "★ 两次拿到的是同一个本地账号",
      again.ok && created.userId === again.userId,
    );

    // 换个 issuer、同一个 sub —— 必须是**另一个**人（唯一性是 (issuer, subject)）。
    const otherIssuer = await findOrCreateLocalUser({
      issuer: "https://other.probe.invalid",
      subject,
      email: `${SUFFIX}-other@probe.invalid`,
      name: `${SUFFIX} 用户`,
    });

    check("不同 issuer 下的同名 sub → 是另一个人", otherIssuer.ok && otherIssuer.created);
    check(
      "而且不是同一个本地账号",
      otherIssuer.ok && otherIssuer.userId !== created.userId,
    );
  }

  /* ---- 邮箱冲突（那条安全决定）---------------------------------------- */

  section("B2. 邮箱已被本地账号占用 → 不自动绑定");

  const [existingUser] = await db
    .select({ id: users.id, email: users.email })
    .from(users)
    .where(like(users.username, `${SUFFIX}%`))
    .limit(1);

  if (existingUser) {
    const collided = await findOrCreateLocalUser({
      issuer: FAKE_ISSUER,
      subject: `${SUFFIX}-collide`,
      email: existingUser.email,
      name: "撞邮箱的人",
    });

    check("被拒绝，而不是建出第二个同邮箱账号", !collided.ok);
    check(
      "拒绝的理由是 email_taken（界面据此说人话）",
      !collided.ok && collided.reason === "email_taken",
    );

    /*
      而且**不能**把远端身份挂到那个已有账号上 —— 那正是「自动绑定」，
      也就是这个决定要避免的事。
    */
    const [link] = await db
      .select({ id: identityLinks.id })
      .from(identityLinks)
      .where(
        and(
          eq(identityLinks.remoteIssuer, FAKE_ISSUER),
          eq(identityLinks.remoteSubject, `${SUFFIX}-collide`),
        ),
      )
      .limit(1);

    check("★ 也没有偷偷建立链接（没有自动绑定）", link === undefined);
  }

  /* ====================================================================== */
  /* 清理                                                                    */
  /* ====================================================================== */

  section("清理");

  if (weOwnIt) {
    await teardownSelfHosting();
    const leftover = await describeSelfHosting();
    check("自托管已还原成「没配过」", !leftover.provisioned);
  } else {
    console.log("  ℹ️  自托管不是我们建的，未动。");
  }

  await cleanupJit();

  const leftoverUsers = await db
    .select({ id: users.id })
    .from(users)
    .where(like(users.username, `${SUFFIX}%`));

  const leftoverLinks = await db
    .select({ id: identityLinks.id })
    .from(identityLinks)
    .where(
      or(
        eq(identityLinks.remoteIssuer, FAKE_ISSUER),
        eq(identityLinks.remoteIssuer, "https://other.probe.invalid"),
      ),
    );

  check("探针账号残留为 0", leftoverUsers.length === 0, String(leftoverUsers.length));
  check("探针链接残留为 0", leftoverLinks.length === 0, String(leftoverLinks.length));

  /* ---------------------------------------------------------------------- */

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
