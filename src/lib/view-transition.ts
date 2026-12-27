import { flushSync } from "react-dom";

/**
 * 用浏览器原生的视图过渡跑一次 DOM 更新。
 *
 * 为什么是视图过渡，不是自己铺一层幕布：换深浅色要的效果是「旧的一屏淡出、新的一屏
 * 淡入」。自铺幕布必须是不透明的一整块，而深色下近黑，于是切换过程读起来是「先黑
 * 一下」。视图过渡由浏览器拍下前后两张快照再交叉淡化，中途不会出现第三种颜色。
 *
 * 什么时候不跑：开了「减少动态效果」就直接改，不演 —— 视图过渡是一次整屏闪烁，对
 * 偏好减少动效的用户多余。浏览器不支持时同样直接改：换模式本身不该依赖一个装饰。
 *
 * flushSync 为什么必须在回调里面：视图过渡只在回调返回之后才拍快照。React 的状态更新
 * 默认是异步调度的，回调返回时 DOM 还没变，拍到的两张快照会一模一样 —— 结果是什么都
 * 没发生。flushSync 把本次更新刷完再返回。
 *
 * 根元素上的 data 属性是给 CSS 用的：过渡伪元素本身落在根元素上，全站任何地方都能写
 * 样式命中；用一个属性把作用域收到本次过渡，别处将来加的视图过渡规则才不会互相串。
 */
export function withViewTransition(update: () => void): void {
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    update();
    return;
  }

  if (!document.startViewTransition) {
    update();
    return;
  }

  document.documentElement.dataset.vt = "";

  const transition = document.startViewTransition(() => {
    flushSync(update);
  });

  void transition.finished.finally(() => {
    delete document.documentElement.dataset.vt;
  });
}
