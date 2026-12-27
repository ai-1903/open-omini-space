import * as React from "react";

import { cn } from "@/lib/utils";

/**
 * 首页「自定义 iframe」模块。
 *
 * 信任模型：url 由站长填写。除协议白名单外不做来源校验，因此只适合
 * 嵌入可信站点。
 *
 * 安全约束：
 * - url 仅接受 http/https；javascript:、data:、file: 等协议返回 null；
 * - sandbox 不授予 top navigation、弹窗、表单提交与下载；
 * - 保留 allow-scripts 与 allow-same-origin，供同源页面执行脚本并访问
 *   自身存储；两者同时存在时同源页面可以跳出 sandbox，故仅在可信站点
 *   上使用；需要更严约束时删除 allow-same-origin；
 * - loading=lazy 推迟加载；referrerPolicy 限制来源信息泄漏；
 * - title 供读屏软件描述嵌入区域，传入空白时使用固定兜底文案。
 *
 * 服务端组件：无 "use client"、无状态，props 均为可序列化值。
 */

/** 高度下限与上限，避免模块压扁或占满整屏。 */
const MIN_HEIGHT = 160;
const MAX_HEIGHT = 720;
/** 未传入或非法高度时使用的默认值。 */
const DEFAULT_HEIGHT = 360;
/** 标题为空白时的兜底文案。 */
const DEFAULT_TITLE = "嵌入内容";

/**
 * sandbox 令牌。
 *
 * 只保留 allow-scripts 与 allow-same-origin：
 * top navigation、popups、forms、downloads 默认全部禁止。
 * 两者同时开放时，同源页面可以通过脚本移除自身 sandbox，
 * 故该组合只适用于可信站点，见文件头。
 */
const SANDBOX_TOKENS = "allow-scripts allow-same-origin";

/** 限制 Referer 泄漏，同时保留跨域所需的来源信息。 */
const REFERRER_POLICY = "strict-origin-when-cross-origin";

function normaliseHeight(value: number | undefined): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return DEFAULT_HEIGHT;
  }

  return Math.min(MAX_HEIGHT, Math.max(MIN_HEIGHT, Math.round(value)));
}

/**
 * 协议白名单。
 *
 * 使用 URL 解析而不是前缀匹配：前缀匹配会把 `javascript:` 之外的
 * 变形写法漏过去，也会误判 `http://` 与 `https://` 之外的合法协议。
 */
function normaliseUrl(value: string): string | null {
  const raw = typeof value === "string" ? value.trim() : "";

  if (raw === "") return null;

  try {
    const parsed = new URL(raw);

    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }

    return parsed.toString();
  } catch {
    // 非法地址不渲染，由调用方决定空位如何处理。
    return null;
  }
}

export type CustomIframeModuleProps = {
  /** 嵌入页地址，仅接受 http/https。 */
  url: string;
  /** 读屏软件使用的标题。 */
  title: string;
  /** 高度像素值，超出 160–720 时按边界收拢；省略取 360。 */
  height?: number;
  className?: string;
};

export function CustomIframeModule({
  url,
  title,
  height,
  className,
}: CustomIframeModuleProps) {
  const src = normaliseUrl(url);

  // 非法地址与空白地址一致处理：不渲染，避免空白 iframe 占位。
  if (src === null) return null;

  const label =
    typeof title === "string" && title.trim() !== ""
      ? title.trim()
      : DEFAULT_TITLE;
  const frameHeight = normaliseHeight(height);

  return (
    <div className={cn("min-w-0", className)} data-home-module="custom-iframe">
      <iframe
        src={src}
        title={label}
        loading="lazy"
        referrerPolicy={REFERRER_POLICY}
        sandbox={SANDBOX_TOKENS}
        className="block w-full rounded-lg border border-border"
        style={{ height: frameHeight }}
      />
    </div>
  );
}
