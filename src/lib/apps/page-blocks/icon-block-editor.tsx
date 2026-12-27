"use client";

import { ImagePickerField } from "@/components/media/image-picker-field";
import { RepeatableList } from "@/components/dashboard/repeatable-list";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  SegmentedPicker,
  type SegmentedOption,
} from "@/components/ui/segmented-picker";

import {
  newItemId,
  type PageIconBlock,
  type PageIconItem,
} from "./contract";

/**
 * 图标块的后台编辑：块级标题、说明、形态与列数，加一组可增删与换位的条目。
 *
 * 条目里的图片走媒体库选择器（kind="icon"），与站内图标用法一致；名称、说明与
 * 链接是普通文本输入。取值全部来自 props.block，本组件不另存副本。
 */

type ColumnValue = "2" | "3" | "4";

const VARIANT_OPTIONS: readonly SegmentedOption<PageIconBlock["variant"]>[] = [
  { value: "portrait", label: "头像样式" },
  { value: "app", label: "图标样式" },
];

const COLUMN_OPTIONS: readonly SegmentedOption<ColumnValue>[] = [
  { value: "2", label: "2 列" },
  { value: "3", label: "3 列" },
  { value: "4", label: "4 列" },
];

function columnCountOf(value: ColumnValue): PageIconBlock["columns"] {
  if (value === "3") return 3;
  if (value === "4") return 4;

  return 2;
}

function columnValueOf(columns: PageIconBlock["columns"]): ColumnValue {
  if (columns === 3) return "3";
  if (columns === 4) return "4";

  return "2";
}

function itemLabel(item: PageIconItem, index: number): string {
  const name = item.name.trim();
  if (name !== "") return name;

  const description = item.description.trim();
  if (description !== "") return description;

  return `第 ${index + 1} 项`;
}

function emptyItem(): PageIconItem {
  return { id: newItemId(), icon: "", name: "", description: "", href: "" };
}

export function IconBlockEditor({
  block,
  onChange,
}: {
  block: PageIconBlock;
  onChange: (next: PageIconBlock) => void;
}) {
  const baseId = `icon-block-${block.id}`;

  function setItems(items: PageIconItem[]): void {
    onChange({ ...block, items });
  }

  function updateItem(index: number, patch: Partial<PageIconItem>): void {
    setItems(
      block.items.map((item, current) =>
        current === index ? { ...item, ...patch } : item,
      ),
    );
  }

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor={`${baseId}-title`}>标题</Label>
          <Input
            id={`${baseId}-title`}
            value={block.title}
            placeholder="选填。"
            onChange={(event) =>
              onChange({ ...block, title: event.target.value })
            }
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`${baseId}-description`}>说明</Label>
          <Input
            id={`${baseId}-description`}
            value={block.description}
            placeholder="选填。"
            onChange={(event) =>
              onChange({ ...block, description: event.target.value })
            }
          />
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <p className="text-sm font-medium">样式</p>
          <SegmentedPicker
            value={block.variant}
            onChange={(variant) => onChange({ ...block, variant })}
            options={VARIANT_OPTIONS}
            ariaLabel="图标样式"
          />
        </div>
        <div className="space-y-1.5">
          <p className="text-sm font-medium">列数</p>
          <SegmentedPicker
            value={columnValueOf(block.columns)}
            onChange={(value) =>
              onChange({ ...block, columns: columnCountOf(value) })
            }
            options={COLUMN_OPTIONS}
            ariaLabel="每行列数"
          />
          <p className="text-xs text-muted-foreground">
            三列以上时头像样式改为纵向排列。
          </p>
        </div>
      </div>

      <div className="space-y-2">
        <div className="space-y-1">
          <p className="text-sm font-medium">条目</p>
          <p className="text-xs text-muted-foreground">
            头像样式裁成圆形头像，同一张图铺在卡片右侧作浅色背景；图标样式在图标框内完整显示。
          </p>
        </div>

        <RepeatableList
          items={block.items}
          onChange={setItems}
          createItem={emptyItem}
          labelOf={itemLabel}
          addLabel="添加条目"
          emptyLabel="尚未添加条目。"
          renderItem={(item, index) => (
            <div className="space-y-3">
              <ImagePickerField
                id={`${baseId}-item-${index}-image`}
                label="图片"
                value={item.icon}
                onChange={(icon) => updateItem(index, { icon })}
                kind="icon"
              />

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor={`${baseId}-item-${index}-name`}>名称</Label>
                  <Input
                    id={`${baseId}-item-${index}-name`}
                    value={item.name}
                    onChange={(event) =>
                      updateItem(index, { name: event.target.value })
                    }
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor={`${baseId}-item-${index}-description`}>
                    说明
                  </Label>
                  <Input
                    id={`${baseId}-item-${index}-description`}
                    value={item.description}
                    onChange={(event) =>
                      updateItem(index, { description: event.target.value })
                    }
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor={`${baseId}-item-${index}-href`}>链接</Label>
                <Input
                  id={`${baseId}-item-${index}-href`}
                  value={item.href}
                  placeholder="https://… 或 /page；留空则条目不可点击。"
                  onChange={(event) =>
                    updateItem(index, { href: event.target.value })
                  }
                />
              </div>
            </div>
          )}
        />
      </div>
    </div>
  );
}
