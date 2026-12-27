"use client";

import { Loader2Icon, SearchIcon } from "lucide-react";
import * as React from "react";
import { createPortal } from "react-dom";

import { Button } from "@/components/ui/button";
import { popoverStyle, usePopoverPosition } from "@/hooks/use-popover-position";
import { Input } from "@/components/ui/input";
import {
  searchLinkCardTargetsAction,
  type LinkCardSource,
  type LinkCardTarget,
} from "@/lib/actions/link-card";
import { cn } from "@/lib/utils";

/**
 * 链接卡片的选择器：搜站内内容，选一条，插成卡片。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 自带浮层，不用项目那套 `Modal`
 * ══════════════════════════════════════════════════════════════════════════
 * 与 `insert-form.tsx` / `insert-menu.tsx` 同一套理由：工具栏是通用件，会被挂到
 * 不同的页面上，而 `useModal` 在 `ModalProvider` 之外会直接抛。
 *
 * ⚠️ 但这里有一条与它们**不同**的约束：这个弹窗里有一个**输入框**，也就是说它
 * 一定会抢走编辑器的焦点。插入动作依赖编辑器的选区，所以插入必须发生在焦点回到
 * 编辑器**之前** —— 顺序反了的话命令落在空处，而症状是「点了没反应」。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么是「选」而不是「填地址」
 * ══════════════════════════════════════════════════════════════════════════
 * 卡片要显示标题、摘要、封面、阅读量、点赞数、评论数 —— 那些都只有**站内**内容
 * 才拿得到。让作者手填一个外站地址，卡片上就只剩一个域名。
 *
 * 所以这个入口是「从本站挑一篇」；外站地址走的是另一条路（孤行地址自动变卡片，
 * 见 `components/site/link-card.tsx`），那条路上卡片的数据是现去抓的。
 */

/** 搜索的防抖。作者是边打边看的，而每次搜索都要回一趟服务端。 */
const DEBOUNCE_MS = 250;

/*
  浮层的尺寸。

  ⚠️ 与下面 `className` 里写的 `w-80` / `max-h-72` 是同一组值，改一处要改两处。
  之所以不用测量代替：左右夹紧必须在**第一帧**就算出来，而测量要等渲染之后 ——
  晚一帧的结果是浮层先横着闪一下再归位。
*/
const PANEL_WIDTH = 320;
const PANEL_MAX_HEIGHT = 420;

/** 三种来源在结果里的标签。 */
const SOURCE_LABELS: Record<LinkCardSource, string> = {
  article: "文章",
  essay: "随笔",
  moment: "瞬息",
};

function count(value: number | null): string | null {
  if (value === null) return null;
  if (value < 1000) return String(value);
  if (value < 10000) return `${(value / 1000).toFixed(1)} 千`;

  return `${(value / 10000).toFixed(1)} 万`;
}

export function LinkCardPicker({
  anchor,
  onCancel,
  onPick,
}: {
  /** 定位依据 —— 触发这个浮窗的那个按钮。 */
  anchor: HTMLElement | null;
  onCancel: () => void;
  onPick: (target: LinkCardTarget) => void;
}) {
  const [query, setQuery] = React.useState("");
  const [results, setResults] = React.useState<readonly LinkCardTarget[]>([]);
  const [pending, setPending] = React.useState(true);
  const [failed, setFailed] = React.useState(false);

  const panelRef = React.useRef<HTMLDivElement | null>(null);

  /*
    ⚠️ 搜索放在 effect 里，状态写在**异步那一段**。

    同步在 effect 体里 `setState` 会被 React 编译器那条 lint 拦下，而这里的语义
    本来就该是「状态变化来自一次网络往返，不是来自这次渲染」—— 两者是一致的。
  */
  React.useEffect(() => {
    let alive = true;

    const timer = window.setTimeout(async () => {
      try {
        const found = await searchLinkCardTargetsAction(query);
        if (!alive) return;

        setResults(found);
        setFailed(false);
      } catch {
        /*
          ⚠️ 失败要说出来，不能只是「没有结果」。

          「搜不到」与「搜坏了」在界面上长得一模一样（都是空列表），而作者对前者
          的反应是换个词、对后者是重试 —— 混在一起他会一直换词。
        */
        if (alive) setFailed(true);
      } finally {
        if (alive) setPending(false);
      }
    }, DEBOUNCE_MS);

    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [query]);

  /*
    点击面板之外、或按 Esc，均关闭本面板。

    此处有一个必须先等一拍的判断。打开本面板的该次 mousedown 同时做三件事：
    关闭插入菜单、呈现本面板、继续向上冒泡。第三件冒到 document 时撞上下方刚注册
    的监听，而事件目标是插入菜单里的一项，既不在面板内也不在锚点上，于是被判为
    「点击了外部」，面板当场关闭。

    现象：点击文章卡片之后没有反应，菜单一闪而过。

    等一拍再开始监听，该次冒泡已经结束，此后才是真正的「点击了外部」。
  */
  const armed = React.useRef(false);

  React.useEffect(() => {
    const timer = window.setTimeout(() => {
      armed.current = true;
    }, 0);

    return () => window.clearTimeout(timer);
  }, []);

  React.useEffect(() => {
    const onDown = (event: MouseEvent) => {
      const panel = panelRef.current;

      if (!armed.current) return;
      if (!panel || !(event.target instanceof Node)) return;
      if (panel.contains(event.target)) return;
      if (anchor?.contains(event.target)) return;

      onCancel();
    };

    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onCancel();
    };

    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);

    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [anchor, onCancel]);

  /*
    ⚠️ 定位交给 `usePopoverPosition`，不要自己写 `left: rect.left`。

    「锚点在哪就摆在哪」在锚点靠近屏幕边缘时会把它推出去，而被推出去的那部分
    没有滚动条能到达（`fixed` 不参与页面滚动）—— 表现为「窗口溢出屏幕」，
    里面搜不到也点不着。那个钩子会夹紧左右、必要时翻到上方。

    ⚠️ 宽度与高度上限要**写在这里**，因为它们同时也是那个钩子的输入：
    它得先知道浮层多大，才能在测量之前就把左右夹进视口。
  */
  const position = usePopoverPosition({
    anchor,
    panelRef,
    width: PANEL_WIDTH,
    maxHeight: PANEL_MAX_HEIGHT,
  });

  /*
    用 `document.body` 作为门户的落点，理由与 `insert-menu.tsx` 一处相同：
    就地渲染时本层落在工具栏里，而工具栏是 `sticky z-20`，自己构成层叠上下文，
    面板上的 `z-50` 出不去，于是被编辑器右侧的设置栏（同为 `z-20`，在 DOM 里
    更靠后）盖住。

    站主点名的正是本处：点「文章卡片」弹出的选择器被右侧一栏盖住。
  */
  /*
    SSR 守卫。createPortal 的第二个参数在渲染期求值，而服务端没有 document。
    缺了该判断，编辑器整页在服务端渲染时抛 ReferenceError，浏览器拿到 500，
    而现场看到的是工具栏点了没反应，与根因隔得很远。
  */
  if (typeof document === "undefined") return null;

  return createPortal(
    <div
      ref={panelRef}
      style={popoverStyle(position)}
      className={cn(
        "z-50 w-80 rounded-xl border border-border bg-popover p-3 shadow-lg",
        // 高度上限兜底：视口比浮层还矮时，至少让它自己滚，而不是顶到屏幕外。
        "max-h-[calc(100dvh-1rem)] overflow-y-auto",
        !position && "mt-2",
      )}
    >
      <div className="relative">
        <SearchIcon
          className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
          aria-hidden
        />
        <Input
          // 打开就聚焦：这个浮窗的全部用途就是搜，没有别的可做。
          autoFocus
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            // 在事件里置为「进行中」—— 写在 effect 里会是一次渲染期的副作用。
            setPending(true);
          }}
          placeholder="搜索文章、随笔或瞬息…"
          aria-label="搜索站内内容"
          className="h-8 pl-8 text-sm"
        />
      </div>

      <div className="mt-2 max-h-72 overflow-y-auto">
        {pending ? (
          <p className="flex items-center justify-center gap-2 py-6 text-xs text-muted-foreground">
            <Loader2Icon className="size-3.5 animate-spin" aria-hidden />
            正在搜索
          </p>
        ) : failed ? (
          <p className="py-6 text-center text-xs text-caution">
            搜索失败。请重试。
          </p>
        ) : results.length === 0 ? (
          <p className="py-6 text-center text-xs text-muted-foreground">
            没有找到可引用的内容
          </p>
        ) : (
          <ul className="space-y-0.5">
            {results.map((target) => {
              const views = count(target.views);

              return (
                <li key={`${target.source}:${target.id}`}>
                  <button
                    type="button"
                    /*
                      ⚠️ 动作写在 `onMouseDown` 里，并且 `preventDefault`。

                      这一条与本仓另外三处浮层是同一套（node-toolbar / insert-form
                      / insert-menu）：`preventDefault` 让这个按钮不夺走焦点，
                      于是插入的时候编辑器的选区还在。而动作也写在这里而不是
                      `onClick` —— 拆成两个事件的话，中间任何一环没接上按钮就是
                      死的，表现恰好是「点了没反应」。
                    */
                    onMouseDown={(event) => {
                      event.preventDefault();
                      onPick(target);
                    }}
                    className="flex w-full gap-2 rounded-md px-2 py-2 text-left transition-colors hover:bg-muted"
                  >
                    {target.cover ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={target.cover}
                        alt=""
                        className="mt-0.5 size-9 shrink-0 rounded object-cover"
                        loading="lazy"
                      />
                    ) : null}

                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-1.5">
                        <span className="shrink-0 rounded border border-border px-1 text-[10px] text-muted-foreground">
                          {SOURCE_LABELS[target.source]}
                        </span>
                        <span className="truncate text-xs font-medium">
                          {target.title}
                        </span>
                      </span>

                      {target.description ? (
                        <span className="mt-0.5 line-clamp-2 block text-[11px] leading-relaxed text-muted-foreground">
                          {target.description}
                        </span>
                      ) : null}

                      {views ? (
                        <span className="mt-0.5 block text-[10px] text-muted-foreground/70">
                          {views} 次阅读
                        </span>
                      ) : null}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <div className="mt-2 flex justify-end">
        <Button type="button" variant="ghost" size="sm" onClick={onCancel}>
          取消
        </Button>
      </div>
    </div>,
    document.body,
  );
}
