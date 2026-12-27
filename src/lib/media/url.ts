import * as React from "react";

/**
 * 媒体地址的唯一解析入口。
 *
 * 数据库保存站内相对路径（`/uploads/...`），而表单校验、头像字段与复制/下载入口
 * 需要完整地址。各组件分别拼 `siteUrl + path` 会拼出双斜杠、漏掉协议，或者在已是
 * 绝对地址时再拼一次；本文件把规则收在一处。
 *
 * 规则：
 *   - 空值返回空串；
 *   - `http(s)://`、`data:`、`blob:` 原样返回；
 *   - 以 `//` 开头的地址：有 base 时补协议，否则原样交给浏览器；
 *   - 站内路径（`/…` 或不带前导斜杠）拼 base 的 origin；无 base 时退回运行时
 *     `window.location.origin`，仍无可用 origin 则返回相对路径（SSR 首屏）。
 *
 * `base` 可以是站点地址（通常为 `getSiteConfig().url`）、请求 origin，或者任何
 * http(s) 地址；只取 origin，忽略 path。
 */
export function mediaUrl(
  value: string | null | undefined,
  base?: string | null,
): string {
  if (value === null || value === undefined) return "";

  const trimmed = value.trim();
  if (trimmed === "") return "";

  if (/^(https?:)?\/\//i.test(trimmed) || /^(data|blob):/i.test(trimmed)) {
    if (trimmed.startsWith("//")) {
      const configured = mediaOrigin(base);
      if (configured === "") return trimmed;
      const protocol = new URL(configured).protocol || "https:";
      return `${protocol}${trimmed}`;
    }

    return trimmed;
  }

  const origin = originOf(base);
  const path = trimmed.startsWith("/") ? trimmed : `/${trimmed}`;

  return origin === "" ? path : `${origin}${path}`;
}

/** 别名：让「展示绝对地址」的调用点读起来更明确。 */
export const absoluteMediaUrl = mediaUrl;

/** 取一个地址的 origin；非法/空值返回空串。 */
export function mediaOrigin(base?: string | null): string {
  if (base === null || base === undefined) return "";
  const trimmed = base.trim();
  if (trimmed === "") return "";

  try {
    return new URL(trimmed).origin;
  } catch {
    return "";
  }
}

function originOf(base?: string | null): string {
  const configured = mediaOrigin(base);
  if (configured !== "") return configured;
  if (typeof window === "undefined") return "";

  return window.location.origin;
}

function subscribeNoop() {
  return () => {};
}

/**
 * 给客户端组件用的展示值：服务端首屏输出原值，水合后切到绝对地址。
 *
 * 直接在渲染里调用 `mediaUrl` 会带来 SSR/CSR 不一致（服务端无可用 origin，客户端有），
 * 用 `useSyncExternalStore` 的 server snapshot 把首帧固定成原值，避免 hydration 警告。
 */
export function useMediaUrl(
  value: string | null | undefined,
  base?: string | null,
): string {
  return React.useSyncExternalStore(
    subscribeNoop,
    () => mediaUrl(value, base),
    () => (value ?? "").trim(),
  );
}
