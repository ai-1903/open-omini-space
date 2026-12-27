import "server-only";

import { and, count, desc, eq, gt, inArray, isNull } from "drizzle-orm";

import { db } from "@/lib/db";
import { identityClients, identityTokens } from "@/lib/db/schema";
import { findIdentityById } from "@/lib/identity/directory";
import { isTokenUsable, revokeToken } from "@/lib/identity/tokens";
import { recordEvent } from "@/lib/services/security-events";

import {
  invalidInput,
  normalizePaging,
  notFound,
  trimmedOrNull,
  type Paged,
  type PageInput,
} from "./shared";

/*
  会话与设备 —— 一个令牌一行。

  ══════════════════════════════════════════════════════════════════════════
  为什么这一页列的是**令牌**，而不是「设备」
  ══════════════════════════════════════════════════════════════════════════
  站主要的是「已登录的设备与远端活跃会话」。站内没有一张 devices 表，能回答这个
  问题的只有 `identity_tokens` —— 一个会话在这里是「某人在某应用上的一个令牌」，
  三条（access / refresh / id）各自一行。

  ⚠️ 一个直接后果：**撤销一行不等于退出那个设备。** refresh 那一行才是长期凭据，
  只撤 access 的话，几分钟后那个应用会拿 refresh 换一个新的出来，看起来像「撤销
  没生效」。所以界面上要三行一起撤（或在撤销时提示），但**服务层不做这个合并** ——
  「会话」的边界是产品的判据，不是一个数据层能替站主决定的。这里如实返回 `kind`，
  把选择权留给界面。
*/

export type IdentitySession = {
  id: string;
  /** `access` / `refresh` / `id`。见文件头：撤销的粒度就是这一行。 */
  kind: "access" | "refresh" | "id";
  clientId: string;
  /** 查不到给 `null`，**不丢行** —— 见 `listIdentitySessions` 里的说明。 */
  clientName: string | null;
  userId: string;
  userLabel: string;
  scopes: string[];
  expiresAt: Date;
  revokedAt: Date | null;
  revokedReason: string | null;
  /**
   * 这个令牌**现在**能不能用 —— 没被撤销、且没过期。
   *
   * 由服务层算，不交给界面：判据来自 `tokens.ts` 的 `isTokenUsable`，而那是 OIDC
   * 端点判「放不放行」用的**同一个函数**。界面上照 `expiresAt` 自己比一次时间的话，
   * 两处判据迟早会分叉，而分叉的表现是「后台说有效、接口却拒绝」。
   *
   * 顺带也解决了 React 的那条纯度规则：组件在渲染期不能读时钟
   * （`react-hooks/purity` 会拦 `Date.now()`），而服务层读是正当的。
   */
  active: boolean;
  /** 设备 / 网段摘要。**不会有令牌本身**，见 `safeMetadata`。 */
  metadata: Record<string, unknown> | null;
  createdAt: Date;
};

/**
 * `metadata` 里可能混进的令牌字段。
 *
 * ⚠️ 用**精确键名**而不是「键名里含 token」—— 后者会把 `tokenKind`、`grant_type`
 * 这类正当字段一起吃掉，而那种「字段莫名不见了」比多显示一个字段更难查。
 *
 * ⚠️ 这是**一道窄的兜底，不是保证**。真正的保证在 schema 那一层：令牌只存哈希，
 * 明文从不入库（`identity_tokens.token_hash`）。这里防的是「将来某次写入顺手把
 * 明文塞进了 metadata」那一种，而在它发生之前没人知道会用什么键名 —— 所以清单
 * 只能收常见的几个，发现新的往上加。
 */
const TOKEN_LIKE_KEYS = new Set([
  "token",
  "accessToken",
  "access_token",
  "refreshToken",
  "refresh_token",
  "idToken",
  "id_token",
  "tokenHash",
  "token_hash",
  "secret",
  "clientSecret",
  "client_secret",
]);

function safeMetadata(
  value: Record<string, unknown> | null,
): Record<string, unknown> | null {
  if (value === null) return null;

  const kept: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (TOKEN_LIKE_KEYS.has(key)) continue;
    kept[key] = entry;
  }

  return kept;
}

/**
 * 会话列表。
 *
 * ⚠️ `clientName` 查不到时给 `null` 而**不丢行**。应用删掉之后，`0025` 那条外键
 * 会把它的令牌一起带走 —— 所以正常的库里不该出现这种行；真出现了，那恰恰是站长
 * 最需要看见的（一个已经不在的应用仍然握着有效令牌）。丢掉它等于把问题藏起来。
 */
export async function listIdentitySessions(
  input: PageInput & {
    /**
     * 只留**当前可用**的那些。
     *
     * ⚠️ 判据是「没被撤销」**且**「没过期」两条，与上面那个 `active` 字段同一个含义。
     * 只写 `isNull(revokedAt)` 是不够的：过期但没被撤销的令牌在访问令牌里是绝大多数
     * （access 通常一小时就过期），于是「只看有效会话」会返回一屏 `active: false` 的
     * 行 —— 一个自相矛盾的筛选。
     */
    onlyActive?: boolean;
    clientId?: string;
  } = {},
): Promise<Paged<IdentitySession>> {
  const { limit, offset } = normalizePaging(input);

  const conditions = [];
  if (input.onlyActive) {
    conditions.push(isNull(identityTokens.revokedAt));
    conditions.push(gt(identityTokens.expiresAt, new Date()));
  }
  if (input.clientId) {
    conditions.push(eq(identityTokens.clientId, input.clientId));
  }
  const where = conditions.length > 0 ? and(...conditions) : undefined;

  const [rows, totals] = await Promise.all([
    db
      .select({
        id: identityTokens.id,
        kind: identityTokens.kind,
        clientId: identityTokens.clientId,
        userId: identityTokens.userId,
        scopes: identityTokens.scopes,
        expiresAt: identityTokens.expiresAt,
        revokedAt: identityTokens.revokedAt,
        revokedReason: identityTokens.revokedReason,
        metadata: identityTokens.metadata,
        createdAt: identityTokens.createdAt,
      })
      .from(identityTokens)
      .where(where)
      .orderBy(desc(identityTokens.createdAt), identityTokens.id)
      .limit(limit)
      .offset(offset),
    db.select({ total: count() }).from(identityTokens).where(where),
  ]);

  const labels = await userLabels(rows.map((row) => row.userId));
  const clientNames = await clientNamesFor(rows.map((row) => row.clientId));

  return {
    items: rows.map((row) => ({
      ...row,
      scopes: row.scopes ?? [],
      clientName: clientNames.get(row.clientId) ?? null,
      userLabel: labels.get(row.userId) ?? row.userId,
      active: isTokenUsable(row),
      metadata: safeMetadata(row.metadata),
    })),
    total: totals[0]?.total ?? 0,
  };
}

/** 🔒 撤销一个会话：写理由、记事件。撤销后该令牌**立刻**不可用（`isTokenUsable`）。 */
export async function revokeSession(id: string, reason: string): Promise<void> {
  const trimmed = trimmedOrNull(reason);
  if (trimmed === null) invalidInput("撤销理由不能为空。");

  const [row] = await db
    .select({
      id: identityTokens.id,
      tokenHash: identityTokens.tokenHash,
      kind: identityTokens.kind,
      clientId: identityTokens.clientId,
      userId: identityTokens.userId,
      revokedAt: identityTokens.revokedAt,
    })
    .from(identityTokens)
    .where(eq(identityTokens.id, id))
    .limit(1);

  if (!row) notFound("此会话");

  /*
    已经撤销过的：直接返回，**不覆盖最初的理由**。

    与 `tokens.ts` 的 `revokeToken` 同一条取舍 —— 「为什么撤销」要留下的是**第一次**
    那个答案。第二次点进来的理由（或者一个重试）把它改掉，等于把线索擦掉。
  */
  if (row.revokedAt !== null) return;

  /*
    走 `lib/identity/tokens.ts` 的 `revokeToken`，而不是在 console 下自己写一条
    UPDATE。两条不变量写在那边，而且有一条数据库约束兜底：

      · `revokedAt` 与 `revokedReason` 必须**同时**写
        （`identity_tokens_revocation_consistent` 会拦下只写一个的调用）
      · 已经撤销过的不重复写

    第二份实现迟早会与它分叉，而分叉的表现是「有的撤销没有理由」。
  */
  await revokeToken(row.tokenHash, trimmed);

  /*
    `userId` 记的是**被撤销的那个令牌的属主**，不是操作者。

    这一列是风险评分的三信号之一，而 `identity.tokenRevoked` 的 `kind` 是
    `neutral`、`weight` 为 0（见 `event-types.ts`），所以它给那个人的分数加零 ——
    但「这个人名下最近有一条撤销」这件事，事后在用户的时间线上看得到，那是有用的。
  */
  await recordEvent({
    type: "identity.tokenRevoked",
    userId: row.userId,
    metadata: { clientId: row.clientId, kind: row.kind, via: "console" },
  });
}

/* -------------------------------------------------------------------------- */
/* 内部                                                                        */
/* -------------------------------------------------------------------------- */

/**
 * 一批 userId → 界面上的称呼。
 *
 * ⚠️ 这是一个 **N+1**，写在这里而不是藏在别处，是因为它没有更好的形状：
 * `directory.ts` 是读「人」的唯一出口，而它目前只有按 id 单个取的函数。
 * 按本站的量级（一页最多 200 行，去重之后就是站上的用户数）它是够的。
 *
 * **串行**而不是 `Promise.all`：连接池只有 10 条（见坑 1），一次压上几十条查询会
 * 让别的请求排在后面 —— 为了一个后台页面的一屏，那不值得。
 *
 * 👉 真要收口，是给 `directory.ts` 加一个「按一组 id 批量投影」的出口，不是在这里
 * 自己写 users 表的 SQL（`check:identity` 会当场拦下那种写法）。
 */
async function userLabels(
  ids: readonly string[],
): Promise<Map<string, string>> {
  const labels = new Map<string, string>();

  for (const id of new Set(ids)) {
    const profile = await findIdentityById(id);
    // 取不到就退回 uuid：`identity_tokens.user_id` 是 cascade，人不该先于令牌消失，
    // 所以这条路走不到 —— 真走到了，一个 uuid 比一个编出来的名字诚实。
    labels.set(id, profile ? profile.nickname || profile.username : id);
  }

  return labels;
}

/** 一批 clientId → 应用名。一条查询，不是 N+1。 */
async function clientNamesFor(
  ids: readonly string[],
): Promise<Map<string, string>> {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return new Map();

  const rows = await db
    .select({ clientId: identityClients.clientId, name: identityClients.name })
    .from(identityClients)
    .where(inArray(identityClients.clientId, unique));

  return new Map(rows.map((row) => [row.clientId, row.name]));
}
