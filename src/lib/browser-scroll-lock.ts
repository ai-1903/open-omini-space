/** 锁根滚动容器，保留 body 的 overflow，避免改变 sticky 后代的滚动祖先。 */
let users = 0;
let restore: (() => void) | undefined;

export function lockPageScroll(): () => void {
  if (users++ === 0) {
    const root = document.documentElement;
    const overflow = root.style.overflow;
    const gutter = root.style.scrollbarGutter;
    root.style.scrollbarGutter = "stable";
    root.style.overflow = "hidden";
    restore = () => {
      root.style.overflow = overflow;
      root.style.scrollbarGutter = gutter;
    };
  }
  let released = false;
  return () => {
    if (released) return;
    released = true;
    if (--users === 0) {
      restore?.();
      restore = undefined;
    }
  };
}
