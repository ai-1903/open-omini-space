"use client";

import { ChevronDownIcon } from "lucide-react";
import { useEffect, useState } from "react";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  DEFAULT_READING_FONT,
  READING_FONT_ATTRIBUTE,
  READING_FONTS,
  type ReadingFont,
} from "@/lib/reading-font";

/**
 * 二级导航右侧的字体选择。
 *
 * 收在下拉菜单里，不是把四个档位平铺成一排按钮 —— 平铺的四档在窄一点的屏幕上会把
 * 导航栏挤满，而四选一正是菜单的形状。触发按钮上写当前档位的名字，两三个字，不必
 * 展开就知道现在是什么。
 *
 * 选中的结果写进 html 的 data-reading-font，由 globals.css 一组规则接住 —— **只对带
 * reading-font 类的元素生效**，也就是正文容器。页面标题不跟着换，是有意为之。
 *
 * 不落库也不写 localStorage：重新进来回到默认档。字族属于一次阅读的临时偏好，
 * 不是站点外观。
 */
export function ReadingFontPicker() {
  const [font, setFont] = useState<ReadingFont>(DEFAULT_READING_FONT);

  useEffect(() => {
    document.documentElement.setAttribute(READING_FONT_ATTRIBUTE, font);
  }, [font]);

  const current = READING_FONTS.find((item) => item.id === font);

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <button
            type="button"
            aria-label="正文字体"
            className="inline-flex cursor-pointer items-center gap-0.5 text-[11px] text-muted-foreground transition-colors hover:text-foreground"
          >
            {current?.label}
            <ChevronDownIcon className="size-3 shrink-0" aria-hidden />
          </button>
        }
      />

      <DropdownMenuContent align="end" className="min-w-28">
        <DropdownMenuRadioGroup
          value={font}
          onValueChange={(value) => setFont(value as ReadingFont)}
        >
          {READING_FONTS.map((item) => (
            <DropdownMenuRadioItem key={item.id} value={item.id}>
              {item.label}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
