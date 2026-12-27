"use client";

import { ImagePickerField } from "@/components/media/image-picker-field";
import { RepeatableList } from "@/components/dashboard/repeatable-list";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

import {
  newItemId,
  type PageTimelineBlock,
  type PageTimelineItem,
} from "./contract";

/**
 * 时间线块的后台编辑：一组可增删与换位的节点。
 *
 * 每项填写时间、标题、Markdown 正文与一张图片。时间允许任意文字（例如「大二」），
 * 前台保持 nowrap；图片走媒体库选择器（kind="image"）。取值全部来自 props.block，
 * 本组件不另存副本。
 */

function itemLabel(item: PageTimelineItem, index: number): string {
  const time = item.time.trim();
  if (time !== "") return time;

  const title = item.title.trim();
  if (title !== "") return title;

  return `第 ${index + 1} 项`;
}

function emptyItem(): PageTimelineItem {
  return { id: newItemId(), time: "", title: "", content: "", image: "" };
}

export function TimelineBlockEditor({
  block,
  onChange,
}: {
  block: PageTimelineBlock;
  onChange: (next: PageTimelineBlock) => void;
}) {
  const baseId = `timeline-block-${block.id}`;

  function setItems(items: PageTimelineItem[]): void {
    onChange({ ...block, items });
  }

  function updateItem(index: number, patch: Partial<PageTimelineItem>): void {
    setItems(
      block.items.map((item, current) =>
        current === index ? { ...item, ...patch } : item,
      ),
    );
  }

  return (
    <div className="space-y-2">
      <div className="space-y-1">
        <p className="text-sm font-medium">节点</p>
        <p className="text-xs text-muted-foreground">
          按列表顺序从上到下排列；四项全空的节点不显示。
        </p>
      </div>

      <RepeatableList
        items={block.items}
        onChange={setItems}
        createItem={emptyItem}
        labelOf={itemLabel}
        addLabel="添加节点"
        emptyLabel="尚未添加节点。"
        renderItem={(item, index) => (
          <div className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-[minmax(0,10rem)_minmax(0,1fr)]">
              <div className="space-y-1.5">
                <Label htmlFor={`${baseId}-item-${index}-time`}>时间</Label>
                <Input
                  id={`${baseId}-item-${index}-time`}
                  value={item.time}
                  placeholder="2026-10"
                  onChange={(event) =>
                    updateItem(index, { time: event.target.value })
                  }
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={`${baseId}-item-${index}-title`}>标题</Label>
                <Input
                  id={`${baseId}-item-${index}-title`}
                  value={item.title}
                  onChange={(event) =>
                    updateItem(index, { title: event.target.value })
                  }
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor={`${baseId}-item-${index}-content`}>正文</Label>
              <Textarea
                id={`${baseId}-item-${index}-content`}
                rows={4}
                value={item.content}
                placeholder="支持 Markdown。"
                onChange={(event) =>
                  updateItem(index, { content: event.target.value })
                }
              />
            </div>

            <ImagePickerField
              id={`${baseId}-item-${index}-image`}
              label="图片"
              value={item.image}
              onChange={(image) => updateItem(index, { image })}
              kind="image"
              hint="每个节点最多一张图片，留空表示无图。"
            />
          </div>
        )}
      />
    </div>
  );
}
