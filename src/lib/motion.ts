/**
 * 读一个时长 token 的毫秒数。
 *
 * 为什么需要它。CSS 那边的时间由 `--duration-*` 控制，但有一类动效必须由 JS 计时：
 * 动画放完之后才卸载节点（否则节点会立刻消失，看不到退场），或者用
 * requestAnimationFrame 自己驱动一段滚动。这些地方如果各自写一个数字，就会与 CSS
 * 悄悄错开。
 *
 * 错开的症状很轻，所以它已经发生过一次：吐司的退出动画是 200ms，而卸载它的定时器
 * 写的是 180ms，最后 20 毫秒从来没被渲染出来过。没有人会为这件事去查代码，因为界面
 * 看起来完全正常。
 *
 * 顺带还解决另一件事。`prefers-reduced-motion` 是把那批 token 压到 1ms 来实现的
 * （见 src/styles/motion.css 最后一节），所以走这个函数的定时器会跟着一起缩短。
 * 写死数字的定时器不会，那会让元素在已经不可见的状态下多停留几百毫秒。
 *
 * 用法上有一条要注意：**在需要的那一刻调用，不要放进渲染路径。** 它要读
 * getComputedStyle，而渲染期间读计算样式会打断浏览器的样式批处理。放在事件处理函数
 * 或 effect 里就没有这个问题。
 *
 * 服务端没有 document，返回兜底值。所以兜底值要与 token 的定义保持一致 ——
 * 上面那条「不要放进渲染路径」同时也保证了服务端与客户端不会渲染出不同的结果。
 */
export function motionDurationMs(token: string, fallback: number): number {
  if (typeof document === "undefined") return fallback;

  const raw = getComputedStyle(document.documentElement)
    .getPropertyValue(token)
    .trim();
  if (!raw) return fallback;

  const value = Number.parseFloat(raw);
  if (!Number.isFinite(value)) return fallback;

  return raw.endsWith("ms") ? value : value * 1000;
}

/**
 * 读一个**无单位**的动效数值 token（如 `--modal-scale: 1.05`）。
 *
 * 与 `motionDurationMs` 同一个理由：JS 那一侧需要的数由 CSS 那份定义给。模态的起始
 * 缩放要同时出现在两个地方 —— CSS 驱动的三个弹层写在 `motion.css`，motion 驱动的
 * 整屏选图弹层只能由 JS 拿到 —— 两份手写的 1.05 迟早会只剩一份被改。
 *
 * 其余约定（服务端兜底、在需要时调用而不是放进渲染路径）与 `motionDurationMs` 相同。
 */
export function motionNumber(token: string, fallback: number): number {
  if (typeof document === "undefined") return fallback;

  const raw = getComputedStyle(document.documentElement)
    .getPropertyValue(token)
    .trim();
  if (!raw) return fallback;

  const value = Number.parseFloat(raw);
  return Number.isFinite(value) ? value : fallback;
}

/* -------------------------------------------------------------------------- */
/* 曲线的数值形式                                                              */
/* -------------------------------------------------------------------------- */

/**
 * 三条常规曲线的数值形式，给 motion 用（它的 `ease` 收的是四元数组，不是 CSS 字符串）。
 *
 * ⚠️ **必须与 `src/styles/motion.css` 里的 `--ease-*` 逐个相等。** 这是同一件事的第二份
 * 拷贝，而两份拷贝必然漂移 —— 所以 `pnpm check:motion` 会比对它们，不一致就报错。
 * 这也正是这一层里所有「同源」做法的一贯要求：要么同源生成，要么有东西盯着。
 *
 * 弹簧那三条**没有**对应的数值形式：它们是一条采样出来的 `linear()` 曲线，不是三次
 * 贝塞尔，塞不进 motion 的 `ease`。motion 里要弹性就用 `type: "spring"` 自己那套，
 * 不要指望这里。真要在两边得到同一种弹性，得让脚本同时产出 stiffness/damping ——
 * 那件事还没做（见 docs/design-spec.md 第六节）。
 */
export const EASE = {
    standard: [0.2, 0, 0, 1],
    entrance: [0.22, 1, 0.36, 1],
    exit: [0.4, 0, 1, 1],
} as const satisfies Record<string, readonly [number, number, number, number]>;

/* -------------------------------------------------------------------------- */
/* 弹层的尺寸自适应时长                                                        */
/* -------------------------------------------------------------------------- */

/**
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么时长要跟着尺寸走
 * ══════════════════════════════════════════════════════════════════════════
 * 同一个 150ms，一个提示气泡与一个整屏弹层看起来快慢完全不同。原因是眼睛要跟踪的是
 * **边缘的行程**：气泡的边缘走十几个像素，整屏弹层的边缘要走一整个视口。同样的时间
 * 里走完的行程差几倍，看起来就是「啪一下」与「太急了」的差别。
 *
 * 所以时长要随尺寸增长。但**不能线性**：整屏弹层的对角线是气泡的八倍，线性换算要
 * 1200ms，那已经慢到像卡住了。取平方根 —— 面积翻四倍、时长只翻一倍。这条曲线在
 * 小尺寸一端接近线性（气泡之间的差别看得出来），大尺寸一端被压平（两种大弹层之间
 * 的差别不值得区分）。
 *
 * ── 公式 ────────────────────────────────────────────────────────────────
 *
 *     T = clamp(下限, 下限 × √(对角线 ÷ 200px), 上限)
 *
 * `200px` 是参考尺寸，约等于一个提示气泡的对角线 —— 也就是「已经觉得偏快」的那一端。
 * 上下限直接取时长阶梯的两端，所以档位调整时这里跟着走，不会各说各话。
 *
 * ── 用对角线而不是面积 ──────────────────────────────────────────────────
 * 面积会把「又高又窄」的面板算成大的，而实际要跟踪的是边缘从无到有的那段行程，
 * 对角线更贴近它。
 *
 * ── 退场为什么下限更低 ──────────────────────────────────────────────────
 * 离场不需要被看清，它只需要不突兀（同 motion.css 里的理由）。与其乘一个凭感觉的
 * 系数，不如把下限从 `fast` 降一档到 `instant` —— 整条曲线往下挪一格，比「乘 0.8」
 * 好解释，也不会在两端造出奇怪的数。
 */
export const SURFACE_MOTION = {
  /** 参考对角线，单位 px。约等于一个提示气泡。 */
  referenceDiagonal: 200,
  /** 增长指数。0.5 即平方根。 */
  exponent: 0.5,
} as const;

/**
 * 按弹层的像素尺寸算出它该用的动画时长。
 *
 * ⚠️ 传进来的宽高要取**布局尺寸**（`offsetWidth` / `offsetHeight`），不要用
 * `getBoundingClientRect()` —— 后者含 transform，而入场动画期间弹层正被缩放，
 * 量到的会是「动画中的尺寸」，于是时长自己依赖自己。
 */
export function surfaceDurationMs(
  width: number,
  height: number,
  phase: "enter" | "exit" = "enter",
): number {
  // 服务端与「元素还没排版」时走兜底，两处都取阶梯的中段。
  if (width <= 0 || height <= 0) {
    return phase === "enter"
      ? motionDurationMs("--duration-slow", 300)
      : motionDurationMs("--duration-base", 200);
  }

  const min = motionDurationMs(
    phase === "enter" ? "--duration-fast" : "--duration-instant",
    phase === "enter" ? 150 : 100,
  );
  const max = motionDurationMs("--duration-slower", 500);

  const diagonal = Math.sqrt(width * width + height * height);
  const scaled =
    min *
    Math.pow(diagonal / SURFACE_MOTION.referenceDiagonal, SURFACE_MOTION.exponent);

  return Math.round(Math.min(max, Math.max(min, scaled)));
}
