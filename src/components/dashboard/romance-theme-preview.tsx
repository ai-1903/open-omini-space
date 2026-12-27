"use client";

import { CheckIcon } from "lucide-react";
import * as React from "react";

import type { RomanceDesignTheme } from "@/lib/settings/romance-design";
import { cn } from "@/lib/utils";

/**
 * 页面设计里的主题选择卡。
 *
 * 形态借用 OAuth 的「选择一个账户」列表：一行一张卡，左侧是 CSS 画的版式缩略，
 * 中间是名称与一句描述，右侧是选中圆点。三张卡共用一套行结构，缩略图只靠
 * `data-theme` 区分 —— 不用图片、不依赖真实作品数据。
 *
 * 受控组件：`value` / `onChange`。键盘按 radiogroup 处理：方向键切换并选中、
 * Home / End 到两端，Space / Enter 选中当前项。
 */

export type RomanceThemePreviewProps = {
  value: RomanceDesignTheme;
  onChange: (value: RomanceDesignTheme) => void;
  /** 组名，默认「页面主题」。 */
  ariaLabel?: string;
  disabled?: boolean;
  className?: string;
};

const THEMES: readonly {
  id: RomanceDesignTheme;
  name: string;
  description: string;
}[] = [
  {
    id: "modern",
    name: "现代",
    description: "留白与轻描。书页安静地摊开，信息按行读下去。",
  },
  {
    id: "isekai",
    name: "异次元",
    description: "更浓的画面与描边，像从动画分镜里直接取下来的一页。",
  },
  {
    id: "world",
    name: "世界",
    description: "工业灰底、荧光黄高亮与磁贴排布，整块版面会动起来。",
  },
];

export function RomanceThemePreview({
  value,
  onChange,
  ariaLabel = "页面主题",
  disabled = false,
  className,
}: RomanceThemePreviewProps) {
  const refs = React.useRef<Array<HTMLButtonElement | null>>([]);
  const activeIndex = THEMES.findIndex((theme) => theme.id === value);
  const [focusIndex, setFocusIndex] = React.useState(
    activeIndex >= 0 ? activeIndex : 0,
  );

  function selectAt(index: number) {
    const theme = THEMES[index];
    if (theme === undefined || disabled) return;

    setFocusIndex(index);
    onChange(theme.id);
    refs.current[index]?.focus();
  }

  function onKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    if (disabled) return;

    if (event.key === "ArrowDown" || event.key === "ArrowRight") {
      event.preventDefault();
      selectAt((focusIndex + 1) % THEMES.length);
    } else if (event.key === "ArrowUp" || event.key === "ArrowLeft") {
      event.preventDefault();
      selectAt((focusIndex - 1 + THEMES.length) % THEMES.length);
    } else if (event.key === "Home") {
      event.preventDefault();
      selectAt(0);
    } else if (event.key === "End") {
      event.preventDefault();
      selectAt(THEMES.length - 1);
    } else if (event.key === " " || event.key === "Enter") {
      event.preventDefault();
      selectAt(focusIndex);
    }
  }

  return (
    <div
      role="radiogroup"
      aria-label={ariaLabel}
      aria-disabled={disabled || undefined}
      onKeyDown={onKeyDown}
      className={cn("romance-theme-preview", className)}
    >
      {THEMES.map((theme, index) => {
        const active = theme.id === value;
        const tabbable =
          active || (activeIndex < 0 && index === 0);

        return (
          <button
            key={theme.id}
            ref={(node) => {
              refs.current[index] = node;
            }}
            type="button"
            role="radio"
            aria-checked={active}
            disabled={disabled}
            tabIndex={tabbable ? 0 : -1}
            onClick={() => selectAt(index)}
            onFocus={() => setFocusIndex(index)}
            className="romance-theme-preview-card"
            data-active={active || undefined}
            data-theme={theme.id}
          >
            <span aria-hidden className="romance-theme-preview-thumb">
              <span className="romance-theme-preview-thumb-bar" />
              <span className="romance-theme-preview-thumb-line" />
              <span className="romance-theme-preview-thumb-line" />
              <span className="romance-theme-preview-thumb-line" />
            </span>

            <span className="romance-theme-preview-text">
              <span className="romance-theme-preview-name">{theme.name}</span>
              <span className="romance-theme-preview-description">
                {theme.description}
              </span>
            </span>

            <span
              aria-hidden
              className="romance-theme-preview-check"
              data-checked={active || undefined}
            >
              {active ? <CheckIcon className="size-3.5" strokeWidth={2.5} /> : null}
            </span>
          </button>
        );
      })}
    </div>
  );
}
