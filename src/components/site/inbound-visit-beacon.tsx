"use client";

import { usePathname } from "next/navigation";
import * as React from "react";

import { recordInboundVisit } from "@/lib/actions/traffic";

/**
 * 前台入站信标。
 *
 * 每个前台页面进入时向服务端写一条入站事件（匿名、按网段每小时限流）。由
 * `components/site-shell.tsx` 渲染，控制台与协议端点不经过该外壳，因此不会误发。
 *
 * 三条约定：
 *   1. pathname 变化触发一次，不在每次渲染时发送。
 *   2. 同一路径在本会话内只发一次：客户端前进后退或快速切换回来时不重复计数。
 *   3. 不等待结果，也不处理失败。限流（`RATE_LIMITED`）与路径校验
 *      （`VALIDATION`）都属于预期结果，静默忽略即可。
 */
export function InboundVisitBeacon() {
  const pathname = usePathname();
  const sent = React.useRef<Set<string>>(new Set());

  React.useEffect(() => {
    if (!pathname || sent.current.has(pathname)) return;

    sent.current.add(pathname);

    void recordInboundVisit({
      with: {
        path: pathname,
        referrer:
          document.referrer === "" ? null : document.referrer,
      },
    }).catch(() => {
      // 网络失败或服务端异常时不重试：统计事件允许丢失，且重试会放大写入。
    });
  }, [pathname]);

  return null;
}
