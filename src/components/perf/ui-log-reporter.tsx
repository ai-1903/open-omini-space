"use client";

import * as React from "react";

/**
 * 把访客浏览器里发生的错误报回站点，供内测的 UI Sysdiagnose 包使用。
 *
 * 组件本身渲染不出任何东西，只注册两个监听。挂载点在根布局里，且只在内测产物中出现；
 * 收的一端（app/api/logs/ui/route.ts）在正式版里是 404，两端同一条判据。
 *
 * 三条自律，都不是可选项
 *
 * 一、同一个错只报一次。一个渲染循环里的报错一秒钟能刷出几百条，而在诊断上是
 *     同一件事。按「事件名加摘要」去重，同一份在三分钟内只报第一条。
 *
 * 二、一次会话有总量上限。去重挡不住「每一帧都是新错」的页面。到顶之后不再发，
 *     而不是把浏览器的带宽与站点的库都耗在记录一个已经坏掉的页面上。
 *
 * 三、只报名字与摘要，不报上下文。栈里可能有查询串、可能有用户填过的东西，而写进去
 *     的每一行都会随日志导出成文件、再随内测反馈寄到别处。摘要截断到 200 字，
 *     栈一概不要。
 *
 * 优先用 sendBeacon，退回 fetch：报错常伴随页面正在卸载，而 fetch 在卸载时会被
 * 取消，sendBeacon 是浏览器替你保证送出的。
 */

/** 同一份错误在设定的时间窗里只报一次。 */
const DEDUPE_MS = 3 * 60_000;

/** 一次会话最多报多少条。到顶之后不再发。 */
const MAX_PER_SESSION = 40;

/** 摘要长度上限。与服务端对齐，不要指望服务端替你截。 */
const MAX_MESSAGE = 200;

const recent = new Map<string, number>();
let sent = 0;

function report(level: "error" | "warning", event: string, message: string): void {
  if (sent >= MAX_PER_SESSION) return;

  const key = `${event}:${message}`;
  const now = Date.now();
  const last = recent.get(key);

  if (last !== undefined && now - last < DEDUPE_MS) return;

  recent.set(key, now);
  sent += 1;

  const payload = JSON.stringify({
    level,
    event,
    message: message.slice(0, MAX_MESSAGE),
  });

  try {
    if (typeof navigator.sendBeacon === "function") {
      navigator.sendBeacon(
        "/api/logs/ui",
        new Blob([payload], { type: "application/json" }),
      );

      return;
    }
  } catch {
    /* 退回 fetch，由下面一行兜住。 */
  }

  void fetch("/api/logs/ui", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: payload,
    keepalive: true,
  }).catch(() => {
    /* 报错的路本身出错时不再往下报，否则会递归。 */
  });
}

export function UiLogReporter() {
  React.useEffect(() => {
    const onError = (event: ErrorEvent) => {
      /* 跨域脚本的错误在浏览器里显示为 Script error.，并无可用信息。 */
      report("error", "ui.windowError", event.message || "脚本报错");
    };

    const onRejection = (event: PromiseRejectionEvent) => {
      const reason = event.reason;

      report(
        "error",
        "ui.unhandledRejection",
        reason instanceof Error ? reason.message : String(reason),
      );
    };

    const onResourceError = (event: Event) => {
      const target = event.target;

      /*
        资源加载失败也走 error 事件，但不冒泡、只能靠捕获阶段拿。该种在三类里最常见
        （某个图片 404），单独给一个事件名，好在后台按事件名分辨。
      */
      if (target instanceof HTMLElement && target !== (window as unknown as HTMLElement)) {
        report("warning", "ui.resourceError", `${target.tagName} ${target.getAttribute("src") ?? ""}`.trim());
      }
    };

    window.addEventListener("error", onError);
    window.addEventListener("unhandledrejection", onRejection);
    window.addEventListener("error", onResourceError, true);

    return () => {
      window.removeEventListener("error", onError);
      window.removeEventListener("unhandledrejection", onRejection);
      window.removeEventListener("error", onResourceError, true);
    };
  }, []);

  return null;
}
