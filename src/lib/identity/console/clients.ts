import "server-only";

import { and, count, desc, eq, isNull } from "drizzle-orm";

import { db } from "@/lib/db";
import {
  identityClients,
  identityConsents,
  identityProducts,
  type AuthorizationSecurityMode,
  type IdentityClient,
} from "@/lib/db/schema";
import { hashSecret, randomId, randomToken } from "@/lib/identity/crypto";
import { checkRedirectUri } from "@/lib/identity/oauth/redirect";
import { knownScopeIds, unknownScopeIds } from "@/lib/identity/scopes";
import { validateWebhookUrl } from "@/lib/identity/webhooks";
import { recordEvent } from "@/lib/services/security-events";

import { conflict, invalidInput, notFound, systemLocked } from "./shared";

/*
  应用（OAuth 客户端）—— 站主要的「App ID / 白名单域 / 回调地址」三样。

  ══════════════════════════════════════════════════════════════════════════
  与 `lib/identity/clients.ts` 是两件事，别搞混
  ══════════════════════════════════════════════════════════════════════════
  那一份是**运行时**：端点拿一个 `client_id` 去取行、验一下 secret。它刻意做得
  很薄，因为它只看得到一个 id。

  这一份是**站长在后台改配置**：增、删、改、轮换。它能看到完整的上下文，
  所以它有责任在**写入那一刻**把明显不合法的东西挡掉 —— 而不是让一个配错的
  应用等到第一次授权时才炸，那时报错的是用户的浏览器。

  ⚠️ 但**不要把 `oauth/redirect.ts` 的规则抄一遍**。精确匹配、白名单域那两道闸
  只在那一处实现；这里只做「形状对不对」，而且是用**调用它**的方式做（见下）。
*/

export type ClientSummary = {
  id: string;
  /** = App ID。对外公开。 */
  clientId: string;
  name: string;
  description: string | null;
  logoUrl: string | null;
  productId: string;
  productName: string;
  /** 白名单域。存的是 **origin**（`https://app.example.com`），不是域名。 */
  allowedOrigins: string[];
  redirectUris: string[];
  allowedScopes: string[];
  webhookUrl: string | null;
  webhookOnline: boolean;
  webhookLastSyncedAt: Date | null;
  webhookLastError: string | null;
  clientType: "confidential" | "public";
  authorizationSecurityMode: AuthorizationSecurityMode;
  status: "active" | "disabled";
  /** 本站自身那条。**不可删**。 */
  isSystem: boolean;
  /** 有没有配置 secret。⚠️ **不是 hash** —— 摘要不出这一层。 */
  hasSecret: boolean;
  /** 还有多少个用户授权了它。撤销那个应用之前该看到这个数。 */
  activeConsentCount: number;
  lastUsedAt: Date | null;
  createdAt: Date;
};

/** 新建 / 更新时要填的东西。 */
export type ClientInput = {
  productId: string;
  name: string;
  clientId?: string;
  description?: string | null;
  logoUrl?: string | null;
  allowedOrigins: string[];
  redirectUris: string[];
  allowedScopes: string[];
  webhookUrl?: string | null;
  clientType: "confidential" | "public";
  authorizationSecurityMode?: AuthorizationSecurityMode;
};

/**
 * 全部应用。
 *
 * ⚠️ `activeConsentCount` 用**一次分组查询**取回（不是循环里逐个 count）——
 * 与 `products.ts` 里 `clientCount` 同一个理由。
 */
export async function listClients(input: {
  productId?: string;
} = {}): Promise<ClientSummary[]> {
  const where = input.productId
    ? eq(identityClients.productId, input.productId)
    : undefined;

  const [rows, consents] = await Promise.all([
    db
      .select({ client: identityClients, productName: identityProducts.name })
      .from(identityClients)
      .innerJoin(
        identityProducts,
        eq(identityClients.productId, identityProducts.id),
      )
      .where(where)
      .orderBy(desc(identityClients.createdAt), identityClients.id),
    db
      .select({ clientId: identityConsents.clientId, total: count() })
      .from(identityConsents)
      .where(isNull(identityConsents.revokedAt))
      .groupBy(identityConsents.clientId),
  ]);

  const consentCounts = new Map(
    consents.map((row) => [row.clientId, row.total]),
  );

  const summaries = rows.map((row) =>
    toSummary(row.client, row.productName, consentCounts.get(row.client.clientId) ?? 0),
  );

  // 本站自身那条置顶。理由与 `products.ts` 里相同 —— 在服务层排，不在界面排。
  return [
    ...summaries.filter((client) => client.isSystem),
    ...summaries.filter((client) => !client.isSystem),
  ];
}

/**
 * 注册一个新应用。
 *
 * 站主原话：「每一个 API 都需要填写 App ID、白名单域和回调地址」。所以三样都必填、
 * 都要在写入前校验。
 *
 * 返回值里的 `clientSecret` **只在这一次出现**，之后谁也读不回来 —— 库里存的是摘要。
 * `clientType: "public"` 没有 secret，返回 `null`（库里有约束保证这两件事一致）。
 */
export async function createClient(
  input: ClientInput,
): Promise<{ client: ClientSummary; clientSecret: string | null }> {
  const name = input.name.trim();
  if (name.length === 0) invalidInput("应用名称不能为空。");

  const product = await findProductRow(input.productId);

  const clientId = (input.clientId?.trim() || randomId("ice_")).toLowerCase();
  await assertClientIdFree(clientId);

  const allowedOrigins = normalizeOrigins(input.allowedOrigins);
  const redirectUris = normalizeRedirectUris(input.redirectUris);
  const webhookUrl = normalizeClientWebhookUrl(input.webhookUrl);
  const authorizationSecurityMode = normalizeAuthorizationSecurityMode(
    input.authorizationSecurityMode,
    input.clientType,
  );

  /*
    ⚠️ **`"public"` 的应用没有 secret。**
    库里有约束 `(client_type = 'public') = (client_secret_hash IS NULL)` 兜着，
    但那条约束给不出能读懂的错误 —— 所以在这里先造好正确的值，
    而不是让数据库来告诉我们参数不对。
  */
  const secret = input.clientType === "confidential" ? randomToken(32) : null;

  const [row] = await db
    .insert(identityClients)
    .values({
      productId: input.productId,
      clientId,
      clientSecretHash: secret ? hashSecret(secret) : null,
      name,
      description: input.description?.trim() || null,
      logoUrl: input.logoUrl?.trim() || null,
      allowedOrigins,
      redirectUris,
      allowedScopes: normalizeScopes(input.allowedScopes),
      webhookUrl,
      clientType: input.clientType,
      authorizationSecurityMode,
    })
    .returning();

  await recordEvent({
    type: "identity.clientCreated",
    metadata: {
      clientId,
      productSlug: product.slug,
      clientType: input.clientType,
      authorizationSecurityMode,
      redirectUriCount: redirectUris.length,
    },
  });

  return {
    client: toSummary(row, product.name, 0),
    clientSecret: secret,
  };
}

/**
 * 改一个应用。
 *
 * ⚠️ **`is_system` 那条拒改。** 它是本站自调用链路的一部分 ——
 * 回调地址、白名单域都指着本站自己的路由，改坏了等于把本站的登录停掉。
 */
export async function updateClient(
  id: string,
  input: Partial<Omit<ClientInput, "productId" | "clientId" | "clientType">> & {
    status?: "active" | "disabled";
  },
): Promise<ClientSummary> {
  const current = await findClientRow(id);
  if (current.isSystem) systemLocked("本站自身的应用");

  const patch: Record<string, unknown> = {};

  if (input.name !== undefined) {
    const name = input.name.trim();
    if (name.length === 0) invalidInput("应用名称不能为空。");
    patch.name = name;
  }
  if (input.description !== undefined) {
    patch.description = input.description?.trim() || null;
  }
  if (input.logoUrl !== undefined) {
    patch.logoUrl = input.logoUrl?.trim() || null;
  }
  if (input.allowedOrigins !== undefined) {
    patch.allowedOrigins = normalizeOrigins(input.allowedOrigins);
  }
  if (input.redirectUris !== undefined) {
    patch.redirectUris = normalizeRedirectUris(input.redirectUris);
  }
  if (input.allowedScopes !== undefined) {
    patch.allowedScopes = normalizeScopes(input.allowedScopes);
  }
  if (input.webhookUrl !== undefined) {
    const nextWebhookUrl = normalizeClientWebhookUrl(input.webhookUrl);
    patch.webhookUrl = nextWebhookUrl;
    if (nextWebhookUrl !== current.webhookUrl) {
      patch.webhookOnline = true;
      patch.webhookLastError = null;
    }
  }
  if (input.authorizationSecurityMode !== undefined) {
    patch.authorizationSecurityMode = normalizeAuthorizationSecurityMode(
      input.authorizationSecurityMode,
      current.clientType,
    );
  }
  if (input.status !== undefined) {
    if (current.isSystem && input.status === "disabled") {
      systemLocked("本站自身的应用");
    }
    patch.status = input.status;
  }

  if (Object.keys(patch).length > 0) {
    await db.update(identityClients).set(patch).where(eq(identityClients.id, id));

    /*
      改了哪几项要记下来，但不能记**值**。

      `Object.keys(patch)` 只说明「动过哪些字段」—— 对追查足够（「回调地址被谁改了」
      是真正要回答的问题），而**不把回调地址本身写进 metadata**：那一列虽然永不索引，
      但它是一份会被导出、会被人翻看的日志，没有必要把接入方的配置抄进去。

      📌 这条事件是特意要来的：**改白名单域或回调地址是能改坏一个应用的操作** ——
      改错了，那个应用下一次授权就失败，而在有这条事件之前，日志里什么都没有。
    */
    await recordEvent({
      type: "identity.clientUpdated",
      metadata: { clientId: current.clientId, fields: Object.keys(patch) },
    });
  }

  const updated = await findClientRow(id);
  return toSummary(updated, current.productName ?? "", await countConsents(updated));
}

/**
 * 删一个应用。
 *
 * ⚠️ **`is_system` 那条拒绝** —— 删掉它等于把本站用户中心从身份中心上摘下来。
 *
 * 迁移 `0025` 之后，授权码 / 令牌 / 授权记录三表都有了指向 `identity_clients.client_id`
 * 的外键（cascade），所以这一下会**连同该应用已经发出去的一切一起带走** ——
 * 这正是它该有的行为，也正是它需要被拦在服务层的原因：它比「删一行配置」重得多。
 */
export async function deleteClient(id: string): Promise<void> {
  const current = await findClientRow(id);
  if (current.isSystem) systemLocked("本站自身的应用");

  await db.delete(identityClients).where(eq(identityClients.id, id));

  await recordEvent({
    type: "identity.clientDeleted",
    metadata: { clientId: current.clientId, name: current.name },
  });
}

/**
 * 轮换 secret。
 *
 * 新的明文**只返回这一次**；旧的摘要立刻失效（同一列被覆盖），所以旧 secret
 * 从这一刻起换不到令牌 —— 这是轮换的全部意义，也是它必须一次成功的原因：
 * 中间没有「两边都能用」的窗口。
 *
 * ⚠️ `public` 类型拒绝：它们本来就没有 secret（库里那条约束保证），
 * 给它们「轮换」出一个来会把类型改坏。
 */
export async function rotateClientSecret(
  id: string,
): Promise<{ clientSecret: string }> {
  const current = await findClientRow(id);

  if (current.clientType === "public") {
    invalidInput(
      "公开类型的应用不使用 secret。要加一个的话，请把应用类型改成机密。",
    );
  }

  const secret = randomToken(32);

  await db
    .update(identityClients)
    .set({ clientSecretHash: hashSecret(secret) })
    .where(eq(identityClients.id, id));

  /*
    轮换是可追责的动作：谁换的、什么时候。**但不记新旧摘要** —— 那两个值对追查
    没有用，而记下来只会平白多一份可以被翻出来的凭据材料。
  */
  await recordEvent({
    type: "identity.clientSecretRotated",
    metadata: { clientId: current.clientId },
  });

  return { clientSecret: secret };
}

/* -------------------------------------------------------------------------- */
/* 校验与内部                                                                  */
/* -------------------------------------------------------------------------- */

/**
 * 白名单域必须是 **origin**，不是域名。
 *
 * ⚠️ 这条不是洁癖：`oauth/redirect.ts` 的 `checkRedirectUri` 比的是
 * `parsed.origin`（`new URL(...).origin`）。站长要是按直觉填 `app.example.com`
 * （没有协议）或者 `https://app.example.com/callback`（带了路径），
 * **比较永远不会相等** —— 于是那个应用永远授权不了，而配置界面上看不出任何异常。
 *
 * 判据 `new URL(x).origin === x` 恰好说的就是「这是一个规范的 origin」：
 * 它同时挡掉了缺协议、带路径、带尾斜杠、带查询串这几种写法。
 */
function normalizeOrigins(values: readonly string[]): string[] {
  const origins: string[] = [];

  for (const value of values) {
    const trimmed = value.trim();
    if (trimmed.length === 0) continue;

    let origin: string;
    try {
      origin = new URL(trimmed).origin;
    } catch {
      invalidInput(`白名单域「${trimmed}」不是一个合法的地址。`);
    }

    if (origin !== trimmed) {
      invalidInput(
        `白名单域要填完整来源，且不带路径。应该写成「${origin}」而不是「${trimmed}」。`,
      );
    }

    if (!origins.includes(origin)) origins.push(origin);
  }

  if (origins.length === 0) {
    invalidInput("至少要填一个白名单域。");
  }

  return origins;
}

/**
 * 回调地址：必须是绝对 URL、http(s)、不带 `#`。
 *
 * ⚠️ 这几个判据**没有在这里重写一遍** —— 而是拿 `checkRedirectUri` 去问它自己：
 * 把这条地址同时当作「登记过的那个」传进去，于是精确匹配那一步必然通过，
 * 剩下的就只剩它那几条静态检查。这样规则只有一份，将来那边改了这里自动跟上；
 * 而重写一遍的话，两边迟早会对「什么算合法回调地址」给出不同答案。
 *
 * 白名单域传空数组是**刻意的**：那条检查要说的是「这条地址落在这个应用的域里吗」，
 * 而注册那一刻我们正是在**决定**这个域是什么，自比自没有意义。
 */
function normalizeRedirectUris(values: readonly string[]): string[] {
  const uris: string[] = [];

  for (const value of values) {
    const trimmed = value.trim();
    if (trimmed.length === 0) continue;

    const verdict = checkRedirectUri(trimmed, [trimmed], []);
    if (!verdict.ok) {
      invalidInput(`回调地址「${trimmed}」不可用：${verdict.description}`);
    }

    if (!uris.includes(trimmed)) uris.push(trimmed);
  }

  if (uris.length === 0) {
    invalidInput("至少要填一个回调地址。");
  }

  return uris;
}

/**
 * 允许的 scope：按**本站认识的那些**过滤。
 *
 * ⚠️ 不认识的一律**拒绝**，而不是悄悄丢掉。
 *
 * `scopes.ts` 里那条注释说得很清楚：scope 的语义由服务端代码决定，站长在后台
 * 编一个 `admin`，同意页会告诉用户「这个应用想要 admin 权限」，而没有任何代码
 * 检查它 —— 那是**空承诺**。所以登记时就不该让它进去。
 *
 * 静默丢掉更坏：接入方会以为自己登记上了，直到某次请求拿不到预期的字段才发现 ——
 * 而那时他们查的是自己的代码。拒掉则当场告诉他们哪个名字不对。
 */
function normalizeScopes(values: readonly string[]): string[] {
  const cleaned = values
    .map((value) => value.trim())
    .filter((value) => value.length > 0);

  const unknown = unknownScopeIds(cleaned);
  if (unknown.length > 0) {
    invalidInput(
      `本站无法识别以下权限：${unknown.join("、")}。可用权限：${knownScopeIds().join("、")}。`,
    );
  }

  return [...new Set(cleaned)];
}

async function assertClientIdFree(clientId: string): Promise<void> {
  const [existing] = await db
    .select({ id: identityClients.id })
    .from(identityClients)
    .where(eq(identityClients.clientId, clientId))
    .limit(1);

  // 先查一次给出能读懂的错误；唯一索引仍在，它是并发下的最后一道。
  if (existing) conflict(`App ID「${clientId}」已经被占用了。`);
}

/**
 * 整行 + 它所属产品的名字。没找到就抛 `not_found`。
 *
 * 产品名一起取回来，是因为 `updateClient` 的返回值里要它 —— 单独再查一次
 * 是第二次往返，而它本来就在同一条链上。
 */
type ClientRow = IdentityClient & { productName: string | null };

async function findClientRow(id: string): Promise<ClientRow> {
  const [row] = await db
    .select({ client: identityClients, productName: identityProducts.name })
    .from(identityClients)
    .leftJoin(
      identityProducts,
      eq(identityClients.productId, identityProducts.id),
    )
    .where(eq(identityClients.id, id))
    .limit(1);

  if (!row) notFound("此应用");

  /*
    用 leftJoin 而不是 innerJoin：产品行理论上不该缺（外键保证），
    但真缺的时候，「应用还在、产品没了」是一个**要看得到**的状态 ——
    innerJoin 会把它变成一个「找不到这个应用」的假象，而那会把站长引向
    完全错误的方向。
  */
  return { ...row.client, productName: row.productName ?? null };
}

async function findProductRow(productId: string) {
  const [row] = await db
    .select({ id: identityProducts.id, slug: identityProducts.slug, name: identityProducts.name })
    .from(identityProducts)
    .where(eq(identityProducts.id, productId))
    .limit(1);

  if (!row) notFound("此产品");
  return row;
}

async function countConsents(client: IdentityClient): Promise<number> {
  const [row] = await db
    .select({ total: count() })
    .from(identityConsents)
    .where(
      and(
        eq(identityConsents.clientId, client.clientId),
        isNull(identityConsents.revokedAt),
      ),
    );

  return row?.total ?? 0;
}

export async function getClientSecurityState(id: string): Promise<{
  clientType: "confidential" | "public";
  authorizationSecurityMode: AuthorizationSecurityMode;
  isSystem: boolean;
}> {
  const row = await findClientRow(id);
  return {
    clientType: row.clientType,
    authorizationSecurityMode: row.authorizationSecurityMode,
    isSystem: row.isSystem,
  };
}

function normalizeAuthorizationSecurityMode(
  raw: AuthorizationSecurityMode | undefined,
  clientType: "confidential" | "public",
): AuthorizationSecurityMode {
  const mode: AuthorizationSecurityMode = raw ?? "enhanced";
  if (mode !== "enhanced" && mode !== "standard") {
    invalidInput("授权安全模式仅支持 enhanced 或 standard。");
  }
  if (mode === "standard" && clientType === "public") {
    invalidInput(
      "公开类型的应用必须使用增强模式（强制 S256 PKCE），不允许启用常规模式。",
    );
  }
  return mode;
}

function normalizeClientWebhookUrl(
  raw: string | null | undefined,
): string | null {
  try {
    return validateWebhookUrl(raw);
  } catch (error) {
    invalidInput(
      error instanceof Error ? error.message : "Webhook 地址格式不合法。",
    );
  }
}

/**
 * 整行 → 界面视图。**显式挑字段**，尤其**不把 `clientSecretHash` 带出去** ——
 * 见文件头与 `shared.ts` 的约定：摘要不出这一层，界面只知道「有没有」。
 */
function toSummary(
  row: IdentityClient & { productName?: string | null },
  productName: string,
  activeConsentCount: number,
): ClientSummary {
  return {
    id: row.id,
    clientId: row.clientId,
    name: row.name,
    description: row.description,
    logoUrl: row.logoUrl,
    productId: row.productId,
    productName,
    allowedOrigins: [...row.allowedOrigins],
    redirectUris: [...row.redirectUris],
    allowedScopes: [...row.allowedScopes],
    webhookUrl: row.webhookUrl,
    webhookOnline: row.webhookOnline,
    webhookLastSyncedAt: row.webhookLastSyncedAt,
    webhookLastError: row.webhookLastError,
    clientType: row.clientType,
    authorizationSecurityMode: row.authorizationSecurityMode,
    status: row.status,
    isSystem: row.isSystem,
    hasSecret: row.clientSecretHash !== null,
    activeConsentCount,
    lastUsedAt: row.lastUsedAt,
    createdAt: row.createdAt,
  };
}
