"use client";

import { Loader2Icon, RefreshCwIcon } from "lucide-react";
import * as React from "react";

import { Button } from "@/components/ui/button";
import {
  SegmentedPicker,
  type SegmentedOption,
} from "@/components/ui/segmented-picker";

import type { PageMomentBlock } from "./contract";
import { ContentPicker, useMomentPreview } from "./content-picker";

/**
 * 瞬息卡片块的后台编辑：取最新一条，或指定一条。
 *
 * 指定模式用内容选择弹窗，按正文搜索已发布瞬息。取值只来自 props.block，
 * 本组件不另存副本。
 */

type Mode = "latest" | "specified";

const MODE_OPTIONS: readonly SegmentedOption<Mode>[] = [
  { value: "latest", label: "最新一条" },
  { value: "specified", label: "指定一条" },
];

export function MomentBlockEditor({
  block,
  onChange,
}: {
  block: PageMomentBlock;
  onChange: (next: PageMomentBlock) => void;
}) {
  const [pickerOpen, setPickerOpen] = React.useState(false);

  const mode: Mode = block.momentId === "" ? "latest" : "specified";
  const preview = useMomentPreview(block.momentId);

  function changeMode(next: Mode): void {
    if (next === "latest") {
      onChange({ ...block, momentId: "" });
      return;
    }

    if (block.momentId === "") setPickerOpen(true);
  }

  return (
    <div className="space-y-4">
      <div className="space-y-1.5">
        <p className="text-sm font-medium">显示方式</p>
        <SegmentedPicker
          value={mode}
          onChange={changeMode}
          options={MODE_OPTIONS}
          ariaLabel="瞬息卡片的显示方式"
        />
      </div>

      {mode === "latest" ? (
        <p className="rounded-lg border border-dashed border-border/70 px-3 py-4 text-xs text-muted-foreground">
          前台显示发布时间最近的一条瞬息。尚无已发布内容时该块不显示。
        </p>
      ) : (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm font-medium">指定的瞬息</p>

            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setPickerOpen(true)}
              >
                <RefreshCwIcon />
                重新选择
              </Button>
            </div>
          </div>

          {preview === undefined ? (
            <p className="flex items-center gap-2 px-1 py-4 text-xs text-muted-foreground">
              <Loader2Icon className="size-3.5 animate-spin" aria-hidden />
              正在读取已选瞬息
            </p>
          ) : preview === null ? (
            <p className="rounded-lg border border-dashed border-border/70 px-3 py-4 text-center text-xs text-caution">
              指定的瞬息已不存在，请重新选择。
            </p>
          ) : (
            <div className="rounded-lg border border-border/70 px-3 py-2">
              <p className="line-clamp-2 text-sm">
                {preview.preview === "" ? "一条瞬息" : preview.preview}
              </p>
              <p className="mt-1 text-[11px] text-muted-foreground">
                {preview.available
                  ? (preview.publishedAt?.slice(0, 10) ?? "发布时间未知")
                  : "当前不可用，前台不会显示"}
              </p>
            </div>
          )}
        </div>
      )}

      {pickerOpen ? (
        <ContentPicker
          kind="moment"
          initialId={block.momentId}
          onCancel={() => setPickerOpen(false)}
          onConfirm={(momentId) => {
            onChange({ ...block, momentId });
            setPickerOpen(false);
          }}
        />
      ) : null}
    </div>
  );
}
