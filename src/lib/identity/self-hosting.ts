import "server-only";

import { and, eq } from "drizzle-orm";

import { IDENTITY_NAME } from "@/lib/brand";
import { db } from "@/lib/db";
import {
  identityClients,
  identityInterkeys,
  identityProducts,
} from "@/lib/db/schema";

import { hashSecret, randomId, randomToken } from "./crypto";
import { openValue, sealValue } from "@/lib/keyring";

/*
  本站自身的自动配置 —— 「本站」作为 iCe ID 的**第一个客户端**。

  ══════════════════════════════════════════════════════════════════════════
  站主 2026-09-12 拍板：自调用**走 OIDC**，不走进程内服务层
  ══════════════════════════════════════════════════════════════════════════

  他的理由（原话）：

    「这个站点说是一个站点，实际上主身份中心和站点本身（个人空间）是两个几乎
      独立的模块，身份中心在未来需要解耦，并提供一致的交互逻辑。」

  于是本站自己也需要一套「应用 + 凭据 + 回调地址」，而且**它是自动建的** ——
  站长不该手填自己的信息（那正是最容易填错、又最难发现的一处）。

  ══════════════════════════════════════════════════════════════════════════
  那条 secret 存在两个地方，而且**必须同时改**
  ══════════════════════════════════════════════════════════════════════════

    identity_clients 的 is_system 行   → client_secret_hash    作为 IdP 时**验证**
    identity_interkeys 的 outbound 行  → secret_encrypted      作为客户端时**出示**

  两边是**同一个 secret 的两种存法**（哈希 / 密文），方向相反所以列不同 ——
  那正是 `identity_interkeys_secret_matches_direction` 那条约束在管的事。

  ⚠️ 因此「轮换」不是改一个字段，是**改两个**。而两处不一致时（轮换做到一半
  失败、或者有人手工改了一边），从站就登不进来了 —— 而症状是「登录一直失败」
  且看不出原因。所以 `describeSelfHosting()` 会**明确报出两半是否一致**。
*/

/** 本站自身那个产品的 slug。固定值 —— 它不该被站长改（改了会自动再建一个）。 */
const SELF_PRODUCT_SLUG = "self";

/** 「本站自身」那条的名字，界面上显示的就是它。 */
const SELF_LABEL = "本站（个人空间）";

export type SelfHostingState = {
  /** 三件套齐不齐。 */
  provisioned: boolean;
  productId: string | null;
  clientId: string | null;
  interkeyId: string | null;
  /**
   * ⚠️ **哈希那半与密文那半是不是同一个 secret**。
   *
   * `null` = 还没配过（不是错误）。`false` = **出问题了**：轮换只做了一半，
   * 或者有人手工动过一边。那时候从站登录会一直失败，而界面上要能直接看出来。
   */
  secretsMatch: boolean | null;
};

/** 当前那一套的本站应用（`is_system` 的产品 + 应用 + outbound interkey）。 */
async function readSelfRows() {
  const [product] = await db
    .select({ id: identityProducts.id })
    .from(identityProducts)
    .where(eq(identityProducts.isSystem, true))
    .limit(1);

  const [client] = await db
    .select({
      id: identityClients.id,
      clientId: identityClients.clientId,
      secretHash: identityClients.clientSecretHash,
      // 登记过的回调地址 —— 见 `provisionSelfHosting` 里「地址换了要跟着改」
      // 那一段：站点改地址之后它会是旧的。
      redirectUris: identityClients.redirectUris,
      allowedOrigins: identityClients.allowedOrigins,
    })
    .from(identityClients)
    .where(eq(identityClients.isSystem, true))
    .limit(1);

  /*
    ⚠️ **这里刻意不按 `status` 过滤**（2026-09-12 改）。

    原来它带着 `status = 'active'`，于是「一条被作废的自身密钥」在读的人看来
    **与「从来没有过」一模一样**。而这两者在写入侧要走的路完全不同：

      - 从来没有   → **插**一行新的；
      - 有但作废了 → **改**回 active。

    判据分不开时写入侧只能猜，而它猜的是「插一行新的」—— 撞上
    `identity_interkeys_key_id_unique`（那个唯一索引**不是** partial，
    作废的行照样占着 `key_id`）当场 `23505`。

    症状就是密钥管理页上那个「建立本站自调用」按钮，**在它最该用的那一个场景下崩掉**：
    本站自身那条被作废之后（见 `federation.ts` 的 `connectFederation`），
    点它不但修不回来，还在界面上报一个数据库约束错误。

    所以这里把行**原样带出来**（含 `status`），由调用方判断「算不算配好了」。
    `describeSelfHosting()` 那边的判据仍然是 active —— 它回答的是「现在能不能用」。
  */
  const selfInterkeys = await db
    .select({
      id: identityInterkeys.id,
      status: identityInterkeys.status,
      secretEncrypted: identityInterkeys.secretEncrypted,
      // 本站自己作为身份中心时的地址 —— `selfIssuer()` 要它，
      // 而那个值要跟 `identity_links.remote_issuer` 逐字一致（见那边注释）。
      remoteIssuer: identityInterkeys.remoteIssuer,
    })
    .from(identityInterkeys)
    .where(eq(identityInterkeys.isSelf, true));

  /*
    约定上只该有一条 `is_self` 行。真出现两条时（历史上某个写入路径出的岔子）
    **优先取 active 的那条** —— 直接取第一条的话，下面 `provisionSelfHosting`
    可能把那条作废的改成 active，于是库里出现两条 active 的自身密钥，
    而「本站出示给 /token 的是哪一条」就没有答案了。
  */

  const interkey =
    selfInterkeys.find((row) => row.status === "active") ?? selfInterkeys[0];

  return { product, client, interkey };
}

/**
 * 本站自身那套东西现在是什么样。
 *
 * ⚠️ `secretsMatch` **不比对明文** —— 那是做不到的（哈希不可逆）。
 * 判据是：拿密文解出来的明文**去验那个哈希**。验得过就是同一个 secret，
 * 这也正好是「从站登录时会不会成功」的那个判断本身。
 */
export async function describeSelfHosting(): Promise<SelfHostingState> {
  const { product, client, interkey } = await readSelfRows();

  /*
    ⚠️ `provisioned` 仍然要求**互联密钥是 active 的**，尽管 `readSelfRows()` 现在
    会把作废的行也带出来。它回答的是「现在能不能用」—— 一条被作废的自身密钥
    用不了，那就是没配好。`readSelfRows()` 那边放宽是为了让**写入侧**分得清
    「插新的」与「改回来」，不是为了改这一句的意思。
  */
  const provisioned =
    product !== undefined &&
    client !== undefined &&
    interkey?.status === "active";

  if (!provisioned) {
    return {
      provisioned: false,
      productId: product?.id ?? null,
      clientId: client?.clientId ?? null,
      interkeyId: interkey?.id ?? null,
      secretsMatch: null,
    };
  }

  let secretsMatch: boolean | null = null;

  if (client.secretHash !== null && interkey.secretEncrypted !== null) {
    try {
      const plaintext = await openValue(interkey.secretEncrypted);
      secretsMatch = hashSecret(plaintext) === client.secretHash;
    } catch {
      // 解不开（换了 SYSTEM_KEY）—— 那是「不一致」的一种，而且是更彻底的一种。
      secretsMatch = false;
    }
  }

  return {
    provisioned: true,
    productId: product.id,
    clientId: client.clientId,
    interkeyId: interkey.id,
    secretsMatch,
  };
}

/**
 * 本站自调用要用的那一对凭据。没配好、或者解不开就 `null`。
 *
 * ── 它与 `getFederation()` 是**对称的两半** ──────────────────────────────
 * 两者都是「去某台身份中心登录时要出示的东西」，只差一台是谁：
 *
 *   `getFederation()`   远端那台（`is_self = false`）—— 本站是从站
 *   `getSelfHosting()`  本站自己（`is_self = true`） —— 本站是主站
 *
 * 于是 `federation/login` 与 `federation/callback` 各只有一处分支要写。
 *
 * ── ⚠️ 它**不返回 issuer** ───────────────────────────────────────────────
 * 那一行里确实有 `remote_issuer`，而它指向本站自己。但那是 **provision 当时
 * 写进去的** —— 站点换了域名、或者一开始用的是容器地址，它就过期了。
 * 拿它当 issuer 的后果很具体：发现文档声明的是新地址、而我们的
 * `issuer` 校验（`discoverProvider` 里那条 §4.3）比的是旧地址，于是
 * **一条看起来配置齐全、却永远连不上的自调用**。
 *
 * 所以调用方一律用 `resolveIssuer(request)` **现算**。这里只给凭据。
 *
 * ── 为什么解密失败返回 `null` 而不是抛 ───────────────────────────────────
 * 与 `getFederation()` 同一条：`SYSTEM_KEY` 换过之后旧密文解不开，那种情况下
 * 站点本身该照常工作（只是这个入口不可用），而不是整个页面 500。
 */
export async function getSelfHosting(): Promise<{
  clientId: string;
  clientSecret: string;
} | null> {
  const { client, interkey } = await readSelfRows();

  if (!client || !interkey) return null;
  if (interkey.status !== "active") return null;
  if (interkey.secretEncrypted === null) return null;

  try {
    return {
      clientId: client.clientId,
      clientSecret: await openValue(interkey.secretEncrypted),
    };
  } catch {
    return null;
  }
}

/**
 * 「本站自己」作为一台身份中心时，它的 issuer 是什么。
 *
 * ── 谁在用 ──────────────────────────────────────────────────────────────
 * `binding.ts`：主站模式下「这个人该绑到哪台身份中心」的答案是**本站自己**，
 * 而这个函数给出那个地址。
 *
 * ⚠️ **它与 `linkSelfIdentity()` 写进 `identity_links` 的值必须逐字一致**
 * （那个写的是回调时现算的 `provider.issuer`）。对不上的话，「绑过了」永远
 * 判不出来 —— 症状是绑完还在一直要求绑。`provisionSelfHosting` 里那段
 * 「地址换了要跟着改」会把这一列一起刷新，就是为了让两者不漂移。
 *
 * 返回 null = 没配过自调用。调用方据此判「没有可绑的目标」。
 */
export async function selfIssuer(): Promise<string | null> {
  const { interkey } = await readSelfRows();

  if (!interkey || interkey.status !== "active") return null;

  return interkey.remoteIssuer ?? null;
}

export type ProvisionResult = {
  /** 这一次新建了东西吗。`false` = 原来就有，什么都没动。 */
  created: boolean;
  clientId: string;
  /**
   * **明文 secret，只在这一刻返回一次。**
   *
   * 已经配过时是 `null` —— 那种情况下我们**读不回来**（`identity_clients` 那半
   * 是哈希）。这不是缺陷：需要它的时候走轮换。
   */
  clientSecret: string | null;
};

/**
 * 建（或**补齐**）本站自身那一套。
 *
 * ── 幂等 ──────────────────────────────────────────────────────────────────
 * 三件套齐了就**什么都不做**，返回 `created: false`。这一点很重要：站长每次
 * 打开「密钥管理」页、或者服务重启时都可能调到它，而每次重建都会把上一个
 * secret 作废 —— 于是从站的登录会在无人察觉的情况下开始失败。
 *
 * ══════════════════════════════════════════════════════════════════════════
 * ⚠️ 这个函数曾经**不是事务的**，而那个版本制造过一个修不回来的状态
 * ══════════════════════════════════════════════════════════════════════════
 *
 * 雪梨 2026-09-12 的报告中撞出来的：`encryptString` 在第三段抛了（她那个
 * worktree 的 `.env` 缺 `SYSTEM_KEY`），而前两段已经写进去。库里于是留下
 * 「产品在、应用在、互联密钥不在」的半成品 —— 而**再调一次也修不回来**：
 *
 *     判据不一致：`describeSelfHosting()` 按 `is_system` 找 → 互联密钥不在
 *     → 判定「没配过」；函数于是按写死的 slug `self` 去插 → 撞唯一约束。
 *
 * 它**认为该建、却建不下去**。幂等的前提是「建过就什么都不做」，而这个状态
 * 既不算建过、也建不了，只能手工 SQL 收拾。
 *
 * ── 修法有两层，两层都要 ──────────────────────────────────────────────────
 *
 * 1. **整段包进事务**（雪梨的建议）。`encryptString` 再抛也不会留下前两段，
 *    「半成品」从此**不可能产生**。
 *
 * 2. **补齐而不是重建**（我额外加的）。光有事务只挡住了未来 —— 而报告里那个
 *    状态是**已经存在**的，别的工作区、别人的库都可能有。所以判定改成
 *    「逐件看缺哪一件」，而不是「要么全套要么全套重来」。
 *
 * ⚠️ 第 2 条里有一处不能想当然：「应用在、互联密钥不在」这种半成品**不能**
 * 只补互联密钥那一行 —— 因为 `identity_clients` 那半存的是**哈希**，读不回
 * 明文，补不出「同一个 secret」。所以补齐时一律**重新生成一个 secret 并把两半
 * 一起写**。那正是 `rotateSelfSecret()` 做的事，语义也一致：修一把对不上的
 * 凭据，本来就该换新的。
 *
 * ⚠️ 判据统一成 **`is_system`** 一个（`readSelfRows()` 里那三处）。slug `self`
 * 只在**写**的时候用一次；把它也当判据就会出现上面那种「两处各判各的」。
 */
export async function provisionSelfHosting(input: {
  siteName: string;
  /** 本站对外地址（`resolveIssuer()` 的结果）。用来拼自回调地址。 */
  issuer: string;
}): Promise<ProvisionResult> {
  const existing = await readSelfRows();

  /*
    ⚠️ 站点地址改了，**登记过的回调地址还停在旧的那个**。
    这个问题（2026-09-13 实测撞到，是站主改 site.url 时会立刻踩的一个）：

      1. 一开始 `site.url` 是 A，provision 时把 `${A}/api/identity/federation/callback`
         写进了 `identity_clients.redirect_uris`；
      2. 站长把地址改成 B；
      3. 自调用时我们**现算** redirect_uri（`resolveIssuer()` → B），
         而授权那一步拿它去比对登记值 A → **对不上，被拒**。

    失败信息是授权端点的 `redirect_uri` 不匹配 —— 看起来像「客户端配错了」，
    而真正的原因是「站点换了个地址」。而 `provisionSelfHosting` 本来是幂等的
    （三件套齐了就一个字不动），所以**再点一次也修不回来**。

    ── 所以补齐要把「地址」也算进「齐不齐」里 ────────────────────────────
    回调地址不是凭据，改它不动 secret、不需要轮换，所以这一步是安全的：
    只更新 `redirect_uris` 与 `allowed_origins` 两列。

    ⚠️ 只**追加**当前这个地址而不是覆盖 —— 地址从 A 换到 B 的过程中，
    还有用户停在 A 上没走完授权；把它们一起删掉会让那些人撞上同一条报错。
    A 那边失效之后站长可以自己清（那是「哪天断开过要查得出来」的同一条）。
  */
  const issuerNow = input.issuer.replace(/\/+$/, "");
  const callbackUrl = `${issuerNow}/api/identity/federation/callback`;

  if (existing.client && !existing.client.redirectUris.includes(callbackUrl)) {
    await db
      .update(identityClients)
      .set({
        redirectUris: [...existing.client.redirectUris, callbackUrl],
        allowedOrigins: [
          ...new Set([...existing.client.allowedOrigins, new URL(issuerNow).origin]),
        ],
        updatedAt: new Date(),
      })
      .where(eq(identityClients.id, existing.client.id));

    /*
      ⚠️ 互联密钥那行的 `remote_issuer` 也要跟着改 —— 它**不只是个标签**。

      `binding.ts` 用它回答「这个人该绑到哪台身份中心」（主站模式下就是本站
      自己），而 `linkSelfIdentity()` 写进 `identity_links.remote_issuer` 的是
      回调当时现算的 issuer。两者对不上，「绑过了」就永远判不出来 ——
      症状是**绑完还在一直要求绑**，而界面上看不出哪里不对。

      放在同一个 `if` 里是因为两者要改的理由是同一个（站点换地址），
      而且改一处漏一处正是上面那条漂移的来源。
    */
    if (existing.interkey) {
      await db
        .update(identityInterkeys)
        .set({ remoteIssuer: issuerNow, updatedAt: new Date() })
        .where(eq(identityInterkeys.id, existing.interkey.id));
    }
  }

  /*
    三件套齐了**而且都是活的** —— 一个字都不动。

    ⚠️ 这里要显式判 `status`：`readSelfRows()` 现在会把作废的行也带出来
    （见那个函数里那段理由），所以「有 `existing.interkey`」不再等于「配好了」。
    少了这一句的话，一条被作废的自身密钥会让这个函数**提前返回 `created: false`**，
    也就是「界面说已经配好了、而它其实用不了」—— 比抛错更难查。
  */
  if (
    existing.product &&
    existing.client &&
    existing.interkey?.status === "active"
  ) {
    return {
      created: false,
      clientId: existing.client.clientId,
      clientSecret: null,
    };
  }

  /*
    ⚠️ 自回调地址指向**联邦的回调端点**。

    本站作为客户端时，走的正是从站连主站那条路（`federation/login` →
    `federation/callback`）—— 因为**从站的登录就是本站的登录**。
    所以这里不需要第二套回调逻辑，只要把地址登记对。
  */
  // `issuerNow` 与 `callbackUrl` 在上面那段「地址换了要跟着改」里已经算过 ——
  // 两者是同一个值，不要再算一遍（两处各算一遍早晚会有一处忘了同样地规范化）。

  // 补齐时沿用已有的 clientId（那是面向外部的标识，换掉等于换了个应用）；
  // 只有真的没有应用时才生成一个新的。
  const clientId = existing.client?.clientId ?? randomId("ice", 16);
  const clientSecret = randomToken(32);
  const now = new Date();

  await db.transaction(async (tx) => {
    /* ---- 1. 产品 ------------------------------------------------------ */

    let productId: string;

    if (existing.product) {
      productId = existing.product.id;
    } else {
      /*
        ⚠️ 这里**故意不用 `onConflictDoNothing`**。

        slug 撞了只有两种可能：`is_system` 那行在（上面就返回了，走不到这里），
        或者站长自己建了一个 slug 恰好是 `self` 的产品。后者是**真冲突** ——
        那时把我们的应用挂到他的产品上，比直接报错坏得多。

        事务保证了：真抛出去也只是回滚，不会又留下一个半成品。
      */
      const [row] = await tx
        .insert(identityProducts)
        .values({
          slug: SELF_PRODUCT_SLUG,
          name: input.siteName,
          description: `本站自身的应用。启用${IDENTITY_NAME}时自动建立。`,
          isSystem: true,
        })
        .returning({ id: identityProducts.id });

      productId = row.id;
    }

    /* ---- 2. 应用（哈希那一半）----------------------------------------- */

    if (existing.client) {
      // 半成品修复：把哈希换成新 secret 的，与下面那一半对齐。
      await tx
        .update(identityClients)
        .set({ clientSecretHash: hashSecret(clientSecret), updatedAt: now })
        .where(eq(identityClients.id, existing.client.id));
    } else {
      await tx.insert(identityClients).values({
        clientId,
        // 这一半是给「本站作为 IdP」用的：验证来调 /token 的那个客户端。
        clientSecretHash: hashSecret(clientSecret),
        name: SELF_LABEL,
        clientType: "confidential",
        redirectUris: [callbackUrl],
        allowedOrigins: [new URL(issuerNow).origin],
        allowedScopes: ["openid", "profile", "email", "offline_access"],
        isSystem: true,
        // ⚠️ 用上面那段刚定下来的 id —— 产品是新建的时候，那个值来自
        // `.returning()`，而不是"再查一次"。事务里**读得到自己写的行**，
        // 但没必要为此多一次往返。
        productId,
      });
    }

    /* ---- 3. 互联密钥（密文那一半）------------------------------------- */

    const interkeyValues = {
      label: SELF_LABEL,
      keyId: clientId,
      // 这一半是给「本站作为客户端」用的：出示给 /token。
      // ⚠️ 与上面那行是**同一个 secret** —— 换的时候必须一起换。
      secretEncrypted: await sealValue("data", clientSecret),
      direction: "outbound" as const,
      // 指向本站自己 —— 这就是「自调用」在数据上的样子。
      remoteIssuer: issuerNow,
      isSelf: true,
      status: "active" as const,
      updatedAt: now,
    };

    if (existing.interkey) {
      await tx
        .update(identityInterkeys)
        .set(interkeyValues)
        .where(eq(identityInterkeys.id, existing.interkey.id));
    } else {
      await tx.insert(identityInterkeys).values(interkeyValues);
    }
  });

  return { created: true, clientId, clientSecret };
}

/* -------------------------------------------------------------------------- */
/* 轮换                                                                        */
/* -------------------------------------------------------------------------- */

export type RotateResult =
  | {
      ok: true;
      clientId: string;
      /** 新 secret 的**明文**，只在这里返回一次。 */
      clientSecret: string;
    }
  | { ok: false; reason: "not_provisioned" };

/**
 * 轮换本站自身的密钥，并**一并注入本站运行时**。
 *
 * ⚠️ **这整个动作用一个事务包住，而且必须包住。**
 *
 * 它要改两处（`identity_clients` 的哈希 + `identity_interkeys` 的密文），
 * 而这两处**互为对方的验证依据**：只改了哈希，本站作为客户端出示的就是旧
 * secret，主站（也就是我们自己）会说「客户端认证失败」；只改了密文则反过来。
 * 两种半成品都会让**本站自己的登录彻底坏掉**，而症状是「登录一直失败」——
 * 看不出是密钥的问题。
 *
 * 一次事务保证「要么两处都是新的，要么两处都是旧的」。
 *
 * ── 站主原话里的「一键注入」就是这个函数的后半段 ──────────────────────────
 * 「轮换本站密钥后，一键自动将新密钥注入到本站自身的用户中心系统中」——
 * 「注入」= 写 `identity_interkeys` 那一行。它不是两个动作，是一个动作的两半，
 * 所以也没有「注入按钮」需要单独存在。
 */
export async function rotateSelfSecret(): Promise<RotateResult> {
  const state = await describeSelfHosting();

  if (!state.provisioned || state.clientId === null) {
    return { ok: false, reason: "not_provisioned" };
  }

  const clientSecret = randomToken(32);
  const clientSecretHash = hashSecret(clientSecret);
  const secretEncrypted = await sealValue("data", clientSecret);
  const now = new Date();

  await db.transaction(async (tx) => {
    await tx
      .update(identityClients)
      .set({ clientSecretHash, updatedAt: now })
      .where(eq(identityClients.clientId, state.clientId as string));

    await tx
      .update(identityInterkeys)
      .set({ secretEncrypted, updatedAt: now })
      .where(
        and(
          eq(identityInterkeys.isSelf, true),
          eq(identityInterkeys.status, "active"),
        ),
      );
  });

  return { ok: true, clientId: state.clientId, clientSecret };
}
