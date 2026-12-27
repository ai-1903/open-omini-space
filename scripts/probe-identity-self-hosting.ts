/**
 * 本站自调用（A 模型）的探针。
 *
 *   NODE_OPTIONS=--conditions=react-server npx tsx scripts/probe-identity-self-hosting.ts
 *
 * ⚠️ **会写库**，而且写的是 `is_system` 那三行（产品 / 应用 / 互联密钥）——
 * 也就是**站点真实的自身配置**。所以：
 *
 * 1. **开跑前先看有没有**。已经有的话**跳过会改动它的那些用例**，
 *    只做只读断言 —— 不能拿站点的真实配置当夹具。
 * 2. 造出来的夹具用 `try/finally` 保证删干净，残留数打进摘要。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么这一条必须验：**两半不一致是这一整套设计里唯一真正会出事的状态**
 * ══════════════════════════════════════════════════════════════════════════
 * 站主选了 A（自调用走 OIDC），于是同一条 secret 存两份：
 *
 *   `identity_clients` 的 `is_system` 行 → **哈希**（作为 IdP 时验证）
 *   `identity_interkeys` 的 `outbound` 行 → **密文**（作为客户端时出示）
 *
 * 两者不一致时，本站自己的**登录一直失败**，而症状看不出是密钥的问题。
 * `describeSelfHosting().secretsMatch` 就是为发现它而存在的 ——
 * 而**它自己坏掉的方式恰好也是「悄悄返回 true」**，所以只能靠探针钉住。
 */

import "dotenv/config";

import { eq } from "drizzle-orm";

import { db } from "@/lib/db";
import {
  identityClients,
  identityInterkeys,
  identityProducts,
} from "@/lib/db/schema";
import { hashSecret, randomToken } from "@/lib/identity/crypto";
import {
  describeSelfHosting,
  provisionSelfHosting,
  rotateSelfSecret,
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

/**
 * 探针建的那套东西的名字。**用它来认，不是用 slug。**
 *
 * ⚠️ `provisionSelfHosting()` 用的 slug 是**写死的 `self`**，不是探针前缀 ——
 * 所以按前缀删根本删不到它。第一版探针就栽在这里：跑崩了一次之后，库里留下一条
 * slug=`self`、`is_system=true` 的产品，于是**下一次跑直接撞唯一约束崩掉**
 * （`describeSelfHosting()` 说「没配过」，而 `provisionSelfHosting()` 按固定 slug
 * 去插 —— 两者对「配过没有」的判据不是同一个）。
 *
 * 按 `name` 认，是因为它由探针自己传进去，而且站主真实的那个不会叫这个名字。
 */
const PROBE_SITE_NAME = "探针站点";

/**
 * 探针建立时用的 issuer。**它是认出「哪条互联密钥是探针造的」的唯一判据。**
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么不能用 label
 * ══════════════════════════════════════════════════════════════════════════
 * `identity_interkeys` 那一行**没有外键**指回产品（见下面的清理），label 又是
 * `provisionSelfHosting()` 里写死的常量 —— 探针造的那条与站点真实的那条
 * **一模一样**。按 label 数「残留」，就等于把站点真实配置算成探针留下的垃圾：
 * 开发库配好自调用之后，这一节会永远报「残留 1 条」。
 *
 * `remote_issuer` 是唯一分得开的一列：探针写的是这个假地址，而站点自调用那条
 * 指向**它自己**（`http://localhost:5500` 之类）。
 *
 * ⚠️ **这一段是 2026-09-15 那次失败换来的。** 当时的断言假设开发库是一张白纸，
 * 而它现在不是了 —— 断言写的是「此刻为真」，而不是「恒为真」。
 */
const PROBE_ISSUER = "https://probe.example.com";

/**
 * 清掉探针造的那套。**只认探针自己传进去的那个名字**，站主的真实配置一律不碰。
 *
 * 删产品会 cascade 带走 `is_system` 的应用；互联密钥那三列**没有**外键
 * （`client_id` 不是主键），所以要单独删。第一版探针漏了后半句 ——
 * 那正是坑 18：「清理要与写入一一对应」。
 */
async function cleanup(): Promise<void> {
  /*
    ⚠️ **先确认探针的痕迹在，才动互联密钥。**

    那条密钥的 label 与站主真实的那条**一模一样**（`provisionSelfHosting()` 里写死的
    常量），所以按 label 删是不安全的 —— 站点真配过的话，这一步会把它删掉，
    而症状是「本站自己的登录突然不工作了」。

    判据用**产品名**：那是探针唯一能自己传进去的字段（`siteName`），
    站主真实那个产品用的是站点标题。名字对不上就说明这套不是探针建的，直接不动。
  */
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
    ⚠️ **再按 `remote_issuer` 收一道，而不是按 label。**

    按 label 删是不安全的：那条密钥的 label 与站主真实的那条**一模一样**
    （`provisionSelfHosting()` 里写死的常量）。上面那道「探针产品在不在」的闸
    能挡住绝大多数情况，但它挡的是「产品」不是「密钥」—— 两者之间没有外键，
    站点真有一条自调用密钥而探针产品恰好也在（比如上一次探针崩在这一步之前）时，
    这一步会把站主那条删掉，症状是「本站自己的登录突然不工作了」。
  */
  await db
    .delete(identityInterkeys)
    .where(eq(identityInterkeys.remoteIssuer, PROBE_ISSUER));
}

/**
 * 残留计数。**三项都应为 0** —— 产品、应用、互联密钥各数一次。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 三项都必须只数**探针自己造的那一套**
 * ══════════════════════════════════════════════════════════════════════════
 * 第一版里「应用」数的是 `is_system = true` 的全部、「互联密钥」数的是自带 label
 * 的全部 —— 两者都会把**站点真实的自身配置**算进来。开发库配好自调用之后
 * （本站作为自己的 OIDC 客户端），这一节就永远报「残留」，而探针自己其实什么都没留。
 *
 * 这是「断言写的是此刻为真、而不是恒为真」那一类里最典型的一条：它假定开发库是
 * 一张白纸。现在不是了。
 *
 * 判据各自取探针**唯一能自己决定**的那一列：
 *   · 产品 —— `name`（`provisionSelfHosting({ siteName })` 是探针传进去的）
 *   · 应用 —— 它挂在哪个产品下（外键连到上面那个产品）
 *   · 密钥 —— `remote_issuer`（探针填的假地址，站点那条指向它自己）
 */
async function residual(): Promise<{
  products: number;
  clients: number;
  interkeys: number;
}> {
  const products = await db
    .select({ id: identityProducts.id })
    .from(identityProducts)
    .where(eq(identityProducts.name, PROBE_SITE_NAME));

  const clients = await db
    .select({ id: identityClients.id })
    .from(identityClients)
    .innerJoin(identityProducts, eq(identityClients.productId, identityProducts.id))
    .where(eq(identityProducts.name, PROBE_SITE_NAME));

  const interkeys = await db
    .select({ id: identityInterkeys.id })
    .from(identityInterkeys)
    .where(eq(identityInterkeys.remoteIssuer, PROBE_ISSUER));

  return {
    products: products.length,
    clients: clients.length,
    interkeys: interkeys.length,
  };
}

/* -------------------------------------------------------------------------- */
/* 跑                                                                          */
/* -------------------------------------------------------------------------- */

async function main(): Promise<void> {
  await cleanup();

  const before = await residual();
  const initial = await describeSelfHosting();

  console.log(`开跑前：已配置=${initial.provisioned}`);

  /* ---------------------------------------------------------------- */
  section("① 读出来的形状总是自洽的（只读，不改任何东西）");

  if (initial.provisioned) {
    ok("配好了的话 secretsMatch 不是 null", initial.secretsMatch !== null);
    ok("配好了的话三样 id 都在", Boolean(
      initial.productId && initial.clientId && initial.interkeyId,
    ));
  } else {
    ok("没配过的话 secretsMatch 是 null（而不是 false）", initial.secretsMatch === null);
    ok("没配过的话三个 id 都是 null", (
      initial.productId === null &&
      initial.clientId === null &&
      initial.interkeyId === null
    ));
  }

  if (initial.provisioned) {
    /*
      ⚠️ **站点已经有真实配置 —— 到此为止。**

      下面的用例要造夹具、并且会**故意把两处改得不一致**。那在这个状态下等于
      拿站点真实的自身配置当试验品：万一中途崩了，本站的登录会一直失败，
      而症状看不出是密钥的问题。

      所以这里**主动跳过**，并把这个决定打出来 —— 一个悄悄少跑一半断言的探针，
      和一条悄悄通过的红灯一样坏。
    */
    console.log("  · 站点已有真实的自身配置，跳过会改动它的用例（不拿真配置当夹具）");
  } else {
    /* -------------------------------------------------------------- */
    section("② 建立：幂等，且立刻就是「一致」的");

    const created = await provisionSelfHosting({
      siteName: PROBE_SITE_NAME,
      issuer: PROBE_ISSUER,
    });
    ok("第一次建立返回 created: true", created.created === true);
    ok("返回了明文 secret（只此一次）", typeof created.clientSecret === "string");

    const afterProvision = await describeSelfHosting();
    ok("建完之后 provisioned", afterProvision.provisioned === true);
    ok(
      "**刚建好时两半就是一致的**（哈希与密文出自同一个明文）",
      afterProvision.secretsMatch === true,
    );

    const again = await provisionSelfHosting({
      siteName: PROBE_SITE_NAME,
      issuer: PROBE_ISSUER,
    });
    ok("第二次调用 created: false（幂等）", again.created === false);
    ok("第二次**不返回** secret（读不回来，也不该装作能）", again.clientSecret === null);

    const afterSecond = await describeSelfHosting();
    ok("幂等调用之后两半仍然一致", afterSecond.secretsMatch === true);

    /* -------------------------------------------------------------- */
    section("③ 轮换：两半一起换，换完仍然一致");

    const rotated = await rotateSelfSecret();
    ok("轮换成功", rotated.ok === true);

    const afterRotate = await describeSelfHosting();
    ok(
      "**轮换之后两半仍然一致**（这是它必须在一个事务里的理由）",
      afterRotate.secretsMatch === true,
    );
    if (rotated.ok) {
      ok(
        "新 secret 与建立时那个不同",
        rotated.clientSecret !== created.clientSecret,
      );
    }

    /* -------------------------------------------------------------- */
    section("④ ⚠️ 故意只改一半 —— 这正是这一页要发现的状态");

    /*
      直接把哈希那一半换成另一个 secret 的哈希，密文那半不动。
      这模拟的是「轮换做到一半失败」或「有人手工动过一边」。

      要验的是 `describeSelfHosting()` **必须报 false** —— 它自己坏掉的方式
      恰好也是悄悄返回 true，所以只有这一条断言能钉住它。
    */
    const [selfClient] = await db
      .select({ id: identityClients.id })
      .from(identityClients)
      .where(eq(identityClients.isSystem, true))
      .limit(1);

    await db
      .update(identityClients)
      .set({ clientSecretHash: hashSecret(randomToken(32)) })
      .where(eq(identityClients.id, selfClient!.id));

    const broken = await describeSelfHosting();
    ok(
      "**只有一半被换掉时 secretsMatch 报 false**（发现不了它就是这一页白做）",
      broken.secretsMatch === false,
    );

    /* -------------------------------------------------------------- */
    section("⑤ 再轮换一次就修好了 —— 界面上那句「可以一次修好」得是真的");

    const fixed = await rotateSelfSecret();
    ok("在损坏状态下轮换仍然成功", fixed.ok === true);
    ok(
      "**轮换把两处一起写，所以一次就修好**",
      (await describeSelfHosting()).secretsMatch === true,
    );
  }

  /* ---------------------------------------------------------------- */
  section("⑥ 自清与残留");

  await cleanup();
  const after = await residual();

  ok("残留的产品为 0", after.products === 0, `还有 ${after.products} 个`);
  ok("残留的自身应用为 0", after.clients === 0, `还有 ${after.clients} 个`);
  ok("残留的互联密钥为 0", after.interkeys === 0, `还有 ${after.interkeys} 条`);
  ok(
    "开跑前的残留也是 0（说明上一次清干净了）",
    before.products === 0 && before.clients === 0 && before.interkeys === 0,
    `开跑前 产品${before.products} 应用${before.clients} 密钥${before.interkeys}`,
  );

  /* ---------------------------------------------------------------- */

  const total = pass + fail;
  console.log(`\n结果：${total} 条断言 —— ${pass} 通过，${fail} 失败`);
  console.log(
    `残留：产品 ${after.products} · 自身应用 ${after.clients} · 互联密钥 ${after.interkeys}（都应为 0）`,
  );

  reported = true;
  process.exit(fail === 0 ? 0 : 1);
}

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
    console.error("⚠️ 清理也失败了，请手动检查 probe-self- 前缀的残留。");
  }
  process.exitCode = 1;
});
