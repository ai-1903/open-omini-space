import "server-only";

import { and, eq, isNull } from "drizzle-orm";

import { IDENTITY_NAME } from "@/lib/brand";
import { db } from "@/lib/db";
import { identityInterkeys } from "@/lib/db/schema";

import { randomId } from "./crypto";
import { openValue, sealValue } from "@/lib/keyring";
import { discoverProvider } from "./oidc-client";

/*
  从站的联邦配置 —— 「我连的是哪一台主站」。

  ══════════════════════════════════════════════════════════════════════════
  它就是一条普通的 OAuth 客户端注册，只不过**我们是客户端那一方**
  ══════════════════════════════════════════════════════════════════════════

  站主说的「API Key 和 Secret Key」，在主站那边是 `identity_clients` 的一行
  （`client_id` + `client_secret_hash`），在我们这边就是这里的一行
  （`client_id` + **可解密的** secret）。

  ⚠️ **两个方向的东西存在不同的列里**（迁移 0026 的约束强制了这一点）：

      inbound   → `secret_hash`      我只**验证**别人给我的，哈希够用
      outbound  → `secret_encrypted` 我要**向别人出示**，必须能读回原文

  这里处理的**只有 outbound**。方向写死在一个地方，就不会有人搞混。

  ── 为什么文件名不叫 interkey ────────────────────────────────────────────
  表名是历史（见 `spec.md` 6.2 那次修正：原本设计了一套自研的站点间协议，
  后来发现标准 OIDC 已经覆盖了）。这个模块的名字说的是它**现在**的职责：
  联邦 —— 本站作为 RP 接入另一台 iCe ID。
*/

/** 主站地址的规范化：去掉末尾斜杠，否则同一台主站会有两种写法。 */
function normalizeIssuer(value: string): string {
  return value.trim().replace(/\/+$/, "");
}

export type FederationConfig = {
  id: string;
  label: string;
  /** 远端主站的 issuer，形如 `https://id.example.com`（**无末尾斜杠**）。 */
  issuer: string;
  clientId: string;
  /** **明文**。只在内存里存在，绝不外传、绝不写日志。 */
  clientSecret: string;
};

/**
 * 当前生效的联邦配置。没连过主站就返回 `null`。
 *
 * ⚠️ 解密失败（`SYSTEM_KEY` 换了）时**返回 `null` 而不是抛错** ——
 * 那种情况下从站只是「连不上主站」，站点本身该照常工作，让站长有机会
 * 在后台看见「需要重新连接」，而不是整个站点起不来。
 */
export async function getFederation(): Promise<FederationConfig | null> {
  const [row] = await db
    .select()
    .from(identityInterkeys)
    .where(
      and(
        eq(identityInterkeys.direction, "outbound"),
        eq(identityInterkeys.status, "active"),
        isNull(identityInterkeys.expiresAt),
        /*
          ══════════════════════════════════════════════════════════════════════
          ⚠️ **`is_self = false`：本站自身那条不是「远端」**（2026-09-12 补）
          ══════════════════════════════════════════════════════════════════════
          两者在同一张表、同一个 `direction = outbound`，只靠 `is_self` 区分。
          少了这一条，**主站模式下这个函数会把本站自己那条返回出去** ——
          它的 `remote_issuer` 指向本站自己，而它完全符合上面三个条件。

          后果不是「多一条记录」，是**一堆功能按「本站是从站」行事**：

            - `binding.ts` 拿它判断「本站是不是从站」→ 主站模式下对**所有人**
              弹出绑定提示（要求他们把账号绑到本站自己身上）；
            - `federation/login` 跳去「远端」授权 → 跳到本站自己的 authorize；
            - 密钥管理页 / 站点互联页把自身那条显示成「已连接的远端」；
            - 运行模式页的 `spokeIssuer` 显示成本站自己的地址。

          最后一条尤其误导：那一页正要回答「你选了从站，但远端连了吗」，
          而它会把「没连」显示成「连上了」。

          `.limit(1)` 没有 `order by`，所以挑中哪一行是任意的 ——
          也就是说这个 bug 属于「有时对、有时不对」那一类，最难归因。
        */
        eq(identityInterkeys.isSelf, false),
      ),
    )
    .limit(1);

  if (!row || row.remoteIssuer === null || row.secretEncrypted === null) {
    return null;
  }

  try {
    return {
      id: row.id,
      label: row.label,
      issuer: row.remoteIssuer,
      clientId: row.keyId,
      clientSecret: await openValue(row.secretEncrypted),
    };
  } catch {
    // 见上：解不开就当「没连」，不去打断整个站点。
    return null;
  }
}

/** 有没有配过联邦（**不试着解密** —— 后台用它显示「配了但可能失效了」）。 */
export async function hasFederationRecord(): Promise<boolean> {
  const [row] = await db
    .select({ id: identityInterkeys.id })
    .from(identityInterkeys)
    .where(
      and(
        eq(identityInterkeys.direction, "outbound"),
        // 与 `getFederation()` 同一条：本站自身那条不是「配过联邦」。
        // 少了它，主站模式下这个函数**恒为 true**。
        eq(identityInterkeys.isSelf, false),
      ),
    )
    .limit(1);

  return row !== undefined;
}

/**
 * 连上一台主站。
 *
 * ⚠️ **它不做验证** —— `issuer` 是不是真的是一台 iCe ID、`clientId`/`clientSecret`
 * 对不对，这里一概不问。那些要等真正走一次授权才知道，而**那正是「连接测试」
 * 该做的事**（探测远端的 `/.well-known/openid-configuration`）。
 *
 * 这里只负责：把凭据**加密**存下来，并把老的 outbound 行作废。
 */
export async function connectFederation(input: {
  label: string;
  issuer: string;
  clientId: string;
  clientSecret: string;
}): Promise<{ id: string }> {
  const issuer = normalizeIssuer(input.issuer);

  /*
    ⚠️ 先把旧的作废，再插新的 —— **顺序不能反**。

    反过来（先插新的再作废旧）的话，中间那一瞬库里有两行 active 的 outbound，
    而 `getFederation()` 的 `limit(1)` 会随机挑一条 —— 那是一个只在「重连」这个
    动作发生时才出现、而且可能只出现几毫秒的 bug。
  */
  await db
    .update(identityInterkeys)
    .set({ status: "revoked", updatedAt: new Date() })
    .where(
      and(
        eq(identityInterkeys.direction, "outbound"),
        eq(identityInterkeys.status, "active"),
        /*
          ══════════════════════════════════════════════════════════════════════
          ⚠️ **`is_self = false` 这一条不能省**（2026-09-12 补）
          ══════════════════════════════════════════════════════════════════════
          本站自身那条互联密钥与「从站连主站」那条**在同一张表、同一个
          `direction`**，只靠 `is_self` 区分。少了这一条，连一台远端就会
          **顺手把本站自己的自调用凭据作废掉**，而后果是：

            - 密钥管理页显示「本站自调用还没有建立」（它查的是 `is_self` + active）；
            - **本站自己的登录开始失败** —— 凭据没了。

          两者都**不报错**，站长只会觉得「连了远端之后登录就不对劲了」。

          这一笔被 `probe-identity-hub-spoke` 钉着：先 provision 再 connect，
          然后断言那条 `is_self` 行还在。改回去那条断言立刻转红。
        */
        eq(identityInterkeys.isSelf, false),
      ),
    );

  const [row] = await db
    .insert(identityInterkeys)
    .values({
      label: input.label,
      // `keyId` 在这里是**远端发给我们的 client_id**，不是我们生成的 ——
      // 我们只是把它存下来。所以不用 `randomId`。
      keyId: input.clientId,
      secretEncrypted: await sealValue("data", input.clientSecret),
      direction: "outbound",
      remoteIssuer: issuer,
      status: "active",
    })
    .returning({ id: identityInterkeys.id });

  return { id: row.id };
}

/** 断开。老的连接被撤销而不是删除 —— 「哪天断开过」要能查得出来。 */
export async function disconnectFederation(id: string): Promise<boolean> {
  const revoked = await db
    .update(identityInterkeys)
    .set({ status: "revoked", updatedAt: new Date() })
    .where(
      and(
        eq(identityInterkeys.id, id),
        eq(identityInterkeys.status, "active"),
        /*
          「断开远端」不该能把**本站自己的凭据**撤掉。

          调用方传的是 `getFederation().id`，而那个函数现在保证只返回远端那条 ——
          所以这一条今天是多余的。留着是因为上面那句保证写在**另一个文件**里，
          而任何一个以后拿着 id 直接调这个函数的调用点，都可能把自身那条递进来；
          那时后果与 `connectFederation` 漏掉同一条件时一模一样：
          **本站自己的登录开始失败，且不报错。**
        */
        eq(identityInterkeys.isSelf, false),
      ),
    )
    .returning({ id: identityInterkeys.id });

  return revoked.length > 0;
}

/** 本站自己的 key_id 生成器很少用（我们通常是被给的一方），留着给将来的场景。 */
export function generateInterkeyId(): string {
  return randomId("ik", 16);
}

/* -------------------------------------------------------------------------- */
/* 连接测试                                                                    */
/* -------------------------------------------------------------------------- */

export type ConnectionTestResult =
  | {
      ok: true;
      issuer: string;
      authorizationEndpoint: string;
      tokenEndpoint: string;
      jwksUri: string;
      scopesSupported: string[];
    }
  | { ok: false; description: string };

/**
 * 试一下能不能连上配置的那台主站。
 *
 * ⚠️ **它做的就是拉一次发现文档** —— 没有自研的握手、没有签名校验。
 *
 * 那正是「用标准协议」带来的一个白拿的好处：**能连上**这件事本身就是标准
 * 定义好的（`GET /.well-known/openid-configuration`），所以「连接测试」不需要
 * 我们发明任何东西，也不会与真正的登录流程走岔 —— 它探的是同一条路。
 *
 * （我原本给这一步设计过一个 `interkey/handshake` 端点：用 API Key 换短时令牌。
 * 那个设计连同它的 HMAC 签名一起废弃了，见 `spec.md` 6.2。）
 *
 * ── 它**不验证凭据** ────────────────────────────────────────────────────
 * 只证明了「那台主站在、而且它说的话我们听得懂」。`client_id`/`client_secret`
 * 对不对，只有走一次真实授权才知道 —— 而那不该在「连接测试」里做（它会创建
 * 授权码、需要用户在浏览器里点同意）。
 */
export async function testFederationConnection(): Promise<ConnectionTestResult> {
  const federation = await getFederation();

  if (!federation) {
    return { ok: false, description: `还没有配过${IDENTITY_NAME}。` };
  }

  try {
    const provider = await discoverProvider(federation.issuer);

    /*
      顺带把远端声明的 scope 也带回来 —— 界面上显示它能让站长看出
      「我这边请求的 scope，对面支不支持」。一个不支持的 scope 会在授权那一步
      被拒，而那时候的错误信息不如在这里看到来得直接。
    */
    const document = (await fetch(
      `${federation.issuer}/.well-known/openid-configuration`,
      { signal: AbortSignal.timeout(10_000), cache: "no-store" },
    ).then((response) => response.json())) as { scopes_supported?: unknown };

    return {
      ok: true,
      issuer: provider.issuer,
      authorizationEndpoint: provider.authorizationEndpoint,
      tokenEndpoint: provider.tokenEndpoint,
      jwksUri: provider.jwksUri,
      scopesSupported: Array.isArray(document.scopes_supported)
        ? document.scopes_supported.filter(
            (scope): scope is string => typeof scope === "string",
          )
        : [],
    };
  } catch (error) {
    /*
      ⚠️ 错误消息**照实转达**，但只在这一层 —— 它返回给的是**站长**（他需要知道
      是 DNS 挂了还是 issuer 写错了），而端点那边会给用户看一句笼统的话。
      这不是泄露：能调这个函数的地方都在后台。
    */
    return {
      ok: false,
      description:
        error instanceof Error ? error.message : "连接失败，原因不明。",
    };
  }
}
