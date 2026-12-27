/**
 * 搜索历史 —— 存在**访客自己的浏览器**里。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么是 localStorage 而不是一张表
 * ══════════════════════════════════════════════════════════════════════════
 * 搜过什么是一份相当私人的记录。存进站点数据库意味着站主能看到每一个访客搜了什么 ——
 * 那不是一个个人站点需要知道的事情，而「我们只存本地」这句话也让这个功能的代价从
 * 「多一张表、多一处隐私面、多一条要清理的数据」降到零。
 *
 * 代价是它**不跨设备**，也清不掉服务端 —— 两者都与这个功能的实际用途相符。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么用 useSyncExternalStore 那一套接口，而不是一个普通的读写函数
 * ══════════════════════════════════════════════════════════════════════════
 * `localStorage` 是**外部系统**，React 对它的官方读法是 `useSyncExternalStore`：
 * 订阅、取快照、服务端快照三样。用 `useEffect` 加 `setState` 去读也行，但那会在
 * 挂载之后多触发一轮渲染（项目里的 eslint 规则也会拦下来），而且服务端渲染时必须
 * 有一份「还没有历史」的快照，否则首帧与客户端对不上。
 *
 * ⚠️ `getSnapshot` 必须返回**引用稳定**的值，否则 React 会判定它每次都变了，进而
 * 无限重渲染。所以这里把数组缓存在模块作用域里，只在真正变更时换掉它。
 */

/** 存储键。带站点前缀，免得与同域下别的东西撞。 */
const STORAGE_KEY = "icerya:search-history";

/** 服务端渲染与首次水合时的空快照。必须是同一个常量引用。 */
const EMPTY: readonly string[] = Object.freeze([]);

let snapshot: readonly string[] | null = null;

const listeners = new Set<() => void>();

function readStored(): readonly string[] {
  if (typeof window === "undefined") return EMPTY;

  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw === null) return EMPTY;

    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return EMPTY;

    // 手工改过的值里可能有任何东西。只留字符串、去掉空串。
    return parsed.filter(
      (item): item is string => typeof item === "string" && item.trim() !== "",
    );
  } catch {
    /*
      隐私模式下 `localStorage` 的读写会抛，坏掉的 JSON 也会抛。

      两种都当作「没有历史」—— 一个记不住搜索词的浏览器不该让搜索页白屏。
    */
    return EMPTY;
  }
}

function writeStored(next: readonly string[]): void {
  if (typeof window === "undefined") return;

  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // 同上：存不下就算了，内存里那份照旧可用。
  }
}

function emit(): void {
  for (const listener of listeners) listener();
}

/** 订阅变更。`useSyncExternalStore` 的第一个参数。 */
export function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** 取当前历史。`useSyncExternalStore` 的第二个参数。 */
export function getSnapshot(): readonly string[] {
  snapshot ??= readStored();
  return snapshot;
}

/** 服务端快照。`useSyncExternalStore` 的第三个参数。 */
export function getServerSnapshot(): readonly string[] {
  return EMPTY;
}

/**
 * 记一条。
 *
 * 已经在列表里的词会被提到最前，而不是在列表里出现两次 —— 反复搜同一个词应当让它
 * 排到第一位，而不是堆满整个历史。
 */
export function pushHistory(term: string, limit: number): void {
  const value = term.trim();
  if (value === "") return;

  const current = getSnapshot();
  // 已经在第一位：什么都不用做。这一条也是防死循环的那道闸 —— 调用它的 effect 依赖
  // 里带着 query，而每次通知都会触发重渲染。
  if (current[0] === value) return;

  const next = [value, ...current.filter((item) => item !== value)].slice(
    0,
    Math.max(limit, 1),
  );

  snapshot = next;
  writeStored(next);
  emit();
}

/**
 * 全部清掉。
 *
 * ⚠️ 它也是「停用搜索历史」那件事的落点：站主在后台把开关关掉之后，已经存在访客
 * 浏览器里的那些记录要在下一次访问时消失。一个说「不再记录」的开关如果留着旧数据，
 * 那与它字面上的承诺不符。
 */
export function clearHistory(): void {
  if (getSnapshot().length === 0) return;

  snapshot = EMPTY;
  writeStored(EMPTY);
  emit();
}
