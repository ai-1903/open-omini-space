import * as React from "react";

import { cn } from "@/lib/utils";

/**
 * 首页「自定义 HTML」模块。
 *
 * 信任模型：html 只允许由站长在后台填写。内容可信是本模块成立的前提，
 * 本组件不承诺抵御恶意输入，也不执行全量白名单消毒。
 *
 * 基本降级（最低限度的防线，不是安全保证）：
 * - 移除脚本标签及未闭合的脚本标签残片；
 * - 移除 on* 事件属性；
 * - 移除 javascript: 与 vbscript: 协议的链接、表单动作与资源地址；
 * - 移除 iframe/object/embed 外部文档标签（独立 iframe 模块是嵌入入口）；
 * - 移除 base 标签与 meta refresh。
 * 上述规则以正则实现，无法覆盖实体编码、变形标记等绕过方式；
 * 真正的边界在写入侧：该字段只对站长开放，后台不提供任意用户编辑入口。
 *
 * 渲染方式：容器 + dangerouslySetInnerHTML。改用 React 节点需引入 HTML
 * 解析器（新增依赖），与项目约定冲突；若日后需要更强消毒，应改为
 * 白名单解析器，而不是继续叠加正则。
 *
 * 服务端组件：无 "use client"、无状态，props 均为可序列化值。
 */

/** 成对脚本标签。 */
const SCRIPT_PAIR = /<script\b[^>]*>[\s\S]*?<\/script\s*>/gi;
/** 未闭合或孤立的脚本标签。 */
const SCRIPT_TAG = /<\/?script\b[^>]*>/gi;
/** on* 事件属性，引号与无引号两种写法。 */
const EVENT_ATTR = /\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi;
/** 可执行协议的属性值。 */
const SCRIPT_URL_ATTR =
  /\s(?:href|src|action|formaction|xlink:href)\s*=\s*(?:"\s*(?:java|vb)script:[^"]*"|'\s*(?:java|vb)script:[^']*'|(?:java|vb)script:[^\s>]*)/gi;
/** iframe 内联文档属性，可绕过脚本禁令。 */
const SRCDOC_ATTR = /\ssrcdoc\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi;
/** 成对外部文档标签，连同回退内容一并移除。 */
const EMBED_PAIR = /<(?:iframe|object)\b[^>]*>[\s\S]*?<\/(?:iframe|object)\s*>/gi;
/** 孤立或自闭合的外部文档标签。 */
const EMBED_TAG = /<\/?(?:iframe|object|embed)\b[^>]*>/gi;
/** base 标签会改写文档内相对地址的解析基准。 */
const BASE_TAG = /<base\b[^>]*>/gi;
/** meta refresh 会触发自动跳转。 */
const META_REFRESH =
  /<meta\b[^>]*http-equiv\s*=\s*(?:"\s*refresh\s*"|'\s*refresh\s*'|refresh)[^>]*>/gi;

/**
 * 基本降级。顺序有意义：先移除成对脚本标签，再清理孤立标签，
 * 避免只删掉起始标签后脚本正文被当作普通文本保留下来。
 */
function scrubHtml(source: string): string {
  let html = source;

  html = html.replace(SCRIPT_PAIR, "");
  html = html.replace(SCRIPT_TAG, "");
  html = html.replace(EVENT_ATTR, "");
  html = html.replace(SRCDOC_ATTR, "");
  html = html.replace(EMBED_PAIR, "");
  html = html.replace(EMBED_TAG, "");
  html = html.replace(BASE_TAG, "");
  html = html.replace(META_REFRESH, "");
  html = html.replace(SCRIPT_URL_ATTR, "");

  return html;
}

export type CustomHtmlModuleProps = {
  /** 站长填写并已保存的 HTML 片段。 */
  html: string;
  className?: string;
};

export function CustomHtmlModule({ html, className }: CustomHtmlModuleProps) {
  const source = typeof html === "string" ? html.trim() : "";

  // 空白模块不占用首页版面。
  if (source === "") return null;

  const sanitized = scrubHtml(source).trim();

  // 降级后只剩空白时同样不渲染。
  if (sanitized === "") return null;

  /*
    信任边界标记：该内容来自站长字段，且只经过上述基本降级，
    与正文的白名单消毒不是同一等级。样式与排查都按此属性识别。
  */
  return (
    <div
      className={cn("min-w-0", className)}
      data-home-module="custom-html"
      data-trusted-content="admin-html"
      dangerouslySetInnerHTML={{ __html: sanitized }}
    />
  );
}
