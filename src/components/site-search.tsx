"use client";

import { Search } from "lucide-react";
import { usePathname, useRouter } from "next/navigation";
import * as React from "react";

import { SiteLink } from "@/components/site-link";
import type { SearchDisplay } from "@/lib/settings/search";
import { cn } from "@/lib/utils";

/**
 * 页头上的搜索入口。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  桌面与移动端是两套交互，不是一个组件的两种宽度
 * ══════════════════════════════════════════════════════════════════════════
 * · **桌面**：一个可以展开的输入框。它提交到 `/search?q=…`。
 * · **移动端**：一个图标，点一下**直接进** `/search`。
 *
 * 移动端不做展开输入框，不是因为屏幕窄放不下 —— 而是展开式输入框需要一个精确的
 * 失焦判定（点别处收起、点提交不收起），那在触屏上是另一套逻辑。而 `/search` 那一页
 * 本来就是按「搜索引擎首页」做的，全屏、居中、进来就聚焦。多一次跳转换来的是不需要
 * 在小屏上跟一个会缩回去的输入框较劲。
 *
 * 两种形态同时渲染、靠断点切换 —— 与 `site-mobile-nav.tsx` 同一条约定：用 JS 判断
 * 屏幕宽度会让服务端渲染出桌面结构、客户端首帧换成移动结构，两边对不上。
 *
 * ⚠️ 这里**只管入口**。「不显示」指的是菜单栏上没有这个东西，`/search` 一直都在。
 */
export function SiteSearch({
  display,
  placeholder,
}: {
  display: SearchDisplay;
  /** 提示文字，占位符已在服务端展开。 */
  placeholder: string;
}) {
  const router = useRouter();
  const pathname = usePathname();

  const [open, setOpen] = React.useState(display === "field");
  const [focused, setFocused] = React.useState(false);
  const [value, setValue] = React.useState("");
  const inputRef = React.useRef<HTMLInputElement>(null);

  /*
    只在**用户把它打开**的时候聚焦，不在挂载时聚焦。

    「带搜索框」那一档一进页面 `open` 就是 true —— 如果照着 `open` 去聚焦，每次加载
    页面都会把光标抢进搜索框，滚动、翻页、键盘操作全被打断。这个 ref 记住的是初始值，
    所以它区分得了「一开始就开着」与「刚刚被点开」。
  */
  const initiallyOpen = React.useRef(open);

  React.useEffect(() => {
    if (open && !initiallyOpen.current) inputRef.current?.focus();
  }, [open]);

  // 站主把入口关掉了。移动端那一份也跟着不渲染 —— 那是同一个开关，不是两个。
  if (display === "hidden") return null;

  /*
    ⚠️ 搜索路径上不出现。

    这一条现在是**防御性**的：搜索页有自己的路由组、根本不渲染常规页头（见
    `(search)/layout.tsx`），所以按现在的结构它碰不到这里。

    留着它是因为这个组件**设计上**会出现在任何页头里 —— 只要哪天有人把搜索页放回
    `(site)` 组，或者给它套一个常规布局，页面上就会同时出现两个搜索框：页头一个、
    页面中间一个，而且它们看起来都是「本页的主搜索框」。那种重复一眼看上去像样式
    没写完，不像一个可以推断出原因的 bug。
  */
  if (pathname?.startsWith("/search")) return null;

  const collapse = () => {
    setOpen(false);
    setValue("");
  };

  const submit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    const query = value.trim();
    // 空关键词不跳转：`/search` 在没有 q 时就是那个首页，跳过去等于什么都没发生，
    // 却白添一次导航。
    if (query === "") return;

    // 客户端导航。地址是运行时才知道的，所以用不了 `SiteLink` 的 prefetch —— 但
    // 那条客户端路由本身是通着的，换页不会丢任何东西（这里不种会话 cookie）。
    router.push(`/search?q=${encodeURIComponent(query)}`);

    // 提交之后把框收回去。留着一个刚敲完的框，会让人以为搜索还没发生。
    if (display === "icon") collapse();
  };

  /*
    输入框的宽度。

    「带搜索框」那一档默认就占一块地方，聚焦时再往左长一点；「仅图标」那一档收起时
    只有一个按钮宽，点开才长出来。宽度写在容器上、由 `transition-[width]` 补间 ——
    直接对 `input` 用 `hidden` 切换的话没有动画，而这里要的正是「向左展开」。
  */
  const width =
    display === "field" ? (focused ? "w-64" : "w-44") : open ? "w-56" : "w-8";

  return (
    <>
      <form
        onSubmit={submit}
        className={cn(
          "relative hidden items-center transition-[width] duration-(--duration-base) ease-standard md:flex",
          width,
        )}
      >
        {open ? (
          <>
            <Search
              className="pointer-events-none absolute left-2.5 size-4 text-muted-foreground"
              aria-hidden="true"
            />
            <input
              ref={inputRef}
              type="search"
              value={value}
              onChange={(event) => setValue(event.target.value)}
              onFocus={() => setFocused(true)}
              onBlur={() => {
                setFocused(false);
                /*
                  失焦时收起 —— 但只在里面没有内容的时候。刚敲了半句就点了一下别处，
                  把那半句连同框一起收掉，是很气人的一件事。
                */
                if (display === "icon" && value.trim() === "") collapse();
              }}
              onKeyDown={(event) => {
                if (event.key === "Escape") collapse();
              }}
              placeholder={placeholder}
              aria-label="搜索"
              className={cn(
                "h-8 w-full rounded-md border border-transparent bg-transparent pr-2 pl-8 text-sm outline-none",
                "transition-colors duration-(--duration-fast) ease-standard",
                "placeholder:text-muted-foreground",
                // 平时没有底色与边框，看起来就只是一个图标；聚焦时才长成输入框的样子。
                focused
                  ? "border-border/70 bg-background"
                  : "hover:bg-(--nav-hover)",
              )}
            />
          </>
        ) : (
          <button
            type="button"
            onClick={() => setOpen(true)}
            className="grid size-8 place-items-center rounded-md text-foreground transition-colors duration-(--duration-fast) hover:bg-(--nav-hover) focus-visible:outline-2 focus-visible:outline-ring"
          >
            <Search className="size-4" aria-hidden="true" />
            <span className="sr-only">搜索</span>
          </button>
        )}
      </form>

      {/*
        移动端：一个图标，点一下直接进搜索页。它没有展开态，所以宽度是固定的。
      */}
      <SiteLink
        href="/search"
        className="grid size-8 place-items-center rounded-md text-foreground transition-colors duration-(--duration-fast) hover:bg-(--nav-hover) focus-visible:outline-2 focus-visible:outline-ring md:hidden"
      >
        <Search className="size-4" aria-hidden="true" />
        <span className="sr-only">搜索</span>
      </SiteLink>
    </>
  );
}
