import { newBlockId, type PageMomentBlock } from "./contract";

/**
 * 瞬息卡片块的数据部分。
 *
 * 前台视图在 `moment-block-view.tsx`（服务端，渲染时查库），后台编辑器在
 * `moment-block-editor.tsx`（客户端）。本文件只保留契约要求的 TYPE、emptyBlock 与
 * parseBlock，不 import 服务端查询链，因此可以进入客户端模块图。
 */

export const TYPE = "moment" as const;

export function emptyBlock(): PageMomentBlock {
  return { id: newBlockId(), type: TYPE, momentId: "" };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** 形状兜底。标识格式与长度由 `values.ts` 的存储边界校验负责。 */
export function parseBlock(value: unknown): PageMomentBlock | null {
  if (!isRecord(value)) return null;
  if (value.type !== TYPE) return null;
  if (typeof value.id !== "string" || value.id.trim() === "") return null;
  if (typeof value.momentId !== "string") return null;

  return {
    id: value.id.trim(),
    type: TYPE,
    momentId: value.momentId.trim(),
  };
}

export { MomentBlockEditor } from "./moment-block-editor";
