/**
 * `ai-app-shell.ts` 的桩，供不携带 AI 模块的构建使用。
 *
 * 外壳清单为空；锚点回退到 AI 原本插入的位置 `/dashboard/gallery`。不能留空串：
 * Linker 的 `mainEntry.after` 同样指向该位置，而 `lib/nav.ts` 在锚点找不到时不会插入
 * 该入口 —— 空锚点会使 Linker 与 AI 一同从侧边栏消失。回退到「照片」之后与 AI
 * 缺席时的版面一致（AI 存在时紧跟在「照片」之后，Linker 再顺延到 AI 之后）。
 */

import type { AppShell } from "@/lib/app-shell";

export const AI_APP_SHELLS: readonly AppShell[] = [];

export const AI_ENTRY_ANCHOR = "/dashboard/gallery";
