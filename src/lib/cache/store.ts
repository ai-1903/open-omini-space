import "server-only";

/*
  进程内缓存。

  为什么是进程内：应用以单进程运行（standalone 的 server.js）。引入后端缓存换不来
  额外收益，却要多付一个服务、一个数据卷与一处卸载逻辑。接口留了缝 —— 调用方只认
  getOrSet 与 invalidateTag，将来若出现多进程，替换本文件的实现即可。

  TTL 不是一致性机制。一致性靠写入时失效：写路径结束之后立刻调 invalidateTag，
  于是下一次读必然是新值。TTL 只兜底「某条失效路径漏了」的情况，取值应当短。

  两者倒过来（长 TTL 当主要手段）会得到「后台改完、前台几十分钟不变」的症状，
  而表面上像缓存损坏，实际是设计如此。本文件刻意不提供超过 5 分钟的 TTL。

  单飞：未命中时若同时进来十个请求，不设防的话十个都会去查库。本文件记下进行中的
  Promise，后来者复用。上述做法与「并发下延迟线性上涨」属于同一类问题的解法。
*/

export type CacheEntry = {
  key: string;
  tags: readonly string[];
  expiresAt: number;
  storedAt: number;
  hits: number;
};

type Stored = CacheEntry & { value: unknown };

export type CacheStats = {
  entries: number;
  hits: number;
  misses: number;
  stores: number;
  evictions: number;
  invalidations: number;
  inflight: number;
};

/** TTL 上限。见文件头：长 TTL 会把「失效漏了」放大成几十分钟的不一致。 */
export const MAX_TTL_SECONDS = 300;

type Store = {
  entries: Map<string, Stored>;
  inflight: Map<string, Promise<unknown>>;
  stats: Omit<CacheStats, "entries" | "inflight">;
};

declare global {
  var __iceryaCache: Store | undefined;
}

function store(): Store {
  if (!globalThis.__iceryaCache) {
    globalThis.__iceryaCache = {
      entries: new Map(),
      inflight: new Map(),
      stats: {
        hits: 0,
        misses: 0,
        stores: 0,
        evictions: 0,
        invalidations: 0,
      },
    };
  }
  return globalThis.__iceryaCache;
}

function live(entry: Stored | undefined): entry is Stored {
  return entry !== undefined && entry.expiresAt > Date.now();
}

/**
 * 取一个值，未命中或已过期时执行 loader 并写入。
 *
 * `tags` 是失效的单位：写路径只需知道动了哪一类数据，不必知道有哪些键。
 */
export async function getOrSet<T>(
  key: string,
  options: { ttlSeconds: number; tags: readonly string[] },
  loader: () => Promise<T>,
): Promise<T> {
  const s = store();
  const found = s.entries.get(key);

  if (live(found)) {
    found.hits += 1;
    s.stats.hits += 1;
    return found.value as T;
  }

  if (found) {
    s.entries.delete(key);
    s.stats.evictions += 1;
  }

  const running = s.inflight.get(key);
  if (running) return running as Promise<T>;

  s.stats.misses += 1;

  const pending = loader()
    .then((value) => {
      const ttl = Math.min(Math.max(options.ttlSeconds, 1), MAX_TTL_SECONDS);
      const now = Date.now();

      s.entries.set(key, {
        key,
        value,
        tags: options.tags,
        storedAt: now,
        expiresAt: now + ttl * 1000,
        hits: 0,
      });
      s.stats.stores += 1;
      return value;
    })
    .finally(() => {
      s.inflight.delete(key);
    });

  s.inflight.set(key, pending);
  return pending;
}

/** 按标签失效。返回清除的条目数。 */
export function invalidateTag(tag: string): number {
  const s = store();
  let removed = 0;

  for (const [key, entry] of s.entries) {
    if (!entry.tags.includes(tag)) continue;
    s.entries.delete(key);
    removed += 1;
  }

  s.stats.invalidations += removed;
  return removed;
}

/** 按前缀清除一片命名空间，给管理页的清空按钮用。 */
export function clearCache(prefix = ""): number {
  const s = store();
  let removed = 0;

  for (const key of [...s.entries.keys()]) {
    if (prefix && !key.startsWith(prefix)) continue;
    s.entries.delete(key);
    removed += 1;
  }

  s.stats.invalidations += removed;
  return removed;
}

export function cacheStats(): CacheStats {
  const s = store();
  return {
    ...s.stats,
    entries: s.entries.size,
    inflight: s.inflight.size,
  };
}

/** 当前有效的条目，按存放时刻倒序。管理页照着列出。 */
export function cacheEntries(): CacheEntry[] {
  const s = store();
  const rows: CacheEntry[] = [];

  for (const entry of s.entries.values()) {
    if (!live(entry)) continue;
    rows.push({
      key: entry.key,
      tags: entry.tags,
      expiresAt: entry.expiresAt,
      storedAt: entry.storedAt,
      hits: entry.hits,
    });
  }

  return rows.sort((a, b) => b.storedAt - a.storedAt);
}

/**
 * 清除所有已过期的条目。
 *
 * 平时不需要调 —— getOrSet 遇到过期条目会就地替换，管理页列出时也会跳过。
 * 但键的基数很大时（例如按参数展开的键），过期条目会白占内存，因此留一个出口。
 */
export function sweepExpired(): number {
  const s = store();
  const now = Date.now();
  let removed = 0;

  for (const [key, entry] of s.entries) {
    if (entry.expiresAt > now) continue;
    s.entries.delete(key);
    removed += 1;
  }

  return removed;
}
