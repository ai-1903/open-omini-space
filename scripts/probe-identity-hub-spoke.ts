/**
 * 主站与从站**共存**的探针：连远端时，本站自己那套能不能活下来。
 *
 *   NODE_OPTIONS=--conditions=react-server npx tsx scripts/probe-identity-hub-spoke.ts
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它防的是一个**静默的数据破坏**
 * ══════════════════════════════════════════════════════════════════════════
 * 本站自身那条互联密钥与「从站连主站」那条**存在同一张表、同一个 `direction`**：
 *
 *   | 谁 | direction | 判据 |
 *   |---|---|---|
 *   | 本站自身（自调用） | `outbound` | `is_self = true` |
 *   | 从站连主站 | `outbound` | `is_self = false` |
 *
 * 两者只靠 `is_self` 区分。于是任何「把 active 的 outbound 全作废」的写法，
 * 都会**顺手把本站自己那条也作废掉** —— 而它的后果不是报错，是：
 *
 *   - 密钥管理页显示「本站自调用还没有建立」（它查的是 `is_self = true AND status = active`）；
 *   - **本站自己的登录开始失败**（那份凭据没有了）。
 *
 * 这个探针就是钉住这件事：**provision 之后 connect 一次远端，本站那套必须还在。**
 *
 * ══════════════════════════════════════════════════════════════════════════
 * ⚠️ 它会写站点真实的自身配置（`is_system` 那三行）与一条联邦记录
 * ══════════════════════════════════════════════════════════════════════════
 * 所以有一条硬前置：**站点只要已经有自调用三件套、或已经配过联邦，就只做只读断言。**
 * 不拿站主真实的两套配置当试验品 —— `connectFederation` 会作废 outbound 行，
 * 在真实数据上跑这个等于把他已经配好的东西毁掉一次。
 */

import "dotenv/config";

import { and, eq } from "drizzle-orm";

import { db } from "@/lib/db";
import { identityInterkeys, identityProducts } from "@/lib/db/schema";
import { getIdentityOverview } from "@/lib/identity/console/overview";
import {
  connectFederation,
  getFederation,
  hasFederationRecord,
} from "@/lib/identity/federation";
import {
  describeSelfHosting,
  provisionSelfHosting,
} from "@/lib/identity/self-hosting";

/* -------------------------------------------------------------------------- */
/* 断言                                                                        */
/* -------------------------------------------------------------------------- */

let pass = 0;
let fail = 0;

function ok(label: string, condition: boolean, detail = ""): void {
  if (condition) {
    pass += 1;
    console.log(`  ✓ ${label}`);
  } else {
    fail += 1;
    console.log(`  ✗ ${label}${detail ? `  ← ${detail}` : ""}`);
  }
}

function section(name: string): void {
  console.log(`\n── ${name}`);
}

/** 与另外两个探针同一个站点名 —— 清理靠它认。 */
const PROBE_SITE_NAME = "探针站点";

/** 探针造的联邦记录用它认，站主真实的 label 不会是这个。 */
const PROBE_FEDERATION_LABEL = "探针远端（可删）";

/**
 * 探针建立自调用三件套时用的 issuer。
 *
 * ⚠️ **它是认出「哪条密钥是探针造的」的唯一判据** —— 那条密钥的 label
 * （`本站（个人空间）`）与站点真实那条**一模一样**，是 `provisionSelfHosting()` 里
 * 写死的常量；两者之间也没有外键。`remote_issuer` 是唯一分得开的一列：
 * 探针写的是这个假地址，站点真实那条指向它自己。
 */
const PROBE_ISSUER = "https://probe.example.com";

/* -------------------------------------------------------------------------- */

/** 数一数「本站自身那条互联密钥」现在活着的条数。**它不该被任何别的动作影响。** */
async function activeSelfInterkeys(): Promise<number> {
  const rows = await db
    .select({ id: identityInterkeys.id })
    .from(identityInterkeys)
    .where(
      and(
        eq(identityInterkeys.isSelf, true),
        eq(identityInterkeys.status, "active"),
      ),
    );

  return rows.length;
}

/**
 * 探针自己建的那条「本站自身」密钥，现在还剩几条。
 *
 * ⚠️ **`activeSelfInterkeys()` 数的是全表，不能拿它当「残留」。**
 * 开发库现在真的配着自调用（本站作为自己的 OIDC 客户端），所以那一个恒为 1 ——
 * 「没有留下本站自身的密钥」这条断言在真实配置面前永远为假，而探针其实什么都没留。
 *
 * 判据是 `remote_issuer`：探针建的那条指向 `probe.example.com` 这个假地址，
 * 站点真实那条指向**它自己**。这是两行之间唯一分得开的一列。
 */
async function probeSelfInterkeys(): Promise<number> {
  const rows = await db
    .select({ id: identityInterkeys.id })
    .from(identityInterkeys)
    .where(
      and(
        eq(identityInterkeys.isSelf, true),
        eq(identityInterkeys.remoteIssuer, PROBE_ISSUER),
      ),
    );

  return rows.length;
}

async function cleanup(): Promise<void> {
  // 先删探针造的联邦记录（按 label 认 —— 站主真实那条 label 不是这个）。
  await db
    .delete(identityInterkeys)
    .where(eq(identityInterkeys.label, PROBE_FEDERATION_LABEL));

  const [probeProduct] = await db
    .select({ id: identityProducts.id })
    .from(identityProducts)
    .where(eq(identityProducts.name, PROBE_SITE_NAME))
    .limit(1);

  if (!probeProduct) return;

  await db
    .delete(identityProducts)
    .where(eq(identityProducts.name, PROBE_SITE_NAME));

  /*
    删产品会 cascade 带走 `is_system` 的应用；互联密钥**没有外键**，所以要单独删。

    ⚠️ **按 `remote_issuer` 删，不按 label。** 那条密钥的 label 与站主真实那条
    **逐字相同**（`provisionSelfHosting()` 里写死的常量）—— 按 label 删的后果是
    「站点自己的登录突然不工作了」，而症状看不出是探针干的。
  */
  await db
    .delete(identityInterkeys)
    .where(eq(identityInterkeys.remoteIssuer, PROBE_ISSUER));
}

/* -------------------------------------------------------------------------- */

async function main(): Promise<void> {
  console.log("主站 / 从站共存探针\n");

  const beforeSelf = await describeSelfHosting();
  const beforeFederation = await hasFederationRecord();
  const beforeSelfKeys = await activeSelfInterkeys();
  const beforeProbeKeys = await probeSelfInterkeys();

  /*
    ⚠️ 硬前置。真实数据上跑这个会把站主配好的联邦与自调用毁掉一次，
    所以有任何一个就退到只读。
  */
  if (beforeSelf.provisioned || beforeFederation) {
    section("① 只读断言（站点已有真实配置 —— 不拿它当夹具）");

    ok(
      "本站自身那条 active 的互联密钥至多一条",
      beforeSelfKeys <= 1,
      `数到 ${beforeSelfKeys} 条`,
    );
    ok(
      "`describeSelfHosting()` 的自述与「有活着的 is_self 行」一致",
      beforeSelf.provisioned === (beforeSelfKeys === 1),
      `provisioned=${beforeSelf.provisioned} 行数=${beforeSelfKeys}`,
    );

    /*
      ⚠️ **第 ② 节那三条在这里也要跑一遍。**

      它们本来住在上面的 `coexistenceCase()` 里，只有在「刚建好三件套」之后才被验到。
      而这条探针存在的理由（`.limit(1)` 没有 order by、可能把**本站自己**当成远端）
      与「配置是刚建的还是早就有的」无关 —— 恰恰相反，开发库现在就是一个真实的
      hub+spoke 站点，那三条断言的现场就是这里。

      它们全是**只读**的，不改任何东西，所以放进这一支没有风险。
    */
    ok(
      "**`getFederation()` 为 null**（本站自己那条不是远端）",
      (await getFederation()) === null,
    );
    ok(
      "**`hasFederationRecord()` 为 false**",
      (await hasFederationRecord()) === false,
    );
    ok(
      "**仪表盘的「互联密钥」计数为 0**（它数的是对外连接，不是本站自身那条）",
      (await getIdentityOverview()).counts.interkeys === 0,
      `数到 ${(await getIdentityOverview()).counts.interkeys}`,
    );

    console.log("  · 站点已经有自身配置或配过联邦，跳过会改动它们的用例");
  } else {
    await coexistenceCase();
  }

  /* ---------------------------------------------------------------- */
  section("自清与残留");

  await cleanup();

  const afterProbeKeys = await probeSelfInterkeys();
  const productLeft = await db
    .select({ id: identityProducts.id })
    .from(identityProducts)
    .where(eq(identityProducts.name, PROBE_SITE_NAME));
  const federationLeft = await db
    .select({ id: identityInterkeys.id })
    .from(identityInterkeys)
    .where(eq(identityInterkeys.label, PROBE_FEDERATION_LABEL));

  /*
    ⚠️ 这一条此前数的是 `activeSelfInterkeys()` —— 全表。
    站点真的配着自调用时它恒为 1，于是「没有留下残留」永远是假的，而探针其实什么都没留。
    现在数的是**探针自己建的那条**（按 `remote_issuer` 认）。
  */
  ok("没有留下探针造的「本站自身」密钥", afterProbeKeys === 0, `还有 ${afterProbeKeys} 条`);
  ok("没有留下探针的产品", productLeft.length === 0);
  ok("没有留下探针的联邦记录", federationLeft.length === 0);

  /*
    ⚠️ 这一条此前把**前提**写进了断言里（`!beforeSelf.provisioned`）——
    于是「站点早就配好了」这个与探针无关的事实会让它报红。

    前提归上面那道闸管（它会打印自己跳过了什么），这一条只管**残留**：
    上一次跑有没有在库里留下属于探针的东西。两者分开之后，它在两种状态下都恒为真。
  */
  ok(
    "开跑前的残留也是 0（说明上一次清干净了）",
    beforeProbeKeys === 0,
    `开跑前 探针造的自身密钥${beforeProbeKeys} 条`,
  );

  /* ---------------------------------------------------------------- */

  const total = pass + fail;
  console.log(`\n结果：${total} 条断言 —— ${pass} 通过，${fail} 失败`);

  reported = true;
  process.exit(fail === 0 ? 0 : 1);
}

/* -------------------------------------------------------------------------- */

async function coexistenceCase(): Promise<void> {
  /* ---------------------------------------------------------------- */
  section("① 先当主站：建起自调用三件套");

  await provisionSelfHosting({
    siteName: PROBE_SITE_NAME,
    issuer: PROBE_ISSUER,
  });

  const provisioned = await describeSelfHosting();
  ok("三件套建好了", provisioned.provisioned === true);
  ok("此刻有 1 条 active 的 is_self 互联密钥", (await activeSelfInterkeys()) === 1);

  /* ---------------------------------------------------------------- */
  section("② 主站模式下**没有远端**：那两条「有没有连远端」的读必须都说没有");

  /*
    ⚠️ 这两条钉的不是「少了一条记录」，是**一堆功能会按「本站是从站」行事**。

    本站自身那条与远端那条在同一张表、同一个 `direction`，只靠 `is_self` 区分。
    查询里漏掉那个条件时，`getFederation()` 会把**本站自己**返回出去 ——
    而它的 `remote_issuer` 指向本站自己。于是：

      - `binding.ts` 据此判定「本站是从站」→ 主站模式下对**所有人**弹绑定提示；
      - `federation/login` 跳去「远端」授权 → 跳到本站自己的 authorize；
      - 密钥管理页 / 站点互联页把它显示成「已连接的远端」；
      - 运行模式页的 `spokeIssuer` 明明是「还没连」，却显示成本站自己的地址。

    `.limit(1)` 没有 `order by`，挑中哪一行是任意的 —— 所以这个 bug 属于
    「有时对、有时不对」，最难归因。这一组断言不给它那个机会。
  */
  ok(
    "**`getFederation()` 为 null**（本站自己那条不是远端）",
    (await getFederation()) === null,
  );
  ok(
    "**`hasFederationRecord()` 为 false**",
    (await hasFederationRecord()) === false,
  );

  /*
    仪表盘那一格「互联密钥」也要说 0。

    它数的是**对外的连接**，而这一格与「站点互联」页会并排被读到 ——
    把自身那条算进去的话，主站模式下这一格恒为 1，而那一页是空的，
    两个界面互相打脸。
  */
  ok(
    "**仪表盘的「互联密钥」计数为 0**（它数的是对外连接，不是本站自身那条）",
    (await getIdentityOverview()).counts.interkeys === 0,
    `数到 ${(await getIdentityOverview()).counts.interkeys}`,
  );

  /* ---------------------------------------------------------------- */
  section("③ 再连远端：**本站自己那条必须活下来**");

  await connectFederation({
    label: PROBE_FEDERATION_LABEL,
    issuer: "https://remote.example.com",
    clientId: "probe-remote-client",
    clientSecret: "probe-remote-secret",
  });

  /*
    ⚠️ 这一条是整份探针存在的理由。

    `connectFederation` 会「先把旧的 active outbound 行作废」，而本站自身那条
    **也是** outbound —— 于是它会被一起作废。症状：密钥管理页说「还没有建立」，
    而**本站自己的登录开始失败**（凭据没了），看不出是刚才那次连接干的。
  */
  ok(
    "**连远端没有把本站自身的互联密钥作废**",
    await activeSelfInterkeys() === 1,
    `现在有 ${await activeSelfInterkeys()} 条 active 的 is_self 行`,
  );
  ok(
    "**`describeSelfHosting()` 仍然说「已配好」**（密钥管理页靠它决定显示哪一屏）",
    (await describeSelfHosting()).provisioned === true,
  );

  /* ---------------------------------------------------------------- */
  section("④ 远端那条确实连上了 —— 而且读回来的是**远端**，不是本站自己");

  ok("库里有一条 active 的 outbound 远端记录", (await hasFederationRecord()) === true);

  const federation = await getFederation();
  ok("`getFederation()` 不为 null", federation !== null);
  ok(
    "**它的 issuer 是远端的地址，不是本站自己的**",
    federation?.issuer === "https://remote.example.com",
    `拿到 ${String(federation?.issuer)}`,
  );
  ok(
    "仪表盘的「互联密钥」计数这时变成 1",
    (await getIdentityOverview()).counts.interkeys === 1,
    `数到 ${(await getIdentityOverview()).counts.interkeys}`,
  );

  /* ---------------------------------------------------------------- */
  section("⑤ 补一次 provisioning 不该把远端那条牵连进来");

  await provisionSelfHosting({
    siteName: PROBE_SITE_NAME,
    issuer: PROBE_ISSUER,
  });

  ok("补完之后本站自身那条仍然活着", (await activeSelfInterkeys()) === 1);
  ok("补完之后远端那条也仍然活着", (await hasFederationRecord()) === true);
}

/* -------------------------------------------------------------------------- */

/* -------------------------------------------------------------------------- */
/* 退出守卫（见 co-work.md 坑 20）                                             */
/* -------------------------------------------------------------------------- */

let reported = false;

process.on("exit", () => {
  if (reported) return;
  console.error("⚠️ 探针在打印结果之前就退出了 —— 那是失败，不是通过。");
  process.exitCode = 1;
});

main().catch(async (error) => {
  console.error("探针崩了：", error);
  try {
    await cleanup();
    console.error("已尽力清理。");
  } catch {
    console.error("⚠️ 清理也失败了，请手动检查残留。");
  }
  process.exitCode = 1;
});
