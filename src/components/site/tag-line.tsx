"use client";

import * as React from "react";

import { cn } from "@/lib/utils";

/**
 * 一行放不下时的标签行。
 *
 * 小屏文章行的第三行由年份、分类、标签共用，而标签数量不定：五个长标签会把行撑到
 * 换行，四行版式因此变成五行、六行，行高不齐。放不下的标签不显示，末尾标一个 +N。
 *
 * 为什么必须量，不能按字数估：标签是中文（一个字一份宽）与英文（差两倍以上）混排
 * 的，按字符数估出来的截断在真机上总差一两个 —— 估多时 +N 被挤掉，估少时右边缘
 * 空出一块。此处量每个标签的实际渲染宽度，并跟随容器宽度重算（旋转屏幕、字体加载
 * 完成、字体档位切换都会改宽度）。
 *
 * 为什么另起一份量尺节点：第一版直接量可见的该些标签，而被收起的标签
 * display:none 之后 offsetWidth 是 0 —— 于是全部「放得下」，+N 消失，下一帧又量到
 * 全部，两个方向来回跳。量尺节点里永远放着全部标签（invisible 而不是 hidden，
 * 宽度照算），量出的数与可见该份收没收起无关。
 *
 * 服务端渲染该版同样是「全部标签 + 不可见」：无 JS 时该行会少显示一些标签，
 * 但不会少内容（标题与摘要都在），也不会把 +N 算错。
 */
export function TagLine({
  tags,
  className,
}: {
  tags: readonly string[];
  className?: string;
}) {
  const boxRef = React.useRef<HTMLSpanElement | null>(null);
  const rulerRef = React.useRef<HTMLSpanElement | null>(null);

  const [visible, setVisible] = React.useState<number>(tags.length);
  const [measured, setMeasured] = React.useState(false);

  React.useLayoutEffect(() => {
    const box = boxRef.current;
    const ruler = rulerRef.current;
    if (!box || !ruler) return;

    const measure = () => {
      const available = box.clientWidth;
      const items = Array.from(ruler.querySelectorAll<HTMLElement>("[data-tag]"));
      const probe = ruler.querySelector<HTMLElement>("[data-probe]");

      if (items.length === 0) {
        setVisible(tags.length);
        setMeasured(true);
        return;
      }

      if (available === 0) return;

      /*
        给 +N 预留的宽度用探针量：探针写的是两位数假标签，比真标签宽 ——
        宁可少放一个标签，也不让 +N 被裁掉半个字。
      */
      const reserve = probe ? probe.offsetWidth : 0;

      let used = 0;
      let fit = 0;

      for (const [index, item] of items.entries()) {
        const width = item.offsetWidth;
        const step = (fit === 0 ? 0 : GAP_PX) + width;
        const needsMore = index < items.length - 1;

        if (used + step + (needsMore ? GAP_PX + reserve : 0) <= available) {
          used += step;
          fit += 1;
          continue;
        }

        break;
      }

      setVisible(fit);
      setMeasured(true);
    };

    measure();

    const observer = new ResizeObserver(measure);
    observer.observe(box);

    /*
      字体晚到会改变每个标签的宽度（回退字体与站点字体不同宽），量一次不够准。
      fonts.ready 之后重量一次；旧浏览器无该属性时跳过。
    */
    void document.fonts?.ready.then(measure).catch(() => undefined);

    return () => observer.disconnect();
  }, [tags]);

  const hidden = Math.max(tags.length - visible, 0);

  return (
    <span
      ref={boxRef}
      className={cn(
        "relative flex min-w-0 flex-1 items-center overflow-hidden",
        className,
      )}
      style={{ columnGap: `${GAP_PX}px` }}
    >
      {/*
        量尺：全部标签 + +88 探针。invisible 仍参与布局，宽度为真；absolute 让量尺
        不占可见该份的位置。
      */}
      <span
        ref={rulerRef}
        aria-hidden
        className="invisible absolute top-0 left-0 flex items-center whitespace-nowrap"
        style={{ columnGap: `${GAP_PX}px` }}
      >
        {tags.map((tag, index) => (
          <span key={`ruler-${tag}-${index}`} data-tag className="shrink-0">
            {tag}
          </span>
        ))}
        <span data-probe className="shrink-0">
          +88
        </span>
      </span>

      <span
        className={cn(
          "flex min-w-0 items-center overflow-hidden whitespace-nowrap",
          !measured && "invisible",
        )}
        style={{ columnGap: `${GAP_PX}px` }}
      >
        {tags.slice(0, visible).map((tag, index) => (
          <span key={`${tag}-${index}`} data-tag className="shrink-0">
            {tag}
          </span>
        ))}

        {hidden > 0 ? (
          <span className="shrink-0 tabular-nums">+{hidden}</span>
        ) : null}
      </span>
    </span>
  );
}

/** 标签之间的间距，与 gap-x-1.5（0.375rem）对齐。 */
const GAP_PX = 6;
