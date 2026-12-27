import {
  newBlockId,
  PAGE_AGGREGATE_LAYOUTS,
  PAGE_AGGREGATE_MODES,
  PAGE_AGGREGATE_SORTS,
  PAGE_AGGREGATE_SOURCES,
  type PageAggregateBlock,
  type PageAggregateLayout,
  type PageAggregateMode,
  type PageAggregateShow,
  type PageAggregateSort,
  type PageAggregateSource,
} from "./contract";

/**
 * 内容列表块的数据部分。
 *
 * 前台视图在 `aggregate-block-view.tsx`（服务端，渲染时查库），后台编辑器在
 * `aggregate-block-editor.tsx`（客户端）。本文件只保留契约要求的 TYPE、emptyBlock
 * 与 parseBlock，不 import 服务端查询链，因此可以进入客户端模块图。
 */

export const TYPE = "aggregate" as const;

export function emptyBlock(): PageAggregateBlock {
  return {
    id: newBlockId(),
    type: TYPE,
    source: "article",
    mode: "manual",
    itemIds: [],
    categoryIds: [],
    sort: "newest",
    limit: 5,
    layout: "list",
    show: {
      cover: true,
      excerpt: true,
      date: true,
      category: true,
      likes: true,
    },
    moreHref: "",
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readIdentifier(value: unknown): string | null {
  if (typeof value !== "string") return null;

  const id = value.trim();

  return id === "" ? null : id;
}

function readStringArray(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null;

  const result: string[] = [];

  for (const entry of value) {
    if (typeof entry !== "string") return null;

    const id = entry.trim();
    if (id !== "") result.push(id);
  }

  return result;
}

function readShow(value: unknown): PageAggregateShow | null {
  if (!isRecord(value)) return null;

  const keys = ["cover", "excerpt", "date", "category", "likes"] as const;
  const show = {} as PageAggregateShow;

  for (const key of keys) {
    if (typeof value[key] !== "boolean") return null;
    show[key] = value[key];
  }

  return show;
}

/** 形状兜底。长度、协议与数量由 `values.ts` 的存储边界校验负责。 */
export function parseBlock(value: unknown): PageAggregateBlock | null {
  if (!isRecord(value)) return null;

  const id = readIdentifier(value.id);
  if (id === null || value.type !== TYPE) return null;

  if (!(PAGE_AGGREGATE_SOURCES as readonly unknown[]).includes(value.source)) {
    return null;
  }
  if (!(PAGE_AGGREGATE_MODES as readonly unknown[]).includes(value.mode)) {
    return null;
  }
  if (!(PAGE_AGGREGATE_SORTS as readonly unknown[]).includes(value.sort)) {
    return null;
  }
  if (!(PAGE_AGGREGATE_LAYOUTS as readonly unknown[]).includes(value.layout)) {
    return null;
  }

  const itemIds = readStringArray(value.itemIds);
  const categoryIds = readStringArray(value.categoryIds);
  if (itemIds === null || categoryIds === null) return null;

  if (typeof value.limit !== "number" || !Number.isInteger(value.limit)) {
    return null;
  }

  const show = readShow(value.show);
  if (show === null) return null;

  if (typeof value.moreHref !== "string") return null;

  return {
    id,
    type: TYPE,
    source: value.source as PageAggregateSource,
    mode: value.mode as PageAggregateMode,
    itemIds,
    categoryIds,
    sort: value.sort as PageAggregateSort,
    limit: value.limit,
    layout: value.layout as PageAggregateLayout,
    show,
    moreHref: value.moreHref.trim(),
  };
}

export { AggregateBlockEditor } from "./aggregate-block-editor";
