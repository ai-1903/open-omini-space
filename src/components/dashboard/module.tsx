import type { ReactNode } from "react";

/**
 * 一个模块，以及它上面那个居左的灰色小标题。
 *
 * 一页只有一个模块时不需要这个 —— 那会和页面标题重复。它是给「一页装好几块」用的：
 * 小标题是唯一能说明「下面这块归谁」的东西。
 *
 * 从 `chrome-layout-panel.tsx` 里提出来：那一页有两个模块，而「首页屏幕」现在有
 * 三个（Hero、站长、以及将来的其它块）。留成那个文件的私有函数，就意味着第二个需要
 * 它的页面要么再写一份、要么从一个同级的组件文件里 import 一个没导出的东西。
 */
export function Module({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <section className="space-y-3">
      <h2 className="text-[11px] font-medium tracking-[0.08em] text-muted-foreground">
        {title}
      </h2>
      {children}
    </section>
  );
}
