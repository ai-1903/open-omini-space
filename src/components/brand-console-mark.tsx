"use client";

import { useEffect } from "react";

import { PROJECT_NAME } from "@/lib/brand";
import { APP_BUILD_ID, APP_VERSION } from "@/lib/version";

/**
 * 浏览器控制台里的品牌水印。
 *
 * 每次整页加载打印一次：整页刷新会重新挂载根布局，客户端导航不会 —— 用 window 上的
 * 标记兜底，避免 React 严格模式或重复挂载打印两次。样式随深浅主题取色，不读取任何
 * 站点设置，也不向页面插入元素。
 */

const MARK_KEY = "__iceryaConsoleMarked";

/** 只含 ASCII 的 "AIR SPACE" 字标，控制台里按字符画打印。 */
const LOGO = [
  "  █████╗ ██╗██████╗     ███████╗██████╗  █████╗  ██████╗███████╗",
  " ██╔══██╗██║██╔══██╗    ██╔════╝██╔══██╗██╔══██╗██╔════╝██╔════╝",
  " ███████║██║██████╔╝    ███████╗██████╔╝███████║██║     █████╗",
  " ██╔══██║██║██╔══██╗    ╚════██║██╔═══╝ ██╔══██║██║     ██╔══╝",
  " ██║  ██║██║██║  ██║    ███████║██║     ██║  ██║╚██████╗███████╗",
  " ╚═╝  ╚═╝╚═╝╚═╝  ╚═╝    ╚══════╝╚═╝     ╚═╝  ╚═╝ ╚═════╝╚══════╝",
].join("\n");

export function BrandConsoleMark() {
  useEffect(() => {
    if (typeof window === "undefined") return;

    const scope = window as unknown as Record<string, unknown>;
    if (scope[MARK_KEY] === true) return;
    scope[MARK_KEY] = true;

    const dark = document.documentElement.classList.contains("dark");
    const accent = dark ? "#9db0ff" : "#4c5bd4";
    const muted = dark ? "#8b8f98" : "#6b7280";
    const build = APP_BUILD_ID === "" ? "" : ` · build ${APP_BUILD_ID}`;

    console.log(
      `%c${LOGO}`,
      `color:${accent};font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;line-height:1.15`,
    );
    console.log(
      `%c${PROJECT_NAME} ${APP_VERSION}${build}`,
      `color:${muted};font-size:11px;letter-spacing:0.08em`,
    );
  }, []);

  return null;
}
