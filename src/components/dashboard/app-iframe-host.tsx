"use client";

import { useEffect, useRef, useState } from "react";

import { useToast } from "@/components/feedback/toast";
import { useModal } from "@/components/feedback/modal";
import { requestAppUserToken } from "@/lib/actions/app-bridge";
import {
  appReadPath, appRequestPayload, BRIDGE_PROTOCOL, bridgeRequest, resizePayload, safeSitePath, toastPayload,
} from "@/lib/apps/bridge";

type FrameProps = {
  src: string;
  sandbox: string;
  referrerPolicy: "no-referrer";
  loading: "lazy";
  height: number;
  autoResize: boolean;
};

export function AppIframeHost({
  appId, title, origin, frame, locale,
}: { appId: string; title: string; origin: string; frame: FrameProps; locale: string }) {
  const iframe = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState(frame.height);
  const [frameReady, setFrameReady] = useState(false);
  const modal = useModal();
  const toast = useToast();

  useEffect(() => {
    // 软导航沿用原文档的 CSP，App 宿主需要由独立文档加载。
    const entry = performance.getEntriesByType("navigation")[0];
    if (!entry || !new URL(entry.name).pathname.startsWith("/dashboard/apps/")) {
      window.location.reload();
      return;
    }
    const domain = new URL(origin).hostname.split(".").slice(1).join(".");
    if (window.location.hostname.endsWith(`.${domain}`) || window.location.hostname === domain) return;

    const controller = new AbortController();
    let ready = false;
    let busy = false;
    let lastToastAt = -Infinity;
    let generation = 0;
    let loaded = false;
    const reset = () => {
      if (loaded) ready = false;
      loaded = true;
      generation += 1;
    };
    const onLoad = (event: Event) => {
      if (event.target !== iframe.current) return;
      reset();
      iframe.current?.contentWindow?.postMessage({
        protocol: BRIDGE_PROTOCOL, id: "host-load", type: "event", method: "host:init",
        payload: { ready: false },
      }, origin);
    };

    async function receive(event: MessageEvent<unknown>) {
      const target = iframe.current?.contentWindow;
      if (!target || event.source !== target || event.origin !== origin) return;
      const parsed = bridgeRequest.safeParse(event.data);
      if (!parsed.success) return;
      const { id, type, method, payload } = parsed.data;
      const requestGeneration = generation;
      const reply = (result: { payload: unknown } | { error: { code: string; message: string } }) => {
        if (!controller.signal.aborted && generation === requestGeneration) {
          target.postMessage({ protocol: BRIDGE_PROTOCOL, type: "response", id, method, ...result }, origin);
        }
      };
      const denied = (code = "SCOPE_DENIED", message = "未授权执行此操作。") => reply({ error: { code, message } });

      if (method === "app:ready") {
        ready = true;
        target.postMessage({
          protocol: BRIDGE_PROTOCOL, id, method: "host:init", type: "event",
          payload: { theme: document.documentElement.classList.contains("dark") ? "dark" : "light",
            locale, context: { appId, surface: "dashboard" } },
        }, origin);
        if (type === "request") reply({ payload: null });
        return;
      }
      if (!ready || type !== "request") return;

      if (method === "ui.resize") {
        const resize = resizePayload.safeParse(payload);
        if (!frame.autoResize || !resize.success) return denied();
        setHeight(resize.data.height);
        reply({ payload: null });
      } else if (method === "ui.toast") {
        const notice = toastPayload.safeParse(payload);
        if (!notice.success) return denied("SCHEMA_VALIDATION_FAILED", "通知格式无效。");
        const now = performance.now();
        if (now - lastToastAt < 1000) return denied("RATE_LIMITED", "通知发送过于频繁。");
        lastToastAt = now;
        toast[notice.data.level](notice.data.message, title);
        reply({ payload: null });
      } else if (method === "ui.navigate") {
        const path = safeSitePath(typeof payload === "object" && payload && "path" in payload ? payload.path : null, window.location.origin);
        const appPath = `/dashboard/apps/${appId}`;
        if (!path || (path.pathname !== appPath && !path.pathname.startsWith(`${appPath}/`)) ||
            !/^\/[a-zA-Z0-9._/-]+$/.test(path.pathname)) return denied();
        reply({ payload: null });
        window.location.assign(path);
      } else if (busy) {
        denied("RATE_LIMITED", "上一条请求尚未完成。");
      } else {
        busy = true;
        try {
          if (method === "auth.getUserToken") {
            const approved = await modal.confirm({
              title: "允许读取用户资料",
              description: `「${title}」请求访问您的账号标识、昵称、头像与角色。授权五分钟后失效。`,
            });
            if (!approved || controller.signal.aborted || generation !== requestGeneration) return denied();
            const result = await requestAppUserToken({ for: appId });
            if (result.ok) reply({ payload: result.data });
            else denied();
          } else {
            const input = appRequestPayload.safeParse(payload);
            const url = input.success ? appReadPath(input.data.path, window.location.origin) : null;
            if (!input.success || !url) return denied();
            const { timestamp, nonce, signature, token } = input.data;
            const response = await fetch(url, {
              credentials: "omit",
              cache: "no-store",
              redirect: "error",
              signal: AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]),
              headers: {
                "X-Omini-App-Id": appId,
                "X-Omini-Timestamp": timestamp,
                "X-Omini-Nonce": nonce,
                "X-Omini-Signature": signature,
                ...(token && url.pathname === "/api/v1/user/me" ? { Authorization: `Bearer ${token}` } : {}),
              },
            });
            reply({ payload: await response.json() as unknown });
          }
        } catch {
          denied("BRIDGE_UNAVAILABLE", "App 请求暂不可用。");
        } finally {
          busy = false;
        }
      }
    }

    function listener(event: MessageEvent<unknown>) {
      void receive(event);
    }

    window.addEventListener("message", listener);
    document.addEventListener("load", onLoad, true);
    const mount = requestAnimationFrame(() => setFrameReady(true));
    return () => {
      cancelAnimationFrame(mount);
      controller.abort();
      document.removeEventListener("load", onLoad, true);
      window.removeEventListener("message", listener);
    };
  }, [appId, frame.autoResize, locale, modal, origin, title, toast]);

  if (!frameReady) return <p role="status" className="text-sm text-muted-foreground">正在加载 App。</p>;

  return <iframe ref={iframe} title={title} src={frame.src} sandbox={frame.sandbox}
    referrerPolicy={frame.referrerPolicy} loading={frame.loading} style={{ height }}
    className="w-full rounded-lg border border-border" />;
}
