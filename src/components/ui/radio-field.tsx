"use client";

import * as React from "react";

import type { SelectOption } from "@/lib/settings/registry";
import { cn } from "@/lib/utils";

/**
 * 单选列表：三五个选项，每项带一句说明。
 *
 * ── 与下拉框的分工 ──────────────────────────────────────────────────────
 * 两者存的是同一种值（一个字符串），差别只在**选的时候能看见多少**。下拉框收起来之后
 * 只剩选中那一项的文字，适合「选哪个都行、看名字就够」的场合；而几档之间要靠说明才能
 * 分辨时，必须一眼看到全部 —— 「显示默认图」与「使用预设图」光看标签分不出区别。
 *
 * ── 值怎么提交 ──────────────────────────────────────────────────────────
 * 单选框**带 `name`**，一组同名，浏览器只会提交被选中的那一个，所以 `formData.getAll`
 * 拿到的是一条 —— 接收端不必区分「选了第一项」和「一个都没选」。
 *（`MediaListField` 用的是另一套：多个隐藏输入，因为那边的值是「全部选中项」。）
 *
 * 用 `<fieldset>` + `<legend>` 而不是 `<label>`：前者本来就是「一组同名单选框」的
 * 语义标签，读屏会把它念成「某某，三选一」；后者只能挂到其中一个控件上。
 */
export function RadioField({
  id,
  name,
  label,
  hint,
  options,
  value,
  onChange,
}: {
  id: string;
  /** 表单字段名。一组单选框共用它。 */
  name: string;
  label: string;
  /** 这一项整体的说明，渲染在选项列表上方。 */
  hint?: string;
  options: readonly SelectOption[];
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <fieldset id={id} className="space-y-3">
      {/*
        `legend` 自带浏览器样式，这里按项目里其余标签的样子重画一遍，让它与别的字段
        看起来是同一层的东西。
      */}
      <legend className="text-sm leading-none font-medium">{label}</legend>
      {hint ? (
        <p className="text-xs text-muted-foreground">{hint}</p>
      ) : null}

      <div className="space-y-2">
        {options.map((option) => {
          const active = option.value === value;

          return (
            <label
              key={option.value}
              className={cn(
                "flex cursor-pointer items-start gap-3 rounded-lg border px-3 py-2.5 transition-colors",
                active
                  ? "border-primary bg-primary/5"
                  : "border-border/70 hover:bg-muted/40",
              )}
            >
              <input
                type="radio"
                name={name}
                value={option.value}
                checked={active}
                onChange={() => onChange(option.value)}
                className="mt-0.5 size-3.5 accent-[var(--primary)]"
              />
              <span className="min-w-0">
                <span className="block text-sm font-medium">{option.label}</span>
                {option.description ? (
                  <span className="mt-0.5 block text-xs text-muted-foreground">
                    {option.description}
                  </span>
                ) : null}
              </span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}
