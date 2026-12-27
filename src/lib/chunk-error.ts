/**
 * chunk 加载失败的识别，以及「自动重载一次」的冷却。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它防的是一件**必然会发生**的事，不是一件可能发生的事
 * ══════════════════════════════════════════════════════════════════════════
 * 本站用容器部署，每次发布都会换掉构建产物，而**文件名带内容哈希**。于是访客手上
 * 那个页面引用的是上一版的 chunk 名 —— 只要他不刷新，点任何懒加载的东西
 * （灯箱、编辑器、任何 `next/dynamic` 的组件）都会拿到 404。
 *
 * 这个故障的每一面都指向「没有这个兜底」：
 *
 *   - 对访客是白屏，或者 Next 那句 `Application error: a client-side exception`；
 *   - 对我们是**日志里什么都没有** —— 请求根本没进应用层，静态资源那一步就 404 了；
 *   - 它只在**发布之后**出现，而发布是我们在做的事，所以它看起来像「刚刚那种部署有问题」。
 *
 * 重载一次就够了：新一版的 HTML 引用的 chunk 与服务器上的一致，访客什么都察觉不到。
 *
 * ── 为什么要有冷却 ──────────────────────────────────────────────────────
 * 如果失败是持续的（服务器一直在发旧 HTML、产物没传全、或者干脆是网络断了），
 * 无条件的重载就是死循环：失败 → 重载 → 还是失败 → 再重载，页面永远在闪。
 * 所以**同一个标签页 60 秒内只自动重载一次**。第二次失败就让它照常往上抛，
 * 交给 `app/error.tsx` 那一页去说人话。
 *
 * `sessionStorage` 而不是 `localStorage`：冷却的粒度就该是「这个标签页这一次」。
 * 用 localStorage 的话，一个人在另一个标签页里刚恢复过，这边就不肯重载了。
 *
 * ── 为什么匹配这么多种文案 ──────────────────────────────────────────────
 * 同一种失败在不同浏览器、不同打包器下抛出的字符串并不一样，而**漏掉一种就等于
 * 在那条路径上完全没做兜底**，症状与从没写过这个文件一模一样。下面这几条覆盖了
 * Chrome / Firefox / Safari 三种内核，以及 webpack 与 Turbopack 各自的措辞。
 *
 * ⚠️ **`originalfactory is undefined` 是这里最容易被删掉的一条** —— 它读起来像某个
 * 内部拼写错误，不像一条给人看的错误。但它确实会在 webpack 5 的某个分支上冒出来，
 * 而删掉它不会让任何测试变红。
 *
 * ── 已知边界：存储不可用时没有冷却 ──────────────────────────────────────
 * 无痕模式、或者访客禁用了站点数据时，`sessionStorage` 的访问会抛异常。那时**没有
 * 地方记冷却**，但也不能放着访客不管 —— 于是仍然重载一次（见下面那个 `catch`）。
 * 代价是这一条路径上退化成「每次失败都重载」。
 *
 * 这个取舍是有意的：真撞上持续失败时，坏处是页面反复刷新；而不重载的坏处是**每一个
 * 无痕模式访客在每次发布之后都必然看到一次白屏**。后者是确定的常态，前者是罕见的
 * 极端情况 —— 何况存储不可用本身就已经很少见了（现代 Safari 的无痕模式**是**支持
 * `sessionStorage` 的，Apple 从未禁用它）。
 *
 * ── 为什么这个模块没有 `"use client"` ────────────────────────────────────
 * 与 `comment-draft.ts` 同一个理由：它不用 hook、也不在模块顶层碰浏览器 API，
 * 每个函数自己判断 `window` 在不在。这样它既能被客户端组件调用，也不会在被误引入
 * 服务端时抛出一个只在那条路径上才出现的错。
 */

/**
 * 认得出「这是 chunk 加载失败」的错误文案。
 *
 * 每一条都对着一个真实会出现的抛错来源，不是凭印象抄的。加新的一条时请一并想清楚
 * 它出自哪个内核/打包器的哪条路径 —— 这个数组的长度本身就是它的判据。
 */
const CHUNK_ERROR_PATTERNS: RegExp[] = [
  // webpack 自己的错误类型名，`name` 与 `message` 都会命中（见下面的拼装方式）。
  /chunkloaderror/i,
  // webpack 加载 js / css 分块失败。
  /loading chunk [\w-]+ failed/i,
  /loading css chunk [\w-]+ failed/i,
  // 原生动态 import 失败，Chrome 与 Firefox 都用这句。
  /failed to fetch dynamically imported module/i,
  // webpack 5 在模块已被回收之后又去取它。
  /but the module factory is not available/i,
  // 同上的另一种措辞。读起来像拼写错误，但它是一条真实文案，别删。
  /originalfactory is undefined/i,
];

/** 冷却的时间戳记在 `sessionStorage` 的这个键下。 */
const RELOAD_AT_KEY = "chunk-error-reload-at";

/** 冷却窗口。60 秒足够跨过一次发布，又短到不会把访客永久锁在「不许重载」里。 */
const COOLDOWN_MS = 60_000;

/**
 * 这个错误是不是一次 chunk 加载失败。
 *
 * 判据是**文案**而不是类型：`ChunkLoadError` 是一个 webpack 自己造的类型，跨 iframe
 * 或跨打包器时 `instanceof` 并不可靠，而抛出来的字符串是稳定的。`Error` 的 `name`
 * 与 `message` 一起拼进去看，是因为有的路径只把特征放在 `name` 上。
 *
 * 传进来的东西来自 `window` 的事件对象，所以什么形状都可能 —— 字符串、`Error`、
 * 一个只有 `message` 的普通对象、`null`。一律不抛错，认不出就是 `false`。
 */
export function isChunkError(error: unknown): boolean {
  if (!error) return false;

  let message: string;

  if (error instanceof Error) {
    message = `${error.name} ${error.message}`;
  } else if (typeof error === "string") {
    message = error;
  } else {
    // 跨 realm 的 Error（比如来自 iframe）走这一支：`instanceof` 不成立，但 message 在。
    const candidate = (error as { message?: unknown }).message;
    message = typeof candidate === "string" ? candidate : "";
  }

  return message !== "" && CHUNK_ERROR_PATTERNS.some((p) => p.test(message));
}

/**
 * 冷却允许的话，重载页面；返回**是否真的重载了**。
 *
 * 返回值是给调用方决定要不要 `preventDefault()` 用的：重载了就吞掉这个错误
 * （页面马上要走了，让它在控制台里再炸一次没有意义），没重载就让它照常往上抛 ——
 * 那正是「冷却期内的第二次失败」该有的样子。
 *
 * `window.location.reload()` 不返回，所以这行之后的代码不会执行。返回 `true` 只是
 * 为了在测试里能断言「它走到了重载这一步」。
 */
export function tryReloadForChunkError(): boolean {
  if (typeof window === "undefined") return false;

  try {
    const last = Number(window.sessionStorage.getItem(RELOAD_AT_KEY) ?? "0");
    if (Date.now() - last < COOLDOWN_MS) return false;
    window.sessionStorage.setItem(RELOAD_AT_KEY, String(Date.now()));
  } catch {
    // 存储不可用（无痕模式、站点数据被禁）。这里**故意什么都不做**：
    // 没有地方记冷却，但也不该放着访客不管，所以继续往下走、重载一次。
    // 完整的取舍见文件头「已知边界」。
  }

  window.location.reload();
  return true;
}
