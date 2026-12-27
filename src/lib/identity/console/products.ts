import "server-only";

import { count, desc, eq } from "drizzle-orm";

import { db } from "@/lib/db";
import { identityClients, identityProducts } from "@/lib/db/schema";
import { recordEvent } from "@/lib/services/security-events";

import { conflict, invalidInput, notFound, systemLocked } from "./shared";

/*
  产品 —— 站长的一个产品 = 一个命名空间，下挂若干应用。

  ══════════════════════════════════════════════════════════════════════════
  这一份是控制台服务层的**样板**，其余几份（clients / interkeys / consents…）
  照它的形状写。三件事值得照抄：

  1. 公开的类型**显式挑字段**，不把整行 `select()` 出去 —— 表加一列时，
     展开运算符会让它自动出现在界面上，而没有任何一行代码被改过。
  2. `is_system` 那一条永远排第一，且**改 / 删都要拒**（`systemLocked`）。
  3. 列表排序是**确定性**的（`createdAt desc, id`），否则翻页会重复或漏项。

  ⚠️ 与它配套的门面约定在 `./shared.ts`。
*/

export type ProductSummary = {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  logoUrl: string | null;
  status: "active" | "archived";
  /** 本站自身那个产品。**不可删**。 */
  isSystem: boolean;
  /** 它下面挂了几个应用 —— 界面上用来说明「删不掉的原因」。 */
  clientCount: number;
  createdAt: Date;
};

/** slug 的形状。URL 友好的稳定标识，会出现在接入方的配置里。 */
const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/**
 * 全部产品。
 *
 * ⚠️ 每个产品的 `clientCount` 用**一次分组查询**取回，而不是在循环里逐个 count ——
 * 后者是 N+1，产品少的时候看不出来，多起来就是几十次往返。
 */
export async function listProducts(): Promise<ProductSummary[]> {
  const [rows, counts] = await Promise.all([
    db
      .select({
        id: identityProducts.id,
        slug: identityProducts.slug,
        name: identityProducts.name,
        description: identityProducts.description,
        logoUrl: identityProducts.logoUrl,
        status: identityProducts.status,
        isSystem: identityProducts.isSystem,
        createdAt: identityProducts.createdAt,
      })
      .from(identityProducts)
      .orderBy(desc(identityProducts.createdAt), identityProducts.id),
    db
      .select({
        productId: identityClients.productId,
        total: count(),
      })
      .from(identityClients)
      .groupBy(identityClients.productId),
  ]);

  const clientCounts = new Map(counts.map((row) => [row.productId, row.total]));

  const summaries = rows.map((row) => ({
    ...row,
    clientCount: clientCounts.get(row.id) ?? 0,
  }));

  /*
    本站自身那个产品置顶。

    在**这里**排而不是在界面排：置顶是「它和别的不一样」这件事的表达，
    而它不该取决于哪一页把它渲染出来。界面上再排一次的话，将来多一个调用方
    就会多一处可能忘记。
  */
  return [
    ...summaries.filter((product) => product.isSystem),
    ...summaries.filter((product) => !product.isSystem),
  ];
}

export async function createProduct(input: {
  slug: string;
  name: string;
  description?: string | null;
  logoUrl?: string | null;
}): Promise<ProductSummary> {
  const slug = input.slug.trim().toLowerCase();
  const name = input.name.trim();

  if (!SLUG_PATTERN.test(slug)) {
    invalidInput(
      "标识只能用英文小写字母、数字与连字符，且不能以连字符开头或结尾。",
    );
  }
  if (name.length === 0) invalidInput("名称不能为空。");

  const [existing] = await db
    .select({ id: identityProducts.id })
    .from(identityProducts)
    .where(eq(identityProducts.slug, slug))
    .limit(1);

  /*
    先查一次给出**能读懂的错误**，而不是让数据库的唯一索引抛。
    唯一索引仍然要在（它是并发下的最后一道），但那句 `duplicate key value
    violates unique constraint` 不该是站长看到的东西。
  */
  if (existing) conflict(`标识「${slug}」已经被占用了。`);

  const [row] = await db
    .insert(identityProducts)
    .values({
      slug,
      name,
      description: input.description?.trim() || null,
      logoUrl: input.logoUrl?.trim() || null,
    })
    .returning();

  await recordProductEvent("identity.productCreated", row);

  return { ...toSummary(row), clientCount: 0 };
}

export async function updateProduct(
  id: string,
  input: Partial<{
    name: string;
    description: string | null;
    logoUrl: string | null;
    status: "active" | "archived";
  }>,
): Promise<ProductSummary> {
  const current = await findProduct(id);

  /*
    ⚠️ 改也要拦，不只是删。

    `is_system` 那个产品的名字与 slug 是自调用链路的一部分（回调地址、
    接入方配置都指着它），让它在后台被改名，等于悄悄改掉一个别处正在引用的标识。
    停用它更糟 —— 那会让本站自己的登录链路失效。
  */
  if (current.isSystem) systemLocked("本站自身的产品");

  const patch: Record<string, unknown> = {};

  if (input.name !== undefined) {
    const name = input.name.trim();
    if (name.length === 0) invalidInput("名称不能为空。");
    patch.name = name;
  }
  if (input.description !== undefined) {
    patch.description = input.description?.trim() || null;
  }
  if (input.logoUrl !== undefined) {
    patch.logoUrl = input.logoUrl?.trim() || null;
  }
  if (input.status !== undefined) patch.status = input.status;

  // 什么都没改就直接回去，但仍然要把 clientCount 带上 —— 返回形状与真正改过时
  // 一致，调用方不必区分「这次改了没有」。
  if (Object.keys(patch).length === 0) {
    return { ...toSummary(current), clientCount: await countClients(id) };
  }

  const [row] = await db
    .update(identityProducts)
    .set(patch)
    .where(eq(identityProducts.id, id))
    .returning();

  await recordProductEvent("identity.productUpdated", row);

  const clientCount = await countClients(id);
  return { ...toSummary(row), clientCount };
}

/**
 * 删除一个产品。
 *
 * ⚠️ **下面还挂着应用时必须拒绝。**
 *
 * `identity_clients.product_id` 是 `onDelete: cascade`，所以删产品会连带删掉它
 * 下面所有应用 —— 而应用一没，**它发出去的授权码、令牌、授权记录会一起走**
 * （迁移 `0025` 给那三列补上了指向 `identity_clients.client_id` 的外键之后，
 * 这条链才成立）。那是一种「点了一下删除、几百个用户的下一次请求突然失败」的
 * 后果，不该静默发生。
 *
 * 判据是 `clientCount > 0`，错误信息里说清还有几个 —— 「删不掉」而不说为什么，
 * 会让人以为界面坏了。
 */
export async function deleteProduct(id: string): Promise<void> {
  const current = await findProduct(id);

  if (current.isSystem) systemLocked("本站自身的产品");

  const clientCount = await countClients(id);
  if (clientCount > 0) {
    invalidInput(
      `此产品下仍有 ${clientCount} 个应用，请先删除或移走。`,
    );
  }

  await db.delete(identityProducts).where(eq(identityProducts.id, id));

  await recordProductEvent("identity.productDeleted", current);
}

/* -------------------------------------------------------------------------- */
/* 内部                                                                        */
/* -------------------------------------------------------------------------- */

async function findProduct(id: string) {
  const [row] = await db
    .select()
    .from(identityProducts)
    .where(eq(identityProducts.id, id))
    .limit(1);

  if (!row) notFound("此产品");
  return row;
}

async function countClients(productId: string): Promise<number> {
  const [row] = await db
    .select({ total: count() })
    .from(identityClients)
    .where(eq(identityClients.productId, productId));

  return row?.total ?? 0;
}

/** 整行 → 界面视图。**显式挑字段**，理由见文件头。 */
function toSummary(row: typeof identityProducts.$inferSelect): Omit<
  ProductSummary,
  "clientCount"
> {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    description: row.description,
    logoUrl: row.logoUrl,
    status: row.status,
    isSystem: row.isSystem,
    createdAt: row.createdAt,
  };
}

/**
 * 产品的增删改各记一条事件。
 *
 * `metadata` 放 `slug` + `name`：`slug` 唯一、事后能对上；`name` 是因为**人删东西
 * 之前会犹豫**，而日志里留下的正是那个能让人想起它是谁的名字。
 *
 * ⚠️ **不放 `clientCount`** —— 只有为 0 时产品才删得掉，所以它恒为 0。
 * 记一个已知恒为 0 的字段，只会让以后读日志的人去猜「是不是记漏了」。
 *
 * ⚠️ 事件类型必须先登记在 `lib/security/event-types.ts`。没登记时 `recordEvent()`
 * 会 `console.warn` 之后返回 `false` —— **什么都没写，但调用方看起来像是写了**。
 * 那正是坑清单第 15 条（只写不挂的缓存标签）的同一个形状：一个看起来在工作、
 * 实际什么都没做的东西，比明摆着的缺口坏得多。
 */
async function recordProductEvent(
  type:
    | "identity.productCreated"
    | "identity.productUpdated"
    | "identity.productDeleted",
  row: typeof identityProducts.$inferSelect,
): Promise<void> {
  await recordEvent({
    type,
    metadata: { slug: row.slug, name: row.name },
  });
}
