/**
 * 控制台服务层（产品 / 应用）的探针。
 *
 *   NODE_OPTIONS=--conditions=react-server npx tsx scripts/probe-identity-console.ts
 *
 * ⚠️ **会写库**，所以跑完必须自清。用的是 `probe-` 前缀的 slug 与 `ice_probe_`
 * 前缀的 clientId —— 清理只删这两类，不动站主自己造的数据。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  这一层为什么需要探针
 * ══════════════════════════════════════════════════════════════════════════
 * 它是**唯一会改身份中心配置的代码**，而它改错的样子全都是「不报错」：
 *
 *   1. **`is_system` 那条被改掉 / 删掉** —— 症状不是崩溃，是本站用户中心
 *      悄悄从身份中心上摘下来，直到下一次有人登录才发现。所以「拒改拒删」
 *      必须由探针守着，不能只靠界面不渲染按钮。
 *   2. **白名单域存成域名而不是 origin** —— `checkRedirectUri` 比的是
 *      `parsed.origin`，所以 `app.example.com` 这种写法会让那个应用**永远授权不了**，
 *      而配置界面上看不出任何异常。这条最阴，因为它是「存进去了、也没有报错」。
 *   3. **secret 从列表里漏出去** —— 摘要不该离开服务层。这条只能靠断言。
 *   4. **删产品把还挂着的应用一起带走** —— 外键是 cascade，而 `0025` 之后
 *      应用一没，它的授权码 / 令牌 / 授权记录也一起走。
 */

// 会连库的探针都要这一行 —— 它把 `.env` 里的 DATABASE_URL 读进进程。
// 少了它的报错是一句「DATABASE_URL is not set」，看起来像配置缺了，
// 其实是这个文件没加载它。
import "dotenv/config";

import { and, eq, like, or, sql } from "drizzle-orm";

import { db } from "@/lib/db";
import {
  identityClients,
  identityProducts,
  securityEvents,
} from "@/lib/db/schema";
import {
  createClient,
  deleteClient,
  listClients,
  rotateClientSecret,
  updateClient,
} from "@/lib/identity/console/clients";
import {
  createProduct,
  deleteProduct,
  listProducts,
  updateProduct,
} from "@/lib/identity/console/products";
import { orphanedScopes, scopeUsage } from "@/lib/identity/console/scopes";
import {
  IdentityConsoleError,
  type IdentityErrorCode,
} from "@/lib/identity/console/shared";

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
 * 断言这一次调用**抛出指定错误码**。
 *
 * ⚠️ 断言的是**码**而不是消息文本：消息是给站长看的，随时可以改得更清楚；
 * 而码是界面用来分派的，改它是一次真的破坏。
 */
async function rejects(
  label: string,
  code: IdentityErrorCode,
  run: () => Promise<unknown>,
): Promise<void> {
  try {
    await run();
    ok(label, false, `本该抛 ${code}，却成功了`);
  } catch (error) {
    if (error instanceof IdentityConsoleError) {
      ok(
        label,
        error.code === code,
        error.code === code ? "" : `抛的是 ${error.code}，期望 ${code}`,
      );
      return;
    }
    ok(label, false, `抛的不是 IdentityConsoleError：${String(error)}`);
  }
}

/* -------------------------------------------------------------------------- */
/* 夹具前缀                                                                    */
/* -------------------------------------------------------------------------- */

const SLUG_PREFIX = "probe-console-";
const CLIENT_PREFIX = "ice_probe_";

/**
 * 清掉本探针造出来的东西。**只删登记过的前缀**，站主的数据一律不碰。
 *
 * ⚠️ **事件也要清。** 增删改会往 `security_events` 里写行 —— 那是一张**共享表**
 * （安全线在用它、站长也会看它），探针往里灌垃圾而不收，就是坑 18 那个形状：
 * 「清理要与写入一一对应，曾有一条探针只删事件、漏删主体行，每跑一次漏一行」。
 *
 * 认得出是因为每条事件都在 `metadata.clientId` 里带着探针前缀。
 */
async function cleanup(): Promise<void> {
  await db
    .delete(securityEvents)
    .where(probeEventCondition());
  await db.delete(identityClients).where(like(identityClients.clientId, `${CLIENT_PREFIX}%`));
  await db.delete(identityProducts).where(like(identityProducts.slug, `${SLUG_PREFIX}%`));
}

/**
 * 「这条事件是本次探针写的」——类型是身份中心的，且 metadata 里带着探针前缀。
 *
 * ⚠️ **两个键都要认**：应用那几条事件放的是 `clientId`，产品那几条放的是 `slug`
 * （见 `console/products.ts` 的 `recordProductEvent`）。只认 `clientId` 的话，
 * 产品的事件一条都匹配不上，会在共享表里一直攒着 —— 而那正是「清理要与写入
 * 一一对应」要防的事，只是这次漏掉的是事件而不是主体行。
 */
function probeEventCondition() {
  return and(
    like(securityEvents.type, "identity.%"),
    or(
      sql`${securityEvents.metadata}->>'clientId' LIKE ${`${CLIENT_PREFIX}%`}`,
      sql`${securityEvents.metadata}->>'slug' LIKE ${`${SLUG_PREFIX}%`}`,
    ),
  );
}

/** 残留计数。**三项都应为 0**。 */
async function residual(): Promise<{
  products: number;
  clients: number;
  events: number;
}> {
  const products = await db
    .select({ id: identityProducts.id })
    .from(identityProducts)
    .where(like(identityProducts.slug, `${SLUG_PREFIX}%`));
  const clients = await db
    .select({ id: identityClients.id })
    .from(identityClients)
    .where(like(identityClients.clientId, `${CLIENT_PREFIX}%`));
  const events = await db
    .select({ id: securityEvents.id })
    .from(securityEvents)
    .where(probeEventCondition());

  return {
    products: products.length,
    clients: clients.length,
    events: events.length,
  };
}

/* -------------------------------------------------------------------------- */
/* 跑                                                                          */
/* -------------------------------------------------------------------------- */

async function main(): Promise<void> {
  await cleanup();

  const before = await residual();

  /* ---------------------------------------------------------------- */
  section("① 产品：建 / 列 / 改 / 删");

  const created = await createProduct({
    slug: `${SLUG_PREFIX}alpha`,
    name: "探针产品甲",
  });
  ok("建出来的产品带着 0 个应用", created.clientCount === 0);
  ok("新产品的 isSystem 是 false", created.isSystem === false);

  await rejects("slug 带大写或空格时拒绝", "invalid_input", () =>
    createProduct({ slug: `${SLUG_PREFIX}Bad Slug`, name: "x" }),
  );
  await rejects("slug 重复时抛 conflict", "conflict", () =>
    createProduct({ slug: `${SLUG_PREFIX}alpha`, name: "重复" }),
  );
  await rejects("改一个不存在的产品抛 not_found", "not_found", () =>
    updateProduct("00000000-0000-0000-0000-000000000000", { name: "x" }),
  );

  const renamed = await updateProduct(created.id, { name: "探针产品甲改名" });
  ok("改名生效", renamed.name === "探针产品甲改名");

  const all = await listProducts();
  const mine = all.filter((product) => product.slug.startsWith(SLUG_PREFIX));
  ok("列表里能找到刚建的那个", mine.length === 1);

  /*
    ════════════════════════════════════════════════════════════════════════
     `is_system` 的「置顶 + 拒改拒删」—— 这里**造夹具来验**，不跳过
    ════════════════════════════════════════════════════════════════════════
    站主还没开过主站模式，所以真实的那一条不存在。第一版探针在这种情况下**直接跳过**
    了这两条断言 —— 而它们是这一层最要紧的东西（只由界面不渲染按钮实现的话，
    任何绕过界面的调用都能把本站用户中心从身份中心上摘下来）。

    「环境里没有它」不是不验的理由，那只是让探针在真正需要它的那天才发现自己没测过。
    所以这里直接写一行 `is_system = true` 的夹具 —— 只有直接写库才造得出来，
    `createProduct()` 不允许设置这个字段（那是对的），这一层不提供的正是它要防的。

    ⚠️ 用完**立刻删**，而且用 try/finally 保证漏不出去：这是**共用的开发库**，
    留一个假的「本站自身」在那儿，会让别人的列表里多出一条看着像真的的系统项。
  */
  /*
    ⚠️ **2026-09-15 改的是这一节的前提，不是断言。**

    站点现在真的配着自调用（本站作为自己的 OIDC 客户端），而
    `identity_products_system_unique` **全库只许有一条系统行** ——
    于是上面那段「无条件造一个分身」在这里直接撞唯一约束，
    **整个探针崩在打印结果之前**：退出码像失败，理由却与这一层要验的东西无关。

    · 「置顶」那一条是**只读**的 —— 拿站点真实那行验，一样成立，而且比分身更有说服力，
      所以照跑。
    · 「拒改拒删」那两条**必须真的去调** `updateProduct` / `deleteProduct` 才算验过。
      拿真行去调的话，那道闸万一坏了，探针就会**真的把本站自身的产品删掉**；
      造分身又不被唯一约束允许。所以跳过，并把原因打出来 ——
      一个用毁灭来证明「它不会被毁灭」的探针，比没有探针更坏。
  */
  const [realSystemProduct] = await db
    .select({ id: identityProducts.id })
    .from(identityProducts)
    .where(eq(identityProducts.isSystem, true))
    .limit(1);

  if (realSystemProduct) {
    const withSystem = await listProducts();
    ok(
      "`is_system` 那条排在列表第一位（用站点真实那行，只读）",
      withSystem[0]?.isSystem === true,
    );

    console.log(
      "  · 站点已有真实的「本站自身」产品 —— 跳过会改动它的那两条（不拿真配置当夹具）",
    );
  } else {
    const [systemFixture] = await db
      .insert(identityProducts)
      .values({
        slug: `${SLUG_PREFIX}system`,
        name: "探针·本站自身（临时夹具）",
        isSystem: true,
      })
      .returning();

    try {
      const withSystem = await listProducts();
      ok("`is_system` 那条排在列表第一位", withSystem[0]?.isSystem === true);

      await rejects("改本站自身的**产品**被拒", "system_locked", () =>
        updateProduct(systemFixture!.id, { name: "不该成功" }),
      );
      await rejects("删本站自身的**产品**被拒", "system_locked", () =>
        deleteProduct(systemFixture!.id),
      );

      const stillThere = await db
        .select({ id: identityProducts.id })
        .from(identityProducts)
        .where(eq(identityProducts.id, systemFixture!.id));
      ok(
        "两次被拒之后那一行**还在**（拒绝是真的拒绝，不是先删后报错）",
        stillThere.length === 1,
      );
    } finally {
      await db
        .delete(identityProducts)
        .where(eq(identityProducts.id, systemFixture!.id));
    }
  }

  /* ---------------------------------------------------------------- */
  section("①-b 应用那条 `is_system` 同样拒改拒删");

  /*
    与产品那一条同一个理由，但后果更重：本站自身的**应用**一旦被停用或删掉，
    本站用户中心就连不上身份中心 —— 而那是一条**登录**路径，出事的时候
    没有人能登进后台去修它。

    夹具用 `public` 类型：库里有约束 `(client_type='public') = (secret_hash IS NULL)`，
    用 confidential 就得同时编一个假的摘要进去，那是多余的复杂度。
  */
  /*
    ⚠️ 与产品那一节同一条改动：`identity_clients_system_unique` 全库也只许一条系统行。
    站点已有真实自身应用时，造分身会撞约束、拿真行去调又可能真的把本站登不进来
    （那是**登录**路径，出事时没人能进后台修）。所以只读的那条照跑，其余跳过并说明。
  */
  const [realSystemClient] = await db
    .select({ id: identityClients.id })
    .from(identityClients)
    .where(eq(identityClients.isSystem, true))
    .limit(1);

  if (realSystemClient) {
    /*
      「排在列表第一位」这一条要用**它自己所属的那个产品**去列 ——
      真实那条挂的是站点自身的系统产品，不是本探针刚建的这个。
    */
    const [realProductId] = await db
      .select({ productId: identityClients.productId })
      .from(identityClients)
      .where(eq(identityClients.id, realSystemClient.id))
      .limit(1);

    const listWithSystem = realProductId?.productId
      ? await listClients({ productId: realProductId.productId })
      : [];

    ok(
      "`is_system` 那个**应用**排在列表第一位（用站点真实那行，只读）",
      listWithSystem.length > 0 && listWithSystem[0]?.isSystem === true,
    );

    console.log(
      "  · 站点已有真实的「本站自身」应用 —— 跳过会改动它的那三条（不拿真配置当夹具）",
    );
  } else {
    const [systemClientFixture] = await db
      .insert(identityClients)
      .values({
        productId: created.id,
        clientId: `${CLIENT_PREFIX}system`,
        name: "探针·本站自身应用（临时夹具）",
        allowedOrigins: ["https://probe.example.com"],
        redirectUris: ["https://probe.example.com/cb"],
        allowedScopes: [],
        clientType: "public",
        isSystem: true,
      })
      .returning();

    try {
      const listWithSystem = await listClients({ productId: created.id });
      ok(
        "`is_system` 那个**应用**排在列表第一位",
        listWithSystem[0]?.isSystem === true,
      );

      await rejects("改本站自身的**应用**被拒", "system_locked", () =>
        updateClient(systemClientFixture!.id, { name: "不该成功" }),
      );
      await rejects(
        "停用本站自身的**应用**被拒（那会让本站登不进来）",
        "system_locked",
        () => updateClient(systemClientFixture!.id, { status: "disabled" }),
      );
      await rejects("删本站自身的**应用**被拒", "system_locked", () =>
        deleteClient(systemClientFixture!.id),
      );

      const clientStillThere = await db
        .select({ id: identityClients.id })
        .from(identityClients)
        .where(eq(identityClients.id, systemClientFixture!.id));
      ok("三次被拒之后那一行**还在**", clientStillThere.length === 1);
    } finally {
      await db
        .delete(identityClients)
        .where(eq(identityClients.id, systemClientFixture!.id));
    }
  }

  /* ---------------------------------------------------------------- */
  section("② 应用：三样必填 + secret 只出现一次");

  const withSecret = await createClient({
    productId: created.id,
    name: "探针应用甲",
    clientId: `${CLIENT_PREFIX}one`,
    allowedOrigins: ["https://probe.example.com"],
    redirectUris: ["https://probe.example.com/callback"],
    allowedScopes: ["openid", "profile"],
    clientType: "confidential",
  });

  ok("机密应用建出来后返回了 secret", typeof withSecret.clientSecret === "string");
  ok("返回值里 hasSecret 是 true", withSecret.client.hasSecret === true);
  ok("返回值里**没有**摘要字段", !("clientSecretHash" in withSecret.client));

  const listed = await listClients({ productId: created.id });
  const mineClients = listed.filter((client) =>
    client.clientId.startsWith(CLIENT_PREFIX),
  );
  ok("列表里能找到它", mineClients.length === 1);
  ok(
    "**列表不返回摘要**（secret 只该在创建那一刻出现）",
    mineClients.every((client) => !("clientSecretHash" in client)),
  );
  ok(
    "列表只说明「有没有 secret」",
    mineClients[0]?.hasSecret === true,
  );

  await rejects("App ID 重复时抛 conflict", "conflict", () =>
    createClient({
      productId: created.id,
      name: "撞 id",
      clientId: `${CLIENT_PREFIX}one`,
      allowedOrigins: ["https://probe.example.com"],
      redirectUris: ["https://probe.example.com/cb"],
      allowedScopes: [],
      clientType: "confidential",
    }),
  );

  const publicClient = await createClient({
    productId: created.id,
    name: "探针应用乙（公开）",
    clientId: `${CLIENT_PREFIX}pub`,
    allowedOrigins: ["https://probe.example.com"],
    redirectUris: ["https://probe.example.com/cb"],
    allowedScopes: ["openid"],
    clientType: "public",
  });
  ok("公开类型的应用返回的 secret 是 null", publicClient.clientSecret === null);
  ok("公开类型的应用 hasSecret 是 false", publicClient.client.hasSecret === false);

  /* ---------------------------------------------------------------- */
  section("③ 白名单域必须是 origin —— 这条最阴");

  await rejects(
    "白名单域漏掉协议时拒绝（`app.example.com` 永远匹配不上 parsed.origin）",
    "invalid_input",
    () =>
      createClient({
        productId: created.id,
        name: "缺协议",
        clientId: `${CLIENT_PREFIX}bad1`,
        allowedOrigins: ["probe.example.com"],
        redirectUris: ["https://probe.example.com/cb"],
        allowedScopes: [],
        clientType: "confidential",
      }),
  );

  await rejects(
    "白名单域带路径时拒绝",
    "invalid_input",
    () =>
      createClient({
        productId: created.id,
        name: "带路径",
        clientId: `${CLIENT_PREFIX}bad2`,
        allowedOrigins: ["https://probe.example.com/app"],
        redirectUris: ["https://probe.example.com/cb"],
        allowedScopes: [],
        clientType: "confidential",
      }),
  );

  await rejects("白名单域为空时拒绝", "invalid_input", () =>
    createClient({
      productId: created.id,
      name: "空域",
      clientId: `${CLIENT_PREFIX}bad3`,
      allowedOrigins: [],
      redirectUris: ["https://probe.example.com/cb"],
      allowedScopes: [],
      clientType: "confidential",
    }),
  );

  await rejects("回调地址为相对路径时拒绝", "invalid_input", () =>
    createClient({
      productId: created.id,
      name: "相对回调",
      clientId: `${CLIENT_PREFIX}bad4`,
      allowedOrigins: ["https://probe.example.com"],
      redirectUris: ["/callback"],
      allowedScopes: [],
      clientType: "confidential",
    }),
  );

  await rejects("回调地址带 # 片段时拒绝", "invalid_input", () =>
    createClient({
      productId: created.id,
      name: "带片段",
      clientId: `${CLIENT_PREFIX}bad5`,
      allowedOrigins: ["https://probe.example.com"],
      redirectUris: ["https://probe.example.com/cb#frag"],
      allowedScopes: [],
      clientType: "confidential",
    }),
  );

  await rejects("回调地址为空时拒绝", "invalid_input", () =>
    createClient({
      productId: created.id,
      name: "空回调",
      clientId: `${CLIENT_PREFIX}bad6`,
      allowedOrigins: ["https://probe.example.com"],
      redirectUris: [],
      allowedScopes: [],
      clientType: "confidential",
    }),
  );

  await rejects(
    "登记了本站不认识的 scope 时拒绝（不能让它变成同意页上的空承诺）",
    "invalid_input",
    () =>
      createClient({
        productId: created.id,
        name: "野 scope",
        clientId: `${CLIENT_PREFIX}bad7`,
        allowedOrigins: ["https://probe.example.com"],
        redirectUris: ["https://probe.example.com/cb"],
        allowedScopes: ["openid", "admin"],
        clientType: "confidential",
      }),
  );

  const noId = await createClient({
    productId: created.id,
    name: "自动 App ID",
    allowedOrigins: ["https://probe.example.com"],
    redirectUris: ["https://probe.example.com/cb"],
    allowedScopes: [],
    clientType: "confidential",
  });
  ok(
    "不填 App ID 时自动生成 `ice_` 前缀的",
    noId.client.clientId.startsWith("ice_"),
    noId.client.clientId,
  );

  /* ---------------------------------------------------------------- */
  section("④ 轮换 secret");

  const rotated = await rotateClientSecret(withSecret.client.id);
  ok("轮换返回了新的 secret", typeof rotated.clientSecret === "string");
  ok(
    "新 secret 与旧的不同",
    rotated.clientSecret !== withSecret.clientSecret,
  );

  const afterRotate = await listClients({ productId: created.id });
  const rotatedRow = afterRotate.find(
    (client) => client.clientId === `${CLIENT_PREFIX}one`,
  );
  ok("轮换后列表仍只说「有 secret」，不给摘要", rotatedRow?.hasSecret === true);

  await rejects("给公开类型的应用轮换 secret 时拒绝", "invalid_input", () =>
    rotateClientSecret(publicClient.client.id),
  );

  /*
    改一次应用 —— **这一步是为了让 `identity.clientUpdated` 有触发点**。

    那条事件是特意向冰糖要来的（改白名单域或回调地址是**能改坏一个应用**的操作），
    而在此之前它没有任何地方会产生。断言一条不存在的事件等于没断言。
  */
  await updateClient(withSecret.client.id, {
    redirectUris: ["https://probe.example.com/after"],
  });

  /* ---------------------------------------------------------------- */
  section("④-c 作用域的使用情况");

  const usage = await scopeUsage();
  const openidUsage = usage.find((entry) => entry.scopeId === "openid");
  ok(
    "`openid` 下面列出了登记它的应用",
    (openidUsage?.clients.length ?? 0) > 0,
  );
  ok(
    "注册表里每一个 scope 都在结果里（没登记的那个是空数组，不是缺一项）",
    usage.length >= 4,
  );
  /*
    ⚠️ 这里原先断言的是一条**全局基线**：「正常情况下没有孤儿 scope」——
    也就是断言**站点真实数据**里一个孤儿都没有（2026-09-16 改）。

    那不是这一层的契约，而是当下库内容的一个巧合：注册表删过一项、或者有人手工
    改过库，它就红了，而 `orphanedScopes()` 一直是好的 —— 一条写着「正常情况下
    没有」的断言，红起来的时候没人知道该怪谁。

    改成**按增量算**：先记下库里本来有几个，造出夹具之后断言「正好多了一个」。
    这样它在「库是干净的」和「库里本来就有孤儿」两种状态下都成立，
    而判别力一点没少 —— 把已有的顶掉、或者压根没认出来，两种都还是会红。
  */
  const orphansBefore = (await orphanedScopes()).length;

  if (orphansBefore > 0) {
    console.log(
      `  · 库里本来就有 ${orphansBefore} 个孤儿 scope（与本探针无关，下面的断言按增量算）`,
    );
  }

  /*
    ⚠️ 造一个**代码不认识**的 scope 来验「不丢掉」那条。

    `createClient()` 现在会拒掉未知 scope，所以只能**直接写库** —— 而这条路正是
    真实世界里那种情况的来路：注册表删掉了一项、或者有人手工改过库。

    要验的是：它必须**出现在孤儿列表里**，而不是被悄悄滤掉 ——
    症状是「某个应用的授权请求一直失败，而这一页（和所有别的页）都看不出原因」。
  */
  await db
    .update(identityClients)
    .set({ allowedScopes: ["openid", "probe_not_a_real_scope"] })
    .where(eq(identityClients.clientId, `${CLIENT_PREFIX}one`));

  const orphans = await orphanedScopes();
  ok(
    "库里存着代码不认的 scope 时，它出现在孤儿列表里（而不是被丢掉）",
    orphans.some((entry) => entry.scopeId === "probe_not_a_real_scope"),
  );
  ok(
    "孤儿那一项带着登记它的应用（否则站长不知道该去找谁）",
    (orphans.find((entry) => entry.scopeId === "probe_not_a_real_scope")
      ?.clients.length ?? 0) > 0,
  );
  ok(
    "孤儿总数正好多了这一个（不是把已有的顶掉）",
    orphans.length === orphansBefore + 1,
    `跑之前 ${orphansBefore} 个，现在 ${orphans.length} 个`,
  );

  /* ---------------------------------------------------------------- */
  section("⑤ 删：还挂着应用的产品删不掉");

  await rejects(
    "产品下面还有应用时拒绝删除",
    "invalid_input",
    () => deleteProduct(created.id),
  );

  await deleteClient(noId.client.id);
  await deleteClient(publicClient.client.id);
  await deleteClient(withSecret.client.id);

  const afterDelete = await listClients({ productId: created.id });
  ok(
    "删掉三个应用后该产品下没有应用了",
    afterDelete.filter((client) => client.clientId.startsWith(CLIENT_PREFIX))
      .length === 0,
  );

  await deleteProduct(created.id);
  ok("空了之后产品删得掉", true);

  await rejects("再删一次抛 not_found", "not_found", () => deleteProduct(created.id));

  /* ---------------------------------------------------------------- */
  section("⑤-b 审计事件**真的写进去了**");

  /*
    ⚠️ 这一节存在的理由，就是我在 `products.ts` / `clients.ts` 里反复写的那一段：
    `recordEvent()` 对**未登记**的类型会 warn 完返回 `false` —— 一行「看起来在记、
    其实什么都没写」的调用。而这种失效**没有任何别的办法能发现**：
    typecheck 不管、build 不管、界面上也一切正常。

    所以只能直接问库：那几条事件真的在 `security_events` 里吗。

    （删那两条要等上面的 `deleteClient` / `deleteProduct` 跑完，所以这一节放在这里，
    而不是和创建/修改放在一起。）
  */
  const probeEvents = await db
    .select({ type: securityEvents.type })
    .from(securityEvents)
    .where(probeEventCondition());

  const seenEventTypes = new Set(probeEvents.map((row) => row.type));

  for (const type of [
    "identity.productCreated",
    "identity.productUpdated",
    "identity.productDeleted",
    "identity.clientCreated",
    "identity.clientUpdated",
    "identity.clientSecretRotated",
    "identity.clientDeleted",
  ]) {
    ok(`${type} 有落库`, seenEventTypes.has(type));
  }

  /* ---------------------------------------------------------------- */
  section("⑥ 自清与残留");

  await cleanup();
  const after = await residual();

  ok(
    "残留的产品为 0",
    after.products === 0,
    `还有 ${after.products} 个`,
  );
  ok(
    "残留的应用为 0",
    after.clients === 0,
    `还有 ${after.clients} 个`,
  );
  ok(
    "残留的事件为 0（共享表，一条都不能留）",
    after.events === 0,
    `还有 ${after.events} 条`,
  );
  ok(
    "开跑前的残留也是 0（说明上一次清干净了）",
    before.products === 0 && before.clients === 0 && before.events === 0,
    `开跑前 products=${before.products} clients=${before.clients} events=${before.events}`,
  );

  /* ---------------------------------------------------------------- */

  const total = pass + fail;
  console.log(`\n结果：${total} 条断言 —— ${pass} 通过，${fail} 失败`);
  console.log(
    `残留：产品 ${after.products} · 应用 ${after.clients} · 事件 ${after.events}（都应为 0）`,
  );

  reported = true;
  process.exit(fail === 0 ? 0 : 1);
}

/* -------------------------------------------------------------------------- */
/* 退出守卫                                                                    */
/* -------------------------------------------------------------------------- */

/*
  见 `co-work.md` 坑 20：异步探针若有个用例「等一个永远不 settle 的 promise」，
  Node 可能在它之前就退出 —— 退出码 0、摘要不打印、后面一条都没跑，
  而**看起来是通过**。这条守卫把那种情况判成失败。
*/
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
    console.error("⚠️ 清理也失败了，请手动检查 probe- / ice_probe_ 前缀的残留。");
  }
  process.exitCode = 1;
});
