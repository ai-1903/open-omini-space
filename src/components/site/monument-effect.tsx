"use client";

import { useReducedMotion } from "motion/react";
import { createPortal } from "react-dom";
import * as React from "react";

/**
 * 0 级纪念日的全屏效果。
 *
 * 效果不给 body 加 filter：filter 会让 body 成为 fixed 后代的包含块，音乐舱与
 * 纪念日浮窗会被重新定位甚至裁切。改为覆盖一层的 backdrop-filter，只影响其下方
 * 的页面内容，浮窗与播放器保持 fixed 与原有层叠。覆盖层 z-index 低于浮窗与播放器。
 *
 * 持续档位：
 * - always：效果保持，页面可正常操作；
 * - ten-seconds：效果 10 秒后渐隐撤除，页面始终可操作；
 * - ten-seconds-lock：效果 10 秒，并在该时段内锁住页面：指针、触摸、滚轮、
 *   键盘与焦点全部拦截，覆盖层位于全部前台组件之上。
 *
 * 关闭入口：锁定只出现在降低饱和度与单色调两档，两档均不允许自行关闭，因此锁定层
 * 不提供关闭按钮。读秒交给纪念日胶囊：锁定期间胶囊右侧的关闭位换成剩余秒数，
 * 解锁后渐变回关闭按钮。10 秒结束饱和度用 1.3 秒渐隐恢复，进入时保持直接生效。
 */

type MonumentEffectKind = "none" | "desaturate" | "mono";
type MonumentEffectDuration = "always" | "ten-seconds-lock" | "ten-seconds";

/** 两个限时档位的时长（秒）。 */
const LIMITED_SECONDS = 10;

/** 饱和度恢复的渐隐时长（毫秒）。 */
const RESTORE_MS = 1_300;

/** 订阅空实现：useSyncExternalStore 需要一个稳定的 subscribe。 */
function subscribeNoop(): () => void {
  return () => {};
}

/** 客户端快照。 */
function clientSnapshot(): boolean {
  return true;
}

/** 服务端快照。 */
function serverSnapshot(): boolean {
  return false;
}

/** 锁定期间禁止滚动的按键。 */
const SCROLL_KEYS = new Set([
  "ArrowUp",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
  "PageUp",
  "PageDown",
  "Home",
  "End",
  " ",
]);

/** 胶囊读秒需要的一小份共享状态。 */
export type MonumentLockSnapshot = {
  locked: boolean;
  remaining: number;
};

const LOCK_IDLE: MonumentLockSnapshot = {
  locked: false,
  remaining: LIMITED_SECONDS,
};

let lockSnapshot: MonumentLockSnapshot = LOCK_IDLE;
const lockListeners = new Set<() => void>();

function publishMonumentLock(next: MonumentLockSnapshot): void {
  if (
    lockSnapshot.locked === next.locked &&
    lockSnapshot.remaining === next.remaining
  ) {
    return;
  }

  lockSnapshot = { ...next };
  for (const listener of lockListeners) listener();
}

/** 订阅锁定状态。纪念日胶囊据此把关闭位换成读秒。 */
export function subscribeMonumentLock(listener: () => void): () => void {
  lockListeners.add(listener);
  return () => {
    lockListeners.delete(listener);
  };
}

/** 客户端快照。 */
export function getMonumentLockSnapshot(): MonumentLockSnapshot {
  return lockSnapshot;
}

/** 服务端快照：服务端未锁定，胶囊照常显示关闭按钮。 */
export function getMonumentLockServerSnapshot(): MonumentLockSnapshot {
  return LOCK_IDLE;
}

export function MonumentEffect({
  effect,
  desaturation,
  duration,
}: {
  effect: MonumentEffectKind;
  desaturation: number;
  duration: MonumentEffectDuration;
}) {
  const reduceMotion = useReducedMotion() ?? false;
  const [expired, setExpired] = React.useState(false);
  const [restoring, setRestoring] = React.useState(false);
  const [remaining, setRemaining] = React.useState(LIMITED_SECONDS);
  const lockRef = React.useRef<HTMLDivElement | null>(null);

  const active = effect !== "none" && !expired;
  const locked = duration === "ten-seconds-lock" && active && !restoring;

  /*
   * 浏览器端才渲染锁定层：portal 的目标 document.body 在服务端不存在。
   * 用 useSyncExternalStore 区分服务端与客户端，避免在 effect 里 setState 触发
   * 级联渲染；服务端快照为 false，客户端快照为 true。
   */
  const portalReady = React.useSyncExternalStore(
    subscribeNoop,
    clientSnapshot,
    serverSnapshot,
  );

  /* 把锁定与剩余秒数发布给纪念日胶囊；胶囊据此在关闭位显示读秒。 */
  React.useEffect(() => {
    publishMonumentLock({ locked, remaining });
  }, [locked, remaining]);

  React.useEffect(() => {
    return () => publishMonumentLock(LOCK_IDLE);
  }, []);

  /* 限时档位到时进入恢复阶段；always 不设计时。 */
  React.useEffect(() => {
    if (effect === "none" || duration === "always") return;

    const timer = window.setTimeout(
      () => setRestoring(true),
      LIMITED_SECONDS * 1_000,
    );
    return () => window.clearTimeout(timer);
  }, [effect, duration]);

  /* 恢复阶段：饱和度渐隐结束后卸载滤镜层。 */
  React.useEffect(() => {
    if (!restoring) return;

    const timer = window.setTimeout(
      () => setExpired(true),
      reduceMotion ? 0 : RESTORE_MS,
    );
    return () => window.clearTimeout(timer);
  }, [reduceMotion, restoring]);

  /*
   * 锁屏读秒：以时钟差计算剩余秒数，不做逐次减法，标签页被节流后读数仍然正确。
   * 状态只在定时器回调里更新，避免在 effect 内同步 setState 触发级联渲染。
   */
  React.useEffect(() => {
    if (!locked) return;

    const deadline = Date.now() + LIMITED_SECONDS * 1_000;
    const timer = window.setInterval(() => {
      setRemaining(Math.max(0, Math.ceil((deadline - Date.now()) / 1_000)));
    }, 200);

    return () => window.clearInterval(timer);
  }, [locked]);

  /*
   * 锁定：滚动容器、指针、滚轮、触摸、键盘与焦点。
   *
   * 覆盖层本身铺满视口并位于最高层，指针事件只能命中覆盖层而落不到下层组件；滚轮与触摸
   * 在覆盖层上以 passive:false 监听并 preventDefault，避免页面与内部滚动容器继续
   * 滚动；键盘在捕获阶段拦截 Tab 与翻页键，焦点被拉回覆盖层，页面快捷键不再生效。
   */
  React.useEffect(() => {
    if (!locked) return;

    const lock = lockRef.current;
    if (lock === null) return;

    const body = document.body;
    const root = document.documentElement;
    const previous = {
      bodyOverflow: body.style.overflow,
      bodyOverscroll: body.style.overscrollBehavior,
      bodyTouchAction: body.style.touchAction,
      bodyPaddingRight: body.style.paddingRight,
      rootOverflow: root.style.overflow,
    };

    // 隐藏滚动条后补回宽度，避免页面在锁定与解锁之间横向跳动。
    const scrollbarWidth = window.innerWidth - root.clientWidth;
    /*
     * 根元素与 body 两层都写：滚动容器在标准模式下是根元素，只锁 body 时脚本
     * 仍可改变 window.scrollY，部分浏览器的手势滚动也会漏过。两层同锁才彻底。
     */
    root.style.overflow = "hidden";
    body.style.overflow = "hidden";
    body.style.overscrollBehavior = "none";
    body.style.touchAction = "none";
    if (scrollbarWidth > 0) body.style.paddingRight = `${scrollbarWidth}px`;

    const prevent = (event: Event) => event.preventDefault();

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Tab") {
        event.preventDefault();
        lock.focus({ preventScroll: true });
        return;
      }

      if (SCROLL_KEYS.has(event.key)) {
        event.preventDefault();
        return;
      }

      if (event.metaKey || event.ctrlKey || event.altKey) event.preventDefault();
    };

    const keepFocus = (event: FocusEvent) => {
      if (event.target instanceof Node && lock.contains(event.target)) return;
      lock.focus({ preventScroll: true });
    };

    /*
     * 溢出裁剪只挡住用户滚动，脚本仍可改变 window.scrollY（隐藏溢出的容器依旧
     * 可以被编程滚动）。记下锁定时的位置，滚动一旦离开就拨回，保证读数不变。
     */
    const lockedScrollY = window.scrollY;
    const restoreScroll = () => {
      if (window.scrollY !== lockedScrollY) window.scrollTo(0, lockedScrollY);
    };

    lock.addEventListener("wheel", prevent, { passive: false });
    lock.addEventListener("touchmove", prevent, { passive: false });
    document.addEventListener("keydown", onKeyDown, true);
    document.addEventListener("focusin", keepFocus, true);
    window.addEventListener("scroll", restoreScroll, { passive: true });
    lock.focus({ preventScroll: true });

    return () => {
      root.style.overflow = previous.rootOverflow;
      body.style.overflow = previous.bodyOverflow;
      body.style.overscrollBehavior = previous.bodyOverscroll;
      body.style.touchAction = previous.bodyTouchAction;
      body.style.paddingRight = previous.bodyPaddingRight;
      lock.removeEventListener("wheel", prevent);
      lock.removeEventListener("touchmove", prevent);
      document.removeEventListener("keydown", onKeyDown, true);
      document.removeEventListener("focusin", keepFocus, true);
      window.removeEventListener("scroll", restoreScroll);
    };
  }, [locked, portalReady]);

  if (!active) return null;

  const filter =
    effect === "mono"
      ? "grayscale(100%)"
      : `grayscale(${Math.min(Math.max(desaturation, 0), 100)}%)`;

  return (
    <>
      <div
        data-monument-filter
        data-restoring={restoring ? "true" : "false"}
        aria-hidden
        className="pointer-events-none fixed inset-0 z-30"
        style={{
          backdropFilter: filter,
          WebkitBackdropFilter: filter,
          opacity: restoring ? 0 : 1,
          /*
           * 只在撤除时渐隐：恢复阶段把不透明度降到 0，滤镜强度随之线性减弱。
           * 进入时不设过渡，效果保持直接生效。
           */
          transition: reduceMotion ? "none" : `opacity ${RESTORE_MS}ms var(--ease-exit)`,
        }}
      />

      {locked && portalReady
        ? createPortal(
            <div
              ref={lockRef}
              data-monument-lock
              role="dialog"
              aria-modal="true"
              aria-label="纪念日效果进行中"
              tabIndex={-1}
              className="fixed inset-0 z-[200] outline-none"
              onPointerDown={(event) => event.preventDefault()}
              onContextMenu={(event) => event.preventDefault()}
            />,
            document.body,
          )
        : null}
    </>
  );
}
