"use client";

import type * as React from "react";

import { useOptionalToast } from "@/components/feedback/toast";
import { ColorPickerButton, toHexColor } from "@/components/ui/color-picker";
import { parseSmartColorPaste } from "@/components/ui/color-picker-paste";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";

/**
 * 一个色值输入：调色板入口 + 十六进制文本框。
 *
 * 两个控件并存，分别回答两类需求：调色板用于挑选新颜色，文本框用于粘贴设计稿中的
 * 精确值。带 `name` 的文本框为提交来源，提交值始终取自该框内的字面量；调色板仅向
 * 文本框写入。
 *
 * 取色入口指向共用调色板 `ui/color-picker`（全部选色区域统一使用）：开源取色器
 * 调整色相 / 饱和度 / 明度 / 不透明度，下方提供项目预设。此前此处挂载原生
 * `<input type="color">`，仅含系统取色盘，既无项目预设色，也不随主题变化。
 *
 * 本整行控件仅输出实色（6 位）：调用方均为「背景色 / 强调色」类设置项，校验与写库
 * 形状均为 6 位。需要不透明度的调用方直接使用 `ColorPickerButton`。
 */
export function ColorField({
  id,
  name,
  label,
  value,
  onChange,
  error,
  labelClassName,
  className,
}: {
  id: string;
  /** 表单字段名。省略则纯粹是一个受控输入（由外层提交整份草稿）。 */
  name?: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  /** 只影响 `aria-invalid`；错误文案由调用方渲染。 */
  error?: boolean;
  labelClassName?: string;
  className?: string;
}) {
  const toast = useOptionalToast();

  function handlePaste(event: React.ClipboardEvent<HTMLInputElement>) {
    const raw = event.clipboardData.getData("text/plain");
    const parsed = parseSmartColorPaste(raw, "hex");
    if (!parsed.ok) {
      if (parsed.isAdvanced) {
        event.preventDefault();
        toast?.error("未能识别粘贴的色值", parsed.reason);
      }
      return;
    }
    event.preventDefault();
    onChange(toHexColor({ r: parsed.r, g: parsed.g, b: parsed.b, a: 1 }));
    if (parsed.isAdvanced) {
      toast?.success("已自动识别并填入色值", parsed.formatLabel);
    }
  }

  return (
    <div className={cn("space-y-2", className)}>
      <Label htmlFor={id} className={labelClassName}>
        {label}
      </Label>

      <div className="relative flex items-center">
        <ColorPickerButton
          value={value}
          onChange={onChange}
          label={`${label}调色板`}
          alpha={false}
          className="absolute top-1.5 bottom-1.5 left-1.5 z-10 h-auto! w-auto! aspect-square rounded-[5px]!"
        />
        <Input
          id={id}
          name={name}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          onPaste={handlePaste}
          aria-invalid={error}
          placeholder="#0a0a0f"
          className="pl-9.5! font-mono text-sm"
        />
      </div>
    </div>
  );
}
