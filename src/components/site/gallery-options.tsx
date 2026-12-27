"use client";

import { SettingsIcon, XIcon } from "lucide-react";
import * as React from "react";

import { Switch } from "@/components/ui/switch";

/**
 * 前台相册的「选项」抽屉。
 *
 * 页面上只有一个开关，但状态有两个使用方：齿轮按钮在页头，点击后开抽屉；瀑布流
 * 在下面，按开关的值过滤。两个使用方隔着服务端渲染的一层，因此状态提到 Provider
 * 里，children 原样透下去，页面本身仍是服务端组件。
 *
 * 设置只写浏览器，不进用户配置：本页不要求登录。
 */

/** 浏览器里的存储键。 */
const STORAGE_KEY = "icerya.gallery.options";

/*
  浏览器存储是 React 之外的一份状态，因此走 useSyncExternalStore，而不是先渲染
  默认值再在 effect 里补上。后者要在 effect 里直接 setState，本仓库的 lint 按
  error 拦，而 React 19 下也确实会多一次级联渲染。

  快照取字符串而不是解析后的对象：React 用 Object.is 比较快照，字符串按值比较
  天然稳定，不必另行维护缓存引用。
*/

const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of listeners) listener();
}

function subscribe(onChange: () => void): () => void {
  listeners.add(onChange);
  window.addEventListener("storage", onChange);

  return () => {
    listeners.delete(onChange);
    window.removeEventListener("storage", onChange);
  };
}

/** 浏览器里的值。null 表示无记录，也就是第一次来。 */
function readSnapshot(): string | null {
  try {
    return window.localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

/** 服务端一份：读不到浏览器存储，一律按「尚无记录」处理。 */
function readServerSnapshot(): string | null {
  return null;
}

function writeSnapshot(next: boolean): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, next ? "1" : "0");
  } catch {
    // 无痕模式一类写不进去。设置本次仍然生效，只是下次进来会重新问一遍。
  }

  notify();
}

/**
 * 会被屏蔽掉的标签关键词。
 *
 * 写成常量是刻意的：本版不做成可配置项，后台也不为此加东西。
 */
const ILLUSTRATION_KEYWORDS = ["动漫", "插画", "二次元", "日漫"] as const;

/**
 * 一张照片是否属于要屏蔽的类别。标签里含任一关键词即算，判据是包含而非相等：
 * 标签常写作「插画集」「动漫风格」，用相等判会漏掉大片。
 */
export function isIllustration(tags: readonly string[]): boolean {
  return tags.some((tag) =>
    ILLUSTRATION_KEYWORDS.some((keyword) => tag.includes(keyword)),
  );
}

type GalleryOptionsValue = {
  hideIllustration: boolean;
  openDrawer: () => void;
};

const GalleryOptionsContext = React.createContext<GalleryOptionsValue | null>(
  null,
);

/** 供瀑布流读当前设置。不在 Provider 里调用时抛错，免得静默地不过滤。 */
export function useGalleryOptions(): GalleryOptionsValue {
  const value = React.useContext(GalleryOptionsContext);

  if (value === null) {
    throw new Error("useGalleryOptions 必须在 GalleryOptionsProvider 里使用。");
  }

  return value;
}

export function GalleryOptionsProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const stored = React.useSyncExternalStore(
    subscribe,
    readSnapshot,
    readServerSnapshot,
  );

  const hideIllustration = stored === "1";

  /*
    抽屉开不开。手动状态为 null 时看浏览器里是否留有记录：无记录即视为第一次来，
    直接打开。用户开过一次或关过一次之后，以手动状态为准。
  */
  const [manualOpen, setManualOpen] = React.useState<boolean | null>(null);
  const open = manualOpen ?? stored === null;

  const change = React.useCallback((next: boolean) => writeSnapshot(next), []);

  const openDrawer = React.useCallback(() => setManualOpen(true), []);

  const closeDrawer = React.useCallback(() => {
    setManualOpen(false);

    /*
      关闭也算一次表态，写入当前值（默认是不屏蔽）。不写的话，下次进来浏览器里仍
      无记录，抽屉会再弹一次 —— 而用户已经明确关过。
    */
    if (readSnapshot() === null) writeSnapshot(false);
  }, []);

  const value = React.useMemo(
    () => ({ hideIllustration, openDrawer }),
    [hideIllustration, openDrawer],
  );

  /* Escape 关闭，与其他浮层一致。 */
  React.useEffect(() => {
    if (!open) return;

    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") closeDrawer();
    };

    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, closeDrawer]);

  return (
    <GalleryOptionsContext.Provider value={value}>
      {children}

      {open ? (
        <>
          <div
            className="fixed inset-0 z-[120] bg-black/40 backdrop-blur-sm"
            onClick={closeDrawer}
            aria-hidden
          />

          <aside
            role="dialog"
            aria-modal="true"
            aria-label="选项"
            className="fixed inset-y-0 right-0 z-[121] flex w-[min(22rem,100vw)] flex-col border-l border-border/70 bg-background shadow-2xl"
          >
            <header className="flex shrink-0 items-center justify-between border-b border-border/60 px-5 py-4">
              <h2 className="text-sm font-semibold tracking-tight">选项</h2>

              <button
                type="button"
                onClick={closeDrawer}
                aria-label="关闭"
                className="grid size-8 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              >
                <XIcon aria-hidden className="size-4" />
              </button>
            </header>

            <div className="min-h-0 flex-1 overflow-y-auto p-5">
              <div className="flex items-start gap-3">
                <Switch
                  id="gallery-hide-illustration"
                  checked={hideIllustration}
                  onCheckedChange={change}
                  className="mt-0.5"
                />
                <label
                  htmlFor="gallery-hide-illustration"
                  className="text-sm leading-relaxed"
                >
                  不向我展示插画照片
                </label>
              </div>
            </div>
          </aside>
        </>
      ) : null}
    </GalleryOptionsContext.Provider>
  );
}

/** 页头的齿轮按钮。任何访客都能点，因此不做登录判断。 */
export function GalleryOptionsButton() {
  const { openDrawer } = useGalleryOptions();

  return (
    <button
      type="button"
      onClick={openDrawer}
      aria-label="选项"
      className="grid size-8 shrink-0 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
    >
      <SettingsIcon aria-hidden className="size-4" />
    </button>
  );
}
