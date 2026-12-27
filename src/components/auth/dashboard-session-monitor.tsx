"use client";

import { usePathname } from "next/navigation";
import { useEffect } from "react";

import {
  ADMIN_EXPIRED_LOGIN_HREF,
  ADMIN_LOGIN_PATH,
  ADMIN_SESSION_STATUS_PATH,
} from "@/lib/auth/dashboard-routes";

const TIMEOUT_MS = 8_000;
const RETRY_DELAY_MS = 5_000;
const ACTIVE_RECHECK_MS = 60_000;

/** 后台长期打开时，浏览器负责触发检查，服务端负责判定会话。 */
export function DashboardSessionMonitor() {
  const pathname = usePathname();

  useEffect(() => {
    let stopped = false;
    let request: AbortController | undefined;
    let nextCheck: number | undefined;
    let retryTimer: number | undefined;

    async function check(retry = true) {
      if (stopped || request) return;
      window.clearTimeout(retryTimer);

      const controller = new AbortController();
      request = controller;
      const timeout = window.setTimeout(() => controller.abort(), TIMEOUT_MS);

      try {
        const response = await fetch(ADMIN_SESSION_STATUS_PATH, {
          cache: "no-store",
          credentials: "same-origin",
          redirect: "error",
          signal: controller.signal,
        });
        if (stopped) return;

        if (response.status === 401 || response.status === 403) {
          stopped = true;
          window.clearTimeout(nextCheck);
          window.location.replace(
            response.status === 401 ? ADMIN_EXPIRED_LOGIN_HREF : ADMIN_LOGIN_PATH,
          );
          return;
        }

        if (!response.ok) throw new Error("Admin session check failed");

        const payload: unknown = await response.json();
        if (stopped) return;

        if (
          typeof payload !== "object" ||
          payload === null ||
          !("ok" in payload) ||
          payload.ok !== true ||
          !("data" in payload) ||
          typeof payload.data !== "object" ||
          payload.data === null ||
          !("expiresInMs" in payload.data) ||
          typeof payload.data.expiresInMs !== "number" ||
          !Number.isFinite(payload.data.expiresInMs) ||
          payload.data.expiresInMs <= 0
        ) {
          throw new Error("Invalid admin session response");
        }

        window.clearTimeout(nextCheck);
        nextCheck = window.setTimeout(
          () => void check(),
          Math.min(payload.data.expiresInMs, ACTIVE_RECHECK_MS),
        );
      } catch {
        // 焦点检查失败时保留先前安排的检查。临时失败只额外重试一次。
        if (!stopped && retry) {
          retryTimer = window.setTimeout(() => void check(false), RETRY_DELAY_MS);
        }
      } finally {
        window.clearTimeout(timeout);
        request = undefined;
      }
    }

    function checkWhenVisible() {
      if (document.visibilityState === "visible") void check();
    }

    void check();
    document.addEventListener("visibilitychange", checkWhenVisible);
    window.addEventListener("pageshow", checkWhenVisible);
    window.addEventListener("focus", checkWhenVisible);
    window.addEventListener("online", checkWhenVisible);

    return () => {
      stopped = true;
      request?.abort();
      window.clearTimeout(nextCheck);
      window.clearTimeout(retryTimer);
      document.removeEventListener("visibilitychange", checkWhenVisible);
      window.removeEventListener("pageshow", checkWhenVisible);
      window.removeEventListener("focus", checkWhenVisible);
      window.removeEventListener("online", checkWhenVisible);
    };
  }, [pathname]);

  return null;
}
