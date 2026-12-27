import "server-only";

import { asc, eq } from "drizzle-orm";

import { db } from "@/lib/db";
import { categories, type Category } from "@/lib/db/schema";
import { isPgError, violatedConstraint } from "@/lib/errors";
import { rehomeOrphanArticles } from "@/lib/services/article-placement";
import {
  MAX_CATEGORY_DEPTH,
  categoryInputSchema,
  suggestCategorySlug,
  type CategoryInput,
} from "@/lib/validation/categories";
import { withNumericSuffix } from "@/lib/validation/articles";

/**
 * 文章分类的数据访问。
 *
 * ── 树是在内存里拼的 ────────────────────────────────────────────────────
 * 分类的量级是几十到几百，一次全读出来在内存里拼树，比递归 CTE 或物化路径都简单，而
 * 且顺带让「深度」「子树高度」「有没有环」这些判断全都能用纯函数写出来 —— 那几个才是
 * 这里真正容易出错的地方，能用普通循环表达就不该交给 SQL。
 */

/* -------------------------------------------------------------------------- */
/* 读取                                                                        */
/* -------------------------------------------------------------------------- */

/** 按 slug 取一个分类。不存在时是 null。 */
export async function getCategoryBySlug(slug: string): Promise<Category | null> {
  const [row] = await db
    .select()
    .from(categories)
    .where(eq(categories.slug, slug))
    .limit(1);

  return row ?? null;
}

/** 全部分类，按「同级内 sort_order，再按名称」排。 */
export async function listCategories(): Promise<Category[]> {
  return db
    .select()
    .from(categories)
    .orderBy(asc(categories.sortOrder), asc(categories.name));
}

export type CategoryNode = Category & {
  /** 顶层为 0。界面按它缩进。 */
  depth: number;
  /** 直接子分类的数量，不含更深的后代。 */
  childCount: number;
};

/**
 * 把一张平铺的分类表展平成一维的树序列：父分类在前，紧跟它的整棵子树。
 *
 * 刻意返回数组而不是嵌套结构。调用方几乎都是「渲染成一张带缩进的表格」，而嵌套结构
 * 到了 JSX 里还是得被递归展平一次 —— 不如在这里就展平，并且在同一个地方把 `depth`
 * 算好。`childCount` 也是顺手带的：它来自同一份分组结果，单独再数一遍毫无理由。
 *
 * 父链断掉的节点（`parentId` 指向一个不存在的分类）按顶层处理。理论上不该发生 ——
 * 外键挡着 —— 但 `set null` 与手工改库都可能造出中间态，而让它消失比让它降级为顶层
 * 糟糕得多。
 */
export function flattenCategoryTree(
  rows: readonly Category[],
): CategoryNode[] {
  const childrenOf = new Map<string | null, Category[]>();

  for (const row of rows) {
    // 指向一个不在表里的父级 → 视为顶层。
    const parentId =
      row.parentId !== null && rows.some((r) => r.id === row.parentId)
        ? row.parentId
        : null;
    const bucket = childrenOf.get(parentId);
    if (bucket) bucket.push(row);
    else childrenOf.set(parentId, [row]);
  }

  const nodes: CategoryNode[] = [];

  const walk = (parentId: string | null, depth: number) => {
    for (const row of childrenOf.get(parentId) ?? []) {
      nodes.push({
        ...row,
        depth,
        childCount: (childrenOf.get(row.id) ?? []).length,
      });
      walk(row.id, depth + 1);
    }
  };

  walk(null, 0);
  return nodes;
}

/** 展平后的分类树，供后台的列表与下拉框使用。 */
export async function getCategoryTree(): Promise<CategoryNode[]> {
  return flattenCategoryTree(await listCategories());
}

/* -------------------------------------------------------------------------- */
/* 纯函数：深度、子树高度与环                                                   */
/* -------------------------------------------------------------------------- */

/** `id → 深度`。顶层为 0；父链断掉的按 0 算，与 `flattenCategoryTree` 保持一致。 */
function depthsOf(rows: readonly Category[]): Map<string, number> {
  const byId = new Map(rows.map((row) => [row.id, row]));
  const depths = new Map<string, number>();

  for (const row of rows) {
    let depth = 0;
    let cursor = row.parentId;
    const seen = new Set<string>([row.id]);

    while (cursor !== null) {
      const parent = byId.get(cursor);
      // 父级不存在，或者父链绕回自己 —— 都不是合法的树，按顶层处理并停下。
      if (!parent || seen.has(cursor)) break;
      seen.add(cursor);
      depth += 1;
      cursor = parent.parentId;
    }

    depths.set(row.id, depth);
  }

  return depths;
}

/** `id → 子树的最大层数`。叶子为 0。 */
function heightsOf(rows: readonly Category[]): Map<string, number> {
  const childrenOf = new Map<string, string[]>();
  for (const row of rows) {
    if (row.parentId === null) continue;
    const bucket = childrenOf.get(row.parentId);
    if (bucket) bucket.push(row.id);
    else childrenOf.set(row.parentId, [row.id]);
  }

  const heights = new Map<string, number>();

  const measure = (id: string, guard: Set<string>): number => {
    const cached = heights.get(id);
    if (cached !== undefined) return cached;
    // 已经在自己这条链上出现过 —— 有环，不再往下走。
    if (guard.has(id)) return 0;

    guard.add(id);
    let best = 0;
    for (const child of childrenOf.get(id) ?? []) {
      best = Math.max(best, 1 + measure(child, guard));
    }
    guard.delete(id);

    heights.set(id, best);
    return best;
  };

  for (const row of rows) measure(row.id, new Set());
  return heights;
}

/**
 * 把 `id` 挂到 `parentId` 之下会不会成环。
 *
 * 从**目标父级**往上走祖先链，撞见 `id` 就说明要挂进去的那棵树里有自己。数据库只挡得住
 * 「自己是自己的父级」那一种（`categories_not_self_parent`），更长的环只能在这里挡。
 *
 * `id` 为 null 表示正在新建一个还不存在的分类 —— 那种情况不可能成环。
 */
function wouldCycle(
  rows: readonly Category[],
  id: string | null,
  parentId: string | null,
): boolean {
  if (id === null || parentId === null) return false;

  const byId = new Map(rows.map((row) => [row.id, row]));
  const seen = new Set<string>();
  let cursor: string | null = parentId;

  while (cursor !== null) {
    if (cursor === id) return true;
    // 祖先链本身已经成环（库里有脏数据）。保守拒绝，而不是跟着绕。
    if (seen.has(cursor)) return true;
    seen.add(cursor);
    cursor = byId.get(cursor)?.parentId ?? null;
  }

  return false;
}

/* -------------------------------------------------------------------------- */
/* 写入                                                                        */
/* -------------------------------------------------------------------------- */

/** 在已有 slug 中找一个没被占用的，必要时加数字后缀。 */
function freeSlug(rows: readonly Category[], desired: string): string {
  const taken = new Set(rows.map((row) => row.slug));
  if (!taken.has(desired)) return desired;

  // 上限只是防御性的：真有几百个同名分类时宁可失败，也不要转上几万次。
  for (let n = 2; n < 1000; n += 1) {
    const candidate = withNumericSuffix(desired, n);
    if (!taken.has(candidate)) return candidate;
  }

  return `${desired}-${Date.now()}`;
}

type Failure = { ok: false; message: string };

/**
 * 把一份已经过 schema 的输入落到树上之前，两类跨行的检查。
 *
 * 单独一个函数是因为新建与编辑都要过这两关，而两处的报错文案必须一致 —— 分成两份写，
 * 迟早会出现「新建时说 A、编辑时说 B」的偏差。
 */
function checkPlacement(
  rows: readonly Category[],
  id: string | null,
  parentId: string | null,
): Failure | null {
  if (parentId !== null && !rows.some((row) => row.id === parentId)) {
    return { ok: false, message: "选中的父分类不存在，可能已被删除。" };
  }

  if (wouldCycle(rows, id, parentId)) {
    return {
      ok: false,
      message: "不能将分类置于其自身的子分类之下。",
    };
  }

  const depths = depthsOf(rows);
  const heights = heightsOf(rows);

  const parentDepth = parentId === null ? -1 : (depths.get(parentId) ?? 0);
  // 新节点自身的深度 = 父级深度 + 1；它下面还带着整棵子树，最深的那一层也不能超限。
  const deepest = parentDepth + 1 + (id === null ? 0 : (heights.get(id) ?? 0));

  if (deepest > MAX_CATEGORY_DEPTH) {
    return {
      ok: false,
      message: `分类最多嵌套 ${MAX_CATEGORY_DEPTH + 1} 层，此位置将使其下属分类超出上限。`,
    };
  }

  return null;
}

/** 新建一个分类。slug 留空时按分类名推，中文名退化成 `category-<时间戳>`。 */
export async function createCategory(
  input: unknown,
): Promise<
  { ok: true; category: Category } | { ok: false; message: string }
> {
  const parsed = categoryInputSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, message: firstIssue(parsed.error) };
  }

  const data: CategoryInput = parsed.data;
  const rows = await listCategories();

  const placement = checkPlacement(rows, null, data.parentId);
  if (placement) return placement;

  const desired =
    data.slug !== "" ? data.slug : suggestCategorySlug(data.name, Date.now());

  try {
    const [row] = await db
      .insert(categories)
      .values({
        name: data.name,
        slug: freeSlug(rows, desired),
        description: data.description,
        parentId: data.parentId,
      })
      .returning();

    return { ok: true, category: row };
  } catch (error) {
    return { ok: false, message: describeWriteError(error) };
  }
}

/** 编辑一个分类。改父级时会检查环与深度。 */
export async function updateCategory(
  id: string,
  input: unknown,
): Promise<
  { ok: true; category: Category } | { ok: false; message: string }
> {
  const parsed = categoryInputSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, message: firstIssue(parsed.error) };
  }

  const data: CategoryInput = parsed.data;
  const rows = await listCategories();

  if (!rows.some((row) => row.id === id)) {
    return { ok: false, message: "此分类不存在，可能已被删除。" };
  }

  const placement = checkPlacement(rows, id, data.parentId);
  if (placement) return placement;

  /*
    slug 留空表示「没改过它」—— 编辑时不填不该把已有的 slug 抹掉再重推一次，那会让
    一个已经被外部链接引用的地址在无声无息中变掉。
  */
  const desired =
    data.slug !== "" ? data.slug : (rows.find((row) => row.id === id)?.slug ?? id);

  try {
    const [row] = await db
      .update(categories)
      .set({
        name: data.name,
        // 排除自己之后再看撞不撞车，否则「自己不填、自己占着」会被判成冲突。
        slug: freeSlug(
          rows.filter((candidate) => candidate.id !== id),
          desired,
        ),
        description: data.description,
        parentId: data.parentId,
      })
      .where(eq(categories.id, id))
      .returning();

    return { ok: true, category: row };
  } catch (error) {
    return { ok: false, message: describeWriteError(error) };
  }
}

/**
 * 删除一个分类。
 *
 * 它的子分类会被数据库**提升为顶层**（外键是 `on delete set null`），文章与它的关联
 * 行随 `cascade` 消失，但文章本身不受影响 —— 这正是需求里那句「在文章编辑器移除文章
 * 分类，不影响分类本身被移除」的另一面：两边谁都不连累谁。
 *
 * ── 但「文章不受影响」不等于「文章还有分类」 ──────────────────────────────
 * 只挂在这一个分类下的文章，`cascade` 之后会失去**全部**归属 —— 它第二次变成孤儿。
 * 所以删除要在同一个事务里补一次兜底，否则按分类浏览时那些文章会凭空消失。
 *
 * ── 系统分类不可删除 ────────────────────────────────────────────────────
 * 它是那条兜底的落点。删掉它，兜底就无处可落，而那批文章不会报错、只会静静地没有
 * 入口。界面上的菜单项已经不渲染「删除」了，这里是第二道防线 —— 界面的隐藏只是礼貌，
 * 请求照样能发到服务端。
 */
export async function deleteCategory(
  id: string,
): Promise<{ ok: true; id: string } | { ok: false; message: string }> {
  const [target] = await db
    .select({ isSystem: categories.isSystem })
    .from(categories)
    .where(eq(categories.id, id))
    .limit(1);

  if (!target) {
    return { ok: false, message: "此分类不存在，可能已被删除。" };
  }

  if (target.isSystem) {
    return { ok: false, message: "系统分类不可删除。" };
  }

  await db.transaction(async (tx) => {
    await tx.delete(categories).where(eq(categories.id, id));
    // 上一条语句的 cascade 刚摘掉了归属，这里把失去全部归属的文章接回默认分类。
    await rehomeOrphanArticles(tx);
  });

  return { ok: true, id };
}

/* -------------------------------------------------------------------------- */
/* 辅助                                                                        */
/* -------------------------------------------------------------------------- */

/** 取第一条校验错误。分类的表单很小，逐字段标红不如一句话说清楚。 */
function firstIssue(error: { issues: readonly { message: string }[] }): string {
  return error.issues[0]?.message ?? "提交的内容有误。";
}

/**
 * 把数据库报的错翻译成一句人话。
 *
 * slug 的唯一索引是最后一道防线 —— 上面已经查过一次重，但两个管理员同时提交时，
 * 两次查询都会说「没占用」。那种情况下数据库会拒绝，而这里要把它变回一句能读的提示，
 * 而不是一个 500。
 */
function describeWriteError(error: unknown): string {
  if (isPgError(error)) {
    const constraint = violatedConstraint(error);
    if (constraint === "categories_slug_unique") {
      return "此链接标识已被其他分类占用，请更换。";
    }
    if (constraint === "categories_name_not_blank") {
      return "分类名不能为空。";
    }
  }

  console.error("[categories] 写入失败:", error);
  return "保存分类时出错，请重试。";
}
