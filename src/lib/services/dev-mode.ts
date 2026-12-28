import "server-only";

import { desc } from "drizzle-orm";

import { db } from "@/lib/db";
import { devSnapshot, siteSettings, type SiteSetting } from "@/lib/db/schema";
import { fail, ok, type ActionResult } from "@/lib/errors";
import { getOrSet, invalidateTag } from "@/lib/cache/store";
import { COMMITTED_TAG, SETTINGS_TAG } from "@/lib/cache/tags";
import {
  lockHomepageWrites,
  readWorkingHomepage,
  syncHomepageSelection,
  type ReleasedHomepageInfo,
} from "@/lib/services/homepage";

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

/**
 * 开发模式的快照。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  模型：快照在，就是在开发模式
 * ══════════════════════════════════════════════════════════════════════════
 * 没有单独的「开发模式开着吗」这样一个判据 —— `dev_snapshot` 里有没有行就是答案。
 * 两个来源描述同一件事的话，它们迟早会不一致（快照丢了、标志还立着），而这种不一致
 * 的表现是「前台莫名其妙停在一个旧版本上」。
 *
 * 这条不是说说而已：曾经确实存在一个 `devMode.enabled` 设置，而它在应用 / 放弃
 * 删掉快照时不会跟着改回去 —— 于是它说「开着」、实际已经关了，且因为没人读它，这个
 * 假象永远不会被发现。它已经删掉了。开关的**位置**也由快照决定。
 *
 * ── 四件事 ──────────────────────────────────────────────────────────────
 *   `enterDevMode()`    开工副本。把当前 `site_settings` 整体存一份。
 *   `getCommittedSettings()`  读已发布的版本。前台与其他人看到的就是它。
 *   `applyDevMode()`    应用。删掉快照 —— 于是所有人读的都是工作副本。
 *   `discardDevMode()`  放弃。把工作副本恢复成快照的内容，再删掉快照。
 *
 * ── 「应用」与「放弃」的关系 ─────────────────────────────────────────────
 * 两者都以「删掉快照」结束，差别只在删之前做不做那一步还原。这不是对称性上的巧合，
 * 而是这个模型的含义：快照就是「已发布的版本」，删掉它意味着工作副本成为唯一版本。
 * 想在删之前保住已发布版本，就只能先把工作副本倒回去。
 */

/** 快照行。`rows` 是 `site_settings` 的整表副本。 */
type SnapshotRow = {
  id: string;
  rows: SiteSetting[];
  createdBy: string | null;
  createdAt: Date;
};

/** 当前是否有快照 —— 也就是是否处于开发模式。 */
export async function isDevModeActive(reader: Transaction | typeof db = db): Promise<boolean> {
  const [row] = await reader
    .select({ id: devSnapshot.id })
    .from(devSnapshot)
    .limit(1);

  return row !== undefined;
}

/**
 * 进入开发模式：把当前设置整体存一份。
 *
 * 幂等。已经开着的时候再调一次**不会**重新拍一张 —— 那会把工作副本里已经做过的
 * 改动当成committed 版本固定下来，等于偷偷应用了一次。重复打开是误操作，这里什么
 * 都不做才是对的。
 */
export async function enterDevMode(
  actor: string | null,
): Promise<ActionResult<{ created: boolean }>> {
  const result = await db.transaction(async (tx) => {
    await lockHomepageWrites(tx);
    if (await isDevModeActive(tx)) return ok({ created: false });

    const rows = await tx.select().from(siteSettings);
    await tx.insert(devSnapshot).values({ rows, createdBy: actor });
    return ok({ created: true });
  });
  invalidateTag(COMMITTED_TAG);
  return result;
}

/** 当前的快照行，没有就是 null。 */
async function getSnapshotRow(reader: Transaction | typeof db = db): Promise<SnapshotRow | null> {
  const [row] = await reader
    .select()
    .from(devSnapshot)
    .orderBy(desc(devSnapshot.createdAt))
    .limit(1);

  if (!row) return null;

  return {
    id: row.id,
    rows: (row.rows as unknown as SiteSetting[] | null) ?? [],
    createdBy: row.createdBy,
    createdAt: row.createdAt,
  };
}

/**
 * committed 版本的设置。
 *
 * 没有快照时返回 `null`，调用方据此走原本的读库路径 —— 用 `null` 而不是「返回当前
 * 设置」，是为了让调用方**必须**显式写一句 `?? 原路径`，而不是误以为这个函数总是能
 * 给出答案。
 */
/*
  快照读取的 TTL。与配置读取同理：取小值，一致性靠下面几处失效。

  `null` 也会被缓存（「当前无快照」是一个合法的答案）。因此开启开发模式、应用、
  放弃三处都必须失效，否则缓存下来的一句「无快照」会让人继续读工作副本。
*/
const COMMITTED_TTL_SECONDS = 30;

export async function getCommittedSettings(tx?: Transaction): Promise<SiteSetting[] | null> {
  if (tx) return (await getSnapshotRow(tx))?.rows ?? null;
  return getOrSet(
    "settings:committed",
    { ttlSeconds: COMMITTED_TTL_SECONDS, tags: [COMMITTED_TAG] },
    async () => {
      const snapshot = await getSnapshotRow();
      return snapshot ? snapshot.rows : null;
    },
  );
}

/**
 * 应用并退出开发模式。
 *
 * 一个动作两件事，因为它们**是**同一件事：删掉快照，工作副本就成了所有人的当前版本。
 * 分开成「应用」和「关闭」两个函数的话，中间会出现一个「已经应用了但还开着」的状态
 * —— 那时前台读的是刚被删掉的快照（即工作副本），和关闭之后完全一样，于是那个状态
 * 没有任何可观察的差异，只是一个会让日志难读的中间态。
 *
 * 返回值里带上改动项数：那正是「按下这个按钮做了什么」的唯一反馈。
 */
export async function applyDevMode(): Promise<ActionResult<{
  applied: true;
  changed: number;
  releasedPage: ReleasedHomepageInfo | null;
}>> {
  const result = await db.transaction(async (tx) => {
    await lockHomepageWrites(tx);
    const snapshot = await getSnapshotRow(tx);
    if (!snapshot) return fail("NOT_FOUND", "当前未处于开发模式。");

    const changed = await countChanges(snapshot.rows, tx);
    const config = await readWorkingHomepage(tx);
    const synced = await syncHomepageSelection(tx, config);
    if (!synced.ok) return synced;

    await tx.delete(devSnapshot);
    return ok({ applied: true as const, changed, releasedPage: synced.data.releasedPage });
  });
  if (result.ok) {
    invalidateTag(COMMITTED_TAG);
    invalidateTag(SETTINGS_TAG);
  }
  return result;
}

/**
 * 快照与工作副本之间有多少项不同。
 *
 * ── 比较的是内容，不是 `updatedAt` ──────────────────────────────────────
 * 时间戳看着更省事，但它会把「改了又改回来」算成一次改动，而站主按下应用之后看到的
 * 是「3 项已应用」，实际什么也没变。比内容慢一点，但说的是实话。
 *
 * ── 为什么只数「新增 / 修改 / 删除」的总数 ──────────────────────────────
 * 这个是给 Toast 用的，一句话说清「有多少项变了」就够了。要列出具体是哪些项，得在
 * 快照里额外记一份差异 —— 那是一件独立的事，等真有人需要再看。
 */
async function countChanges(
  snapshotRows: SiteSetting[],
  reader: Transaction | typeof db = db,
): Promise<number> {
  const current = await reader.select().from(siteSettings);

  const before = new Map(snapshotRows.map((row) => [row.key, row]));
  const after = new Map(current.map((row) => [row.key, row]));

  let changed = 0;

  for (const [key, row] of after) {
    const previous = before.get(key);
    if (!previous) {
      changed += 1;
      continue;
    }
    if (!sameSetting(previous, row)) changed += 1;
  }

  for (const key of before.keys()) {
    if (!after.has(key)) changed += 1;
  }

  return changed;
}

/**
 * 两行设置的内容是否一致。
 *
 * 只比**内容**，不比 `updatedAt` / `createdAt` / `id`：后三者是记账，不是配置。一次
 * 保存即使值没变也会刷新 `updatedAt`，拿它当判据会把空保存算成改动。
 */
function sameSetting(a: SiteSetting, b: SiteSetting): boolean {
  return (
    a.key === b.key &&
    a.domain === b.domain &&
    a.category === b.category &&
    a.valueType === b.valueType &&
    a.owner === b.owner &&
    a.exposure === b.exposure &&
    (a.description ?? null) === (b.description ?? null) &&
    JSON.stringify(a.value) === JSON.stringify(b.value)
  );
}

/**
 * 放弃：把工作副本恢复成快照的内容，再删掉快照。
 *
 * ── 为什么是「清空再写回」而不是逐行比对 ────────────────────────────────
 * 逐行比对要处理三种情况：改过的、新增的、删掉的。而「清空再写回」把三种一次做完 ——
 * 快照本来就是整表的副本，把它整个写回去就是它的定义。
 *
 * 代价是这次写入期间表是空的。整个操作包在一个事务里，所以外面看到的要么是原样、
 * 要么是还原后的样子，不存在中间那一刻。这张表在几百行量级，事务短得不值得为它做更
 * 精细的活儿。
 *
 * ── 主键一并还原 ────────────────────────────────────────────────────────
 * 快照连 `id` 一起存了，所以写回去的行拿回的是原来那些主键。这在别处无所谓，但任何
 * 在这期间被别处引用的行（例如某张表里存着一个 setting id）不会因为一次放弃而指向
 * 一个不存在的 id。
 */
export async function discardDevMode(): Promise<ActionResult<{ changed: number }>> {
  const result = await db.transaction(async (tx) => {
    await lockHomepageWrites(tx);
    const snapshot = await getSnapshotRow(tx);
    if (!snapshot) return fail("NOT_FOUND", "当前未处于开发模式。");

    const changed = await countChanges(snapshot.rows, tx);
    const rows = snapshot.rows.map(toInsertable);
    await tx.delete(siteSettings);
    if (rows.length > 0) await tx.insert(siteSettings).values(rows);
    await tx.delete(devSnapshot);
    return ok({ changed });
  });
  if (result.ok) {
    invalidateTag(COMMITTED_TAG);
    invalidateTag(SETTINGS_TAG);
  }
  return result;
}

/**
 * 快照里存着的一行 → 可以直接插回去的一行。
 *
 * 唯一要做的是把时间戳还原成 `Date`。快照是以 JSONB 存的，`Date` 在写进去的时候被
 * 序列化成了 ISO 字符串，而 Drizzle 的 `timestamp` 列要的是 `Date` —— 直接塞字符串
 * 会以 `Invalid Date` 落库，`created_at` 从此变成一个坏值，而且没有任何报错。
 */
function toInsertable(row: SiteSetting) {
  return {
    ...row,
    createdAt: new Date(row.createdAt),
    updatedAt: new Date(row.updatedAt),
  };
}

/** 快照的登记信息，给后台 Banner 用。 */
export async function getDevModeInfo(): Promise<{
  active: boolean;
  createdBy: string | null;
  createdAt: Date | null;
  changed: number;
} | null> {
  const snapshot = await getSnapshotRow();

  if (!snapshot) return null;

  return {
    active: true,
    createdBy: snapshot.createdBy,
    createdAt: snapshot.createdAt,
    changed: await countChanges(snapshot.rows),
  };
}
