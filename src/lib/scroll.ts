import { motionDurationMs } from "@/lib/motion";

/**
 * 页面里的滚动跳转。
 *
 * 两处在用：文章页右侧的目录，以及二级导航上的评论入口。抽成公共函数是因为缓动曲线
 * 与「减弱动态效果」判据必须一致 —— 两处各写一份的话，同一页里两种跳转的手感不同，
 * 而差别只有并排点过才看得出来。
 */

/**
 * 缓动曲线：慢起、快中段、慢收尾（ease-in-out cubic）。
 *
 * 线性滚动看起来像页面被人推了一把，起步和停止都是突然的。曲线两端导数为零，
 * 视觉上因此是从静止加速、再滑停。
 */
export function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;
}

/**
 * 滚到某个纵坐标，带一段缓动动画。
 *
 * 为什么不用 scrollIntoView({ behavior: "smooth" })：两处都不合适。一是不提供曲线
 * 参数，平滑与否由浏览器决定，各家不一，无法与页面里别处的动效保持同一种手感。
 * 二是落点由 CSS 的 scroll-margin 决定，等于把「停在哪儿」寄托在样式表上；此处自己
 * 算，落点是代码里一个明明白白的数。
 *
 * 时长走 --duration-slower（见 src/styles/motion.css）。计时由 JS 做（一段
 * requestAnimationFrame 驱动的滚动，不是 CSS 过渡），所以不能直接用 var()，而是用
 * motionDurationMs 读同一个 token —— 档位调整时两处一起变，不会各说各话。
 *
 * 系统里开了「减弱动态效果」就直接跳过去。不要动画是一种偏好，不是可以商量着来的
 * 建议 —— 对前庭功能障碍的人，一段全屏的滚动位移是真的会让人不适。
 */
export function scrollToY(destination: number): void {
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    window.scrollTo(0, destination);
    return;
  }

  const start = window.scrollY;
  const distance = destination - start;

  // 已经在该位置（比如重复点同一条）就没必要跑一遍动画。
  if (distance === 0) return;

  const startedAt = performance.now();
  const durationMs = motionDurationMs("--duration-slower", 500);

  const step = (now: number) => {
    const progress = Math.min((now - startedAt) / durationMs, 1);

    window.scrollTo(0, start + distance * easeInOutCubic(progress));

    if (progress < 1) window.requestAnimationFrame(step);
  };

  window.requestAnimationFrame(step);
}
