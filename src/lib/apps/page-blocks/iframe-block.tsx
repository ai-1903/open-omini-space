import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  iframeRenderProps,
  isPermittedIframeBlock,
} from "@/lib/apps/page-render-plan";

import { newBlockId, type PageIframeBlock } from "./contract";
import { IFRAME_BLOCK_SANDBOX } from "./values";

/**
 * 嵌入网页块。
 *
 * 只接受 https 地址。渲染判据复用 page-render-plan：地址不是 https 或库里的
 * sandbox 为空时跳过该块，其余内容继续渲染。sandbox 取固定常量，库里的值不参与
 * 渲染，后台也不提供编辑入口。
 */

export const TYPE = "iframe" as const;

/** 未填写高度时的高度（CSS 像素）。 */
export const DEFAULT_IFRAME_BLOCK_HEIGHT = 360;

export function emptyBlock(): PageIframeBlock {
  return {
    id: newBlockId(),
    type: TYPE,
    src: "",
    sandbox: IFRAME_BLOCK_SANDBOX,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function parseBlock(value: unknown): PageIframeBlock | null {
  if (!isRecord(value)) return null;
  if (typeof value.id !== "string" || value.id.trim() === "") return null;
  if (value.type !== TYPE) return null;
  if (typeof value.src !== "string") return null;
  if (typeof value.sandbox !== "string" || value.sandbox.trim() === "") {
    return null;
  }
  if (
    value.height !== undefined &&
    (typeof value.height !== "number" || !Number.isInteger(value.height))
  ) {
    return null;
  }

  return {
    id: value.id.trim(),
    type: TYPE,
    src: value.src.trim(),
    sandbox: value.sandbox.trim(),
    ...(value.height === undefined ? {} : { height: value.height }),
  };
}

export function IframeBlockView({ block }: { block: PageIframeBlock }) {
  if (!isPermittedIframeBlock(block)) return null;

  const props = iframeRenderProps(block);

  return (
    <iframe
      src={props.src}
      sandbox={IFRAME_BLOCK_SANDBOX}
      title={props.title}
      referrerPolicy={props.referrerPolicy}
      loading={props.loading}
      className="w-full rounded-xl border border-border/60"
      style={{ height: props.height ?? DEFAULT_IFRAME_BLOCK_HEIGHT }}
    />
  );
}

export function IframeBlockEditor({
  block,
  onChange,
}: {
  block: PageIframeBlock;
  onChange: (next: PageIframeBlock) => void;
}) {
  const srcId = `iframe-block-src-${block.id}`;
  const heightId = `iframe-block-height-${block.id}`;

  function changeHeight(raw: string): void {
    const next = { ...block };
    const parsed = Number.parseInt(raw, 10);

    if (raw.trim() === "" || Number.isNaN(parsed)) {
      delete next.height;
    } else {
      next.height = parsed;
    }

    onChange(next);
  }

  return (
    <div className="space-y-3">
      <div className="space-y-1.5">
        <Label htmlFor={srcId}>网页地址</Label>
        <Input
          id={srcId}
          value={block.src}
          placeholder="https://example.com/embed"
          onChange={(event) => onChange({ ...block, src: event.target.value })}
        />
        <p className="text-xs text-muted-foreground">仅支持 https 地址。</p>
      </div>

      <div className="space-y-1.5">
        <Label htmlFor={heightId}>高度</Label>
        <Input
          id={heightId}
          inputMode="numeric"
          value={block.height === undefined ? "" : String(block.height)}
          placeholder={`默认 ${DEFAULT_IFRAME_BLOCK_HEIGHT}`}
          onChange={(event) => changeHeight(event.target.value)}
        />
        <p className="text-xs text-muted-foreground">
          CSS 像素，留空按默认高度。
        </p>
      </div>
    </div>
  );
}
