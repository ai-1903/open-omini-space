"use client";

import { MenuIcon, XIcon } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import * as React from "react";
import { createPortal } from "react-dom";

import { SiteLink } from "@/components/site-link";
import { FloatingLayerProvider } from "@/components/ui/floating-layer";
import { Button } from "@/components/ui/button";
import type { NavLink } from "@/lib/settings/chrome";

/** 移动端全屏菜单开关事件，供 SiteNavBehavior 在展开期间将页头固定在最顶层。 */
export const MOBILE_NAV_EVENT = "icerya:mobile-nav-open";

/**
 * 小屏上的一级菜单栏：点开之后由顶栏向下铺满屏。
 *
 *
 * 该曾经是一个 `Popover`（w-56 的小浮窗）。小浮窗里能放下的只有一列链接，于是
 * 页头上该几个控件（天气、深浅色、用户）只能挤在右侧 —— 窄到 320px 时六七个 32px
 * 的控件把标题压成一截。现在该些控件搬进菜单底部，页头只剩「站名」与两个图标。
 *
 *
 * 面板从顶栏下沿起、铺到屏幕底部，顶栏本身不动（站名与两个图标留在原处），
 * 所以该读起来是「页头长高了」，不是「弹出一层」。顶栏的高度由外壳公布成
 * `--site-header-h`（随悬浮档与未激活横幅变化），此处只读不猜。
 *
 *
 * 菜单项按 `BLUR_STAGGER_MS` 依次从 `blur(8px)` 与半透明落到清晰。上限 8 项 ——
 * 不加该上限的话，第十项要等半秒才开始动，该读起来是「卡了一下」，不是「在展开」。
 *
 * 减弱动效时全部直出：无错开、无模糊，只有面板本身的淡入。该是设计规范
 * §8.3 的要求，不是附加项 —— 逐个入场在该档下正是让人不适的该种动。
 *
 *
 * 页头带着 `backdrop-blur-xl`，而 `backdrop-filter` 会为后代的 `position: fixed`
 * 造一个包含块。面板若留在页头里，`top` 与 `bottom` 就相对该 56px 的页头算，
 * 高度直接塌成 0 —— 表现是「点了汉堡，页头换了叉，底下什么都无」。该条只有真
 * 打开一次才看得见（静态渲染时面板不在 DOM 里）。
 *
 * 与原来该 Popover 相同的理由：该 portal 到 body，不被页头的层叠上下文裁掉。
 *
 *
 * `z-[105]`：压在飘浮的音乐舱与抽屉（均为 `z-100`）之上。菜单打开时全屏由面板占住，
 * 音乐舱的小球若浮在菜单上，既挡住底部控件，又能被点开 —— 展开期间不宜可点。
 *
 * 仍在弹窗层之下（`z-110` 的 Modal、`z-120` 的移动抽屉）。菜单底部的用户入口会打开
 * 登录对话框，弹窗必须盖住整屏；面板若压在弹窗之上，点「登录」只看到菜单纹丝不动。
 * 面板内部的弹层另有落点规则，见 components/ui/floating-layer.tsx。
 *
 *
 * 再点一次汉堡（图标该时是叉）、点任一菜单项、按 Esc。前两条由本组件处理，第三条
 * 由下面该 keydown 监听处理。打开时锁住根元素与 body 的滚动 —— 否则手指一划，
 * 底下的页面跟着走，而菜单是盖在其上的。
 */
export function SiteMobileNav({
  links,
  footer,
}: {
  links: readonly NavLink[];
  /** 页头右侧该些控件：天气、深浅色、用户。渲染在菜单底部、与底边对齐。 */
  footer?: React.ReactNode;
}) {
  const [open, setOpen] = React.useState(false);
  const reduceMotion = useReducedMotion() ?? false;

  const triggerRef = React.useRef<HTMLButtonElement | null>(null);
  const panelRef = React.useRef<HTMLDivElement | null>(null);

  /*
    面板的上沿 = 页头实际的下沿。

    不写成 `top-[var(--site-header-h)]` 的原因：该变量只算「导航栏高度 + 未激活
    横幅」，而页头还可能是悬浮档（上下留白算在盒子里）、也可能正被 auto-hide 移出
    视口。四档行为各自对一次，写死一个式子的结果是某一档下面板压住半个页头。

    量的是打开该刻的值。面板在关闭时不存在于 DOM 里，所以不存在「首帧算错」
    的问题（该正是导航高度写死常量要避开的）。窗口尺寸变化时再量一次 —— 横幅折成
    两行、或从横屏转回来，页头高度会变。
  */
  const [panelTop, setPanelTop] = React.useState(56);

  const measureHeaderBottom = React.useCallback((): number => {
    const header = document.querySelector<HTMLElement>("[data-nav-mode]");
    if (!header) return 56;
    const rect = header.getBoundingClientRect();
    // 优先取页头在视口内的下沿；若页头正处于过渡中，退回自身高度，避免归零导致顶栏与列表重叠。
    const bottom = rect.bottom > 0 ? rect.bottom : rect.height;
    return Math.max(56, Math.round(bottom));
  }, []);

  const setMobileNavState = React.useCallback((nextOpen: boolean) => {
    if (typeof document !== "undefined") {
      if (nextOpen) {
        document.documentElement.dataset.mobileNavOpen = "true";
      } else {
        delete document.documentElement.dataset.mobileNavOpen;
      }
    }
    if (typeof window !== "undefined") {
      window.dispatchEvent(
        new CustomEvent<boolean>(MOBILE_NAV_EVENT, { detail: nextOpen }),
      );
    }
  }, []);

  const toggle = React.useCallback(() => {
    setOpen((value) => {
      const next = !value;
      setMobileNavState(next);
      if (next) setPanelTop(measureHeaderBottom());
      return next;
    });
  }, [measureHeaderBottom, setMobileNavState]);

  React.useEffect(() => {
    setMobileNavState(open);
    if (!open) return;

    const rafId = window.requestAnimationFrame(() => {
      setPanelTop(measureHeaderBottom());
    });
    const onResize = () => setPanelTop(measureHeaderBottom());

    window.addEventListener("resize", onResize);
    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener("resize", onResize);
    };
  }, [open, measureHeaderBottom, setMobileNavState]);

  React.useEffect(() => {
    return () => setMobileNavState(false);
  }, [setMobileNavState]);

  /*
    滚动锁。页面的滚动盒子是根元素（html），不是 body：只把 body 写成 hidden，
    滚轮与手指仍会带动根元素，导航盖住的内容跟着走。做法与 ui/mobile-sheet.tsx 同一套，
    body 与根元素一起锁，并关闭滚动链接，内层到顶之后的余量不再传给根元素。

    恢复的是打开之前的值而不是空串：站点里别的层（弹窗、抽屉）也可能在打开期间锁过
    同一批属性，写死空串会把别人的锁一并解掉。
  */
  React.useEffect(() => {
    if (!open) return;

    const body = document.body;
    const root = document.documentElement;
    const before = {
      bodyOverflow: body.style.overflow,
      bodyOverscroll: body.style.overscrollBehavior,
      rootOverflow: root.style.overflow,
    };

    body.style.overflow = "hidden";
    body.style.overscrollBehavior = "none";
    root.style.overflow = "hidden";

    return () => {
      body.style.overflow = before.bodyOverflow;
      body.style.overscrollBehavior = before.bodyOverscroll;
      root.style.overflow = before.rootOverflow;
    };
  }, [open]);

  /*
    Esc 关闭 + 焦点回收。

    焦点在关闭时回到汉堡按钮上：菜单是从该里打开的，关闭后焦点停在 `body` 上会让
    键盘用户从页头重新 Tab 一遍。
  */
  React.useEffect(() => {
    if (!open) return;

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };

    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [open]);

  // 打开时把焦点移进面板，读屏软件才会把新的该层当成当前位置。
  React.useEffect(() => {
    if (open) panelRef.current?.focus();
  }, [open]);

  // 一个点开是空的汉堡菜单比无菜单更差，所以无链接时连按钮都不渲染。
  if (links.length === 0) return null;

  const items = links.slice(0, 8);
  const rest = links.slice(items.length);

  return (
    <>
      <Button
        ref={triggerRef}
        variant="ghost"
        size="icon-sm"
        aria-label={open ? "关闭导航菜单" : "打开导航菜单"}
        aria-expanded={open}
        aria-controls="site-mobile-nav-panel"
        onClick={toggle}
        className="md:hidden"
      >
        {open ? <XIcon className="size-4" /> : <MenuIcon className="size-4" />}
      </Button>

      {typeof document === "undefined"
        ? null
        : createPortal(
            <FloatingLayerProvider container={panelRef}>
              <AnimatePresence>
                {open ? (
                  <motion.div
                    id="site-mobile-nav-panel"
                    ref={panelRef}
                    role="dialog"
                    aria-modal="true"
                    aria-label="站点菜单"
                    tabIndex={-1}
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0 }}
                    transition={{
                      duration: reduceMotion ? 0.15 : 0.2,
                      ease: [0.2, 0, 0, 1],
                    }}
                    style={{ paddingTop: panelTop }}
                    className="fixed inset-0 z-[105] flex flex-col bg-background outline-none md:hidden"
                  >
                    <nav className="flex flex-col overflow-y-auto overscroll-contain px-4">
                      {items.map((link, index) => (
                        <motion.div
                          key={`${link.label}-${link.href}`}
                          initial={
                            reduceMotion
                              ? { opacity: 0 }
                              : { opacity: 0, filter: "blur(8px)", y: 4 }
                          }
                          animate={{ opacity: 1, filter: "blur(0px)", y: 0 }}
                          transition={{
                            duration: reduceMotion ? 0.15 : 0.28,
                            // 错开 45ms；减弱动效时不排号，全部同时到。
                            delay: reduceMotion ? 0 : index * 0.045,
                            ease: [0.2, 0, 0, 1],
                          }}
                          className="border-b border-border/60 last:border-b-0"
                        >
                          <SiteLink
                            href={link.href}
                            onClick={() => setOpen(false)}
                            className="flex h-16 items-center text-[1.3125rem] leading-tight font-medium tracking-tight text-foreground"
                          >
                            {link.label}
                          </SiteLink>
                        </motion.div>
                      ))}
                      {rest.map((link) => (
                        <SiteLink
                          key={`${link.label}-${link.href}`}
                          href={link.href}
                          onClick={() => setOpen(false)}
                          className="flex h-14 items-center border-b border-border/60 text-base text-foreground transition-colors duration-(--duration-fast) hover:bg-(--nav-hover) focus-visible:outline-2 focus-visible:outline-ring last:border-b-0"
                        >
                          {link.label}
                        </SiteLink>
                      ))}
                    </nav>

                    {/*
                      底部控件区。`mt-auto` 把该推到屏幕底部：菜单项只有五项时，上半屏空着
                      正是该份设计要的（与页头连成一片），而控件必须贴底 —— 该替代的是页头上
                      该排，位置变了但「抬手就能够到」该点不能变。
                    */}
                    {footer ? (
                      <div className="mt-auto border-t border-border/60 px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))]">
                        <div className="flex items-center gap-2">{footer}</div>
                      </div>
                    ) : null}
                  </motion.div>
                ) : null}
              </AnimatePresence>
            </FloatingLayerProvider>,
            document.body,
          )}
    </>
  );
}
