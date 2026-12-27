"use client";

import { BrandLoader } from "@/components/perf/brand-loader";
import {
  DEFAULT_QUOTE,
  LOADER_STYLE_IDS,
  clampGlow,
  type LoaderStyle,
} from "@/lib/settings/loading";
import { cn } from "@/lib/utils";

/**
 * 「加载」那一组的实时预览。
 *
 * ── 它为什么在客户端组件里面 ────────────────────────────────────────────
 * 预览要跟着**草稿**走：站主换一种样式、关掉进度条，这一块要当场变，而不是保存
 * 之后才变。而草稿状态活在那张表单里 —— 所以预览必须是那张表单的**一部分**，
 * 不能由外面作为 prop 传进来（函数横跨 RSC 边界传不过去，而传元素就拿不到草稿）。
 *
 * 于是 `SettingsSectionForm` 开了一个「预览种类」的插槽，页面传一个字符串进来，
 * 表单自己按那个字符串渲染对应的预览。**四项设置仍然走通用渲染器** ——
 * 不必为了加一块预览就把整组设置重写一遍。
 *
 * ── 真的加载态不这么做 ──────────────────────────────────────────────────
 * 真的加载态不读设置，由 `<html data-loader>` 与 CSS 挑（见 `globals.css`）。
 * 那是为了水合之前就是对的。预览没有这个问题：它只在设置页里出现，那时早就水合完了。
 */
export function LoadingPreview({
  style,
  bar,
  quote,
  glow,
  className,
}: {
  style: LoaderStyle;
  bar: boolean;
  quote: boolean;
  /** 辉光强度（百分数，不带单位）。草稿值，直接盖到这一格的变量上。 */
  glow: number;
  className?: string;
}) {
  return (
    <div className={cn("flex flex-col gap-2", className)}>
      <span className="text-xs text-muted-foreground">预览</span>

      <div
        /*
          ⚠️ 外框带上 `tint-page`：这一格就是页面的一小块，辉光要跟着走。
          不带的话，晨昏主题下它会是一块不跟着变的死色 —— 与骨架屏那层遮罩
          是同一类失误。
        */
        className="tint-page overflow-hidden rounded-lg border border-border bg-background"
        /*
          ⚠️ 把草稿里的强度盖在**这一格**上。

          不盖的话，预览里的光晕是页面当前那一档（保存过的那个值），拖滑动条时
          预览不动 —— 而那正是这一格存在的意义。
        */
        style={{ "--loading-glow": glow } as React.CSSProperties}
      >
        <BrandLoader
          style={style}
          showBar={bar}
          quote={quote ? DEFAULT_QUOTE : null}
          /*
            预览不许它撑出 80px 的上下留白 —— 那在设置页里会把整组设置推下去。
          */
          className="gap-4 py-8"
        />
      </div>
    </div>
  );
}

/** 把草稿里那三个值读成预览要的形状。认不出来的一律退回默认（雷达、开、开）。 */
export function readPreviewValues(values: {
  /*
    ⚠️ 收 `unknown` 而不是 `string | boolean`：表单里那个值的联合类型还包含数组
    （多选那几种控件），而这里只关心「是不是那三个值之一」。收窄的入参会让调用方
    被迫先做一次与它无关的窄化。
  */
  loaderStyle?: unknown;
  loadingBar?: unknown;
  loadingQuote?: unknown;
  loadingGlow?: unknown;
}): { style: LoaderStyle; bar: boolean; quote: boolean; glow: number } {
  const style = values.loaderStyle;

  return {
    style:
      typeof style === "string" &&
      (LOADER_STYLE_IDS as readonly string[]).includes(style)
        ? (style as LoaderStyle)
        : "radar",
    bar: values.loadingBar !== false,
    quote: values.loadingQuote !== false,
    glow: clampGlow(values.loadingGlow),
  };
}
