import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

import type {
  PageBlock,
  PageBlockSpacing,
  PageBlockType,
  PageBlockWidth,
} from "./contract";
import { PageBlockView } from "./views";
import { parsePageBlocks } from "./values";

const FULL_BLEED_DEFAULT_TYPES = new Set<PageBlockType>([
  "hero",
  "banner",
  "marquee",
  "showcaseStrip",
]);

export function defaultBlockWidth(type: PageBlockType): PageBlockWidth {
  return FULL_BLEED_DEFAULT_TYPES.has(type) ? "full" : "regular";
}

const WIDTH_WRAPPER_CLASS: Record<PageBlockWidth, string> = {
  compact: "mx-auto w-full max-w-3xl px-4 sm:px-6",
  regular: "mx-auto w-full max-w-[60.5rem] px-4 sm:px-6",
  wide: "mx-auto w-full max-w-7xl px-4 sm:px-6",
  full: "w-full",
};

const SPACING_CLASS: Record<PageBlockSpacing, string> = {
  none: "py-0",
  compact: "py-4 sm:py-5",
  regular: "py-6 sm:py-8",
  relaxed: "py-10 sm:py-14",
};

/**
 * 前台块列表。
 *
 * 每个块按自身的 `common.width`（紧凑 / 常规 / 更宽 / 通栏）与 `common.spacing`
 * 独立排布，避免单一版心锁死通栏块或用 `100vw` 导致横向溢出。
 */
export function PageBlocksView({ value }: { value: unknown }): ReactNode {
  const parsed = parsePageBlocks(value);

  if (parsed === null || parsed.blocks.length === 0) return null;

  return (
    <div className="flex w-full flex-col">
      {parsed.blocks.map((block: PageBlock, index: number) => {
        const width: PageBlockWidth =
          block.common?.width ?? defaultBlockWidth(block.type);
        const spacing: PageBlockSpacing =
          block.common?.spacing ??
          (index === 0 && width === "full" ? "none" : "regular");
        const anchor = block.common?.anchor?.trim() || undefined;

        return (
          <div
            key={block.id}
            id={anchor}
            data-page-block=""
            data-block-type={block.type}
            data-block-width={width}
            data-hide-toc={block.common?.showToc === false ? "true" : undefined}
            data-immersive-first-block={index === 0 ? "true" : undefined}
            className={cn(
              "scroll-mt-20",
              SPACING_CLASS[spacing],
              WIDTH_WRAPPER_CLASS[width],
            )}
          >
            <PageBlockView block={block} />
          </div>
        );
      })}
    </div>
  );
}
