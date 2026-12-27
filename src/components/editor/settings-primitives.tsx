import * as React from "react";

import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";

/**
 * 编辑器右侧设置栏的两个基本件。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么单独放一个文件
 * ══════════════════════════════════════════════════════════════════════════
 * 它们原本长在 `article-settings.tsx` 里，是那个文件的私有组件。随笔的设置栏要用
 * 同一套外观（管理员 2026-09-13：「侧边工具栏可以参考文章编辑器的侧边栏实现和动画
 * 效果」），而「参考」在这里只有两种落法：复制一份，或者搬出来共用。
 *
 * 复制的问题是它会分家 —— 两个文件的 `Section` 今天一模一样，改一处的间距、改一处的
 * 提示字号，另一处不会跟着变。而那种不一致出现在同一套后台的两块面板之间，读起来像
 * 排版出错，不像两个决定。
 *
 * 这两个是纯粹的排版件（一个分组标题、一行开关），与文章、随笔都没有关系 —— 这正是
 * 它们适合共用的原因。带业务含义的控件不要往这里放：那种组件的共用点会随两条线各自
 * 演化而移动，硬凑到一起反而互相牵制。
 *
 * 这个文件不写 `"use client"` —— 与它原来的位置一致。它只被客户端组件引用，会跟着
 * 那些组件进入客户端边界。
 */

/** 一项设置的小标题。整页十来个控件，没有分隔会糊成一片。 */
export function Section({
  title,
  hint,
  children,
}: {
  title: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <section className="space-y-2 border-t border-border/60 pt-4 first:border-t-0 first:pt-0">
      <div>
        <h3 className="text-xs font-medium">{title}</h3>
        {hint ? (
          <p className="mt-0.5 text-[11px] leading-relaxed text-muted-foreground">
            {hint}
          </p>
        ) : null}
      </div>
      {children}
    </section>
  );
}

/** 一行开关：说明在左，开关在右。 */
export function ToggleRow({
  id,
  label,
  hint,
  checked,
  onCheckedChange,
}: {
  id: string;
  label: string;
  hint?: string;
  checked: boolean;
  onCheckedChange: (next: boolean) => void;
}) {
  return (
    <div className="flex items-start justify-between gap-3">
      <div className="min-w-0">
        <Label htmlFor={id} className="text-xs font-normal">
          {label}
        </Label>
        {hint ? (
          <p className="mt-0.5 text-[11px] leading-relaxed text-muted-foreground">
            {hint}
          </p>
        ) : null}
      </div>
      <Switch
        id={id}
        checked={checked}
        onCheckedChange={onCheckedChange}
        className="mt-0.5"
      />
    </div>
  );
}
