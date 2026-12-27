import { isChunkError, tryReloadForChunkError } from "@/lib/chunk-error";

/**
 * 绕开一个 Next / React 的上游 bug，让开发时的控制台少一条假报错。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  症状
 * ══════════════════════════════════════════════════════════════════════════
 * 访问某些页面时，浏览器控制台抛出一个未捕获的 TypeError：
 *
 *   Failed to execute 'measure' on 'Performance': 'XxxPage' cannot have a negative
 *   time stamp.
 *
 * 页面本身**完全正常** —— 请求照常返回 200 / 404，内容也渲染得好好的。抛错的是 React
 * 在开发态为每组件记录耗时的那套埋点（DevTools 的 "Components" 轨道），它把一个尚未
 * 开始的渲染（起始时间还是初始值 `-1`）当成一段已经结束的渲染交出去，浏览器拒绝接受
 * 负时间戳。
 *
 * 触发与页面代码无关：异步 Server Component 的渲染被中断时就会发生（导航、预取、请求
 * 取消都算），所以出现的时机看起来很随机 —— 上游 issue 里的描述也是 "somewhat random"。
 *
 * ── 为什么是「绕开」而不是「修好」 ──────────────────────────────────────
 * 这是框架内部的问题，应用侧没有结构性修法。上游情况：vercel/next.js#86060 仍开着，
 * 修复 PR #88688 已经被关掉（未合并），而项目在用的 16.3.4 就是 npm 上的最新稳定版 ——
 * 没有可以升级过去的目标。
 *
 * ── React 到底怎么调的（这一点决定补丁长什么样）────────────────────────
 * `react-dom-client.development.js` 里那处是：
 *
 *   startTime = { start: startTime, end: endTime, detail: { devtools: {…} } };
 *   performance.measure("​" + name, startTime);
 *
 * 两点必须记住，否则补丁会写得像对的却拦不住：
 *
 *   1. **时间戳在一个对象里**，不是第三、第四个位置参数。`measure` 有两种签名
 *      （`measure(name, start, end)` 与 `measure(name, { start, end, detail })`），
 *      React 用的是后者。只看顶层数字的检查会整条错过它 —— 这个文件的第一版正是栽在
 *      这里，而且当时的测试只构造了「三个数字」那种形式，等于拿自己的假设当验证。
 *   2. **名字前面有一个零宽空格**（`​`）。那是 React 给自家轨道加的命名空间前缀，
 *      不是乱码，也不影响判断 —— 提一句是为了下次有人在日志里看到它时不必再查一遍。
 *
 * ── 这个补丁做了什么 ────────────────────────────────────────────────────
 * 两层：先按时间戳判断（快，且不产生无谓的异常），再用 try/catch 兜底。兜底那层是因为
 * 参数形状的判断已经被证明会出错，而这条埋点无论如何都不该把页面弄崩 —— 它量的只是
 * 「这次渲染花了多久」，量不出来是零损失。非负时间戳的异常照旧往外抛，不掩盖真问题。
 *
 * ── 什么时候可以删掉这个文件 ────────────────────────────────────────────
 * 生产构建里 React 根本不注册这套埋点，问题不存在，所以整段包在开发态判断里。等升级到
 * 合并了修复的 Next 版本之后，这个文件可以整个删除。
 */
if (process.env.NODE_ENV === "development") {
  /**
   * 这个参数是不是一个「负的时间戳」。
   *
   * 同时认两种形态：光秃秃的数字（`measure(name, start, end)`），以及包在选项对象里的
   * `start` / `end`（React 用的那种）。`start` 按规范也可以是标记名字符串，那种情况不
   * 归这里管 —— 名字解析不出时间戳时浏览器抛的是另一个错误，应该让它照常抛出来。
   */
  function isNegativeTime(value: unknown): boolean {
    if (typeof value === "number") return value < 0;

    if (typeof value === "object" && value !== null) {
      const options = value as { start?: unknown; end?: unknown };
      return (
        (typeof options.start === "number" && options.start < 0) ||
        (typeof options.end === "number" && options.end < 0)
      );
    }

    return false;
  }

  /** 只认这一个特征的异常，别的照旧往上抛。 */
  function isNegativeTimeStampError(error: unknown): boolean {
    return (
      error instanceof TypeError && /negative time stamp/i.test(error.message)
    );
  }

  const original = performance.measure.bind(performance) as (
    ...args: unknown[]
  ) => unknown;

  performance.measure = function measureUnlessNegative(...args: unknown[]) {
    if (args.some(isNegativeTime)) return undefined;

    try {
      return original(...args);
    } catch (error) {
      if (isNegativeTimeStampError(error)) return undefined;
      throw error;
    }
  } as typeof performance.measure;
}

/**
 * chunk 加载失败的兜底：让页面自己重载一次。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么放在这里，而不是做成一个 Provider 组件
 * ══════════════════════════════════════════════════════════════════════════
 * 这个文件在**HTML 文档加载之后、React 水合之前**执行，而且是同步执行的，
 * 正是挂一对 `window` 监听的理想位置：
 *
 *   - **比任何组件都早。** 水合之前发生的加载失败也接得住 —— 那个时候根布局
 *     还没渲染，Provider 方案根本还没挂上去。
 *   - **不占 React 树的一层。** 这个守卫不渲染任何东西，做成 Provider 只是为了
 *     拿到一个 `useEffect`，代价是根布局里多一层没有任何输出的包裹。
 *   - **只执行一次。** 不需要自己维护「只挂一次」的单例逻辑。
 *
 * ⚠️ 只有**同步的顶层代码**保证在水合之前跑完（`node_modules/next/dist/docs/`
 * 里 `instrumentation-client` 那篇写明了这一点）。下面注册监听是同步的，所以满足；
 * 反过来说，别在这里 `await` 任何东西之后再去挂它。
 *
 * ── 为什么要同时听两个事件 ──────────────────────────────────────────────
 * 动态 import 失败以哪种形态冒出来，取决于它是怎么被调用的：
 *
 *   - `error` —— 脚本标签本身加载失败（`<script src>` 拿到 404）走这条；
 *   - `unhandledrejection` —— `import()` 返回的是一个 promise，被 reject 而又
 *     没有 `.catch()` 时走这条。
 *
 * 只听一个会漏掉一半，而漏掉的那一半**看起来与「根本没写这个兜底」完全一样**。
 *
 * `preventDefault()` 只在**真的重载了**的时候调：没重载就说明这是冷却期内的第二次
 * 失败，那一次该照常报到控制台去，不该被吞掉。
 */
if (typeof window !== "undefined") {
  const handleError = (event: ErrorEvent) => {
    // 跨域脚本上 `event.error` 是 null，那时退回看 `event.message`。
    if (!isChunkError(event.error ?? event.message)) return;
    if (tryReloadForChunkError()) event.preventDefault();
  };

  const handleRejection = (event: PromiseRejectionEvent) => {
    if (!isChunkError(event.reason)) return;
    if (tryReloadForChunkError()) event.preventDefault();
  };

  window.addEventListener("error", handleError);
  window.addEventListener("unhandledrejection", handleRejection);
}
