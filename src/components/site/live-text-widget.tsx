"use client";

import { RepeatIcon } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import * as React from "react";

import { LiveTextDetailModal } from "@/components/site/live-text-detail-modal";
import { ModalPresence } from "@/components/ui/modal-presence";
import { EASE, motionDurationMs } from "@/lib/motion";
import { cn } from "@/lib/utils";

/**
 * 首页那一言。两种摆法共用这一个组件。
 *
 * | 摆法 | 在哪 | 谁用 |
 * |---|---|---|
 * | `capsule` | 社交图标**上方** | 全屏海报版的首页 |
 * | `banner` | 个人名片的社交按钮**下方** | 常规版首页 |
 *
 * 两种摆法是**同一件事的两种呈现**，不是一个功能的两个实现 —— 所以状态、轮转、
 * 点开详情的逻辑只有这一份。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  轮转：四个参数在这里定的，连同理由
 * ══════════════════════════════════════════════════════════════════════════
 * 参考实现里**没有自动轮转**（`mtkit-excerpt.js` 里连 `setInterval` 都没有），
 * 所以这一整套是设计出来的，没有可抄的。四个问题的答案：
 *
 * 1. **间隔 6 秒。** 一言是要读的短句。快于 3 秒来不及读完，而**轮转快于阅读速度
 *    比不轮转更烦**；8 秒又显得这个挂件是死的。6 秒是这两者之间。
 *
 * 2. **切换只做淡入淡出加 4px 上移。** ⚠️ **不做横向滑动** —— 那是轮播图的语汇，
 *    而一言不是一组图片。曲线与时长一律走 `lib/motion` 的具名 token，不自己写。
 *
 * 3. **三处都暂停**：指针悬停、键盘焦点落进来、页面切到后台。前两个是同一个理由
 *    （它正在被读；只用悬停会让键盘用户被换掉内容），第三个是不停就白白烧电。
 *
 * 4. **能手动切，切过之后暂停自动 15 秒再恢复。** ⚠️ 是**暂停**不是**永久停** ——
 *    永久停会让「有时候跳、有时候不跳」出现在另一个人身上，而那种表现看起来像坏了。
 *
 * 📌 **第五问（我加的）：`prefers-reduced-motion` 打开时完全不轮转。**
 * token 把切换动效压到 1ms 只是让它快到看不见，**内容仍然在自己换** —— 对开了这个
 * 设置的人来说，反复自动变更的内容本身就是问题。所以这一档下改为纯手动，
 * 左右两个按钮照常在。
 */

/** 轮转间隔。见上面第 1 条。 */
const ROTATE_MS = 6000;

/**
 * 胶囊收起时的高度。**40px = 2.5rem，与社交图标那排的 `size-10` 同高。**
 *
 * ⚠️ 它同时也是外壳 `h-10` 的值，两处必须一致 —— 外壳留出的位置与里面那一层
 * 收起时的高度不等的话，收起状态下它会露出一点或压掉一点。
 *
 * ⚠️ 是**数字**不是 `"2.5rem"`：这个值要交给 motion 补间，而补间是在两个数之间
 * 插值。带单位的字符串它只能当成一个不透明的目标，补不出中间帧。
 */
const CAPSULE_HEIGHT_PX = 40;

/** 手动切过之后停多久。见上面第 4 条。 */
const MANUAL_HOLD_MS = 15000;

export type LiveTextWidgetItem = {
  id: string;
  content: string;
  publishedAt: string | null;
  source: string | null;
  author: string | null;
};

function formatDate(value: string | null): string | null {
  if (!value) return null;

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;

  return new Intl.DateTimeFormat("zh-CN", {
    year: "numeric",
    month: "long",
    day: "numeric",
  }).format(date);
}

export function LiveTextWidget({
  items,
  variant,
  /** `apps.liveText.openDetail`。关掉时整块不可点。 */
  openDetail,
}: {
  items: LiveTextWidgetItem[];
  variant: "capsule" | "banner";
  openDetail: boolean;
}) {
  const reduceMotion = useReducedMotion();
  const [index, setIndex] = React.useState(0);
  const [paused, setPaused] = React.useState(false);
  /*
    ⚠️ **展开另有其状态，不能复用 `paused`。**

    `paused` 还有一个来源：页面切到后台（`document.hidden`）时它也会变真。拿它当
    展开的判据，症状是「切走再切回来，胶囊自己张开了」—— 而那看起来像是它坏了。

    这个只跟指针与焦点走，与「暂停轮转」是两件碰巧同源的事。
  */
  const [hovered, setHovered] = React.useState(false);
  const [opened, setOpened] = React.useState<{
    id: string;
    rect: DOMRect;
  } | null>(null);

  /** 手动切过之后的静默期。用 ref 而不是 state：它不需要触发重渲染。 */
  const holdUntil = React.useRef(0);

  /*
    展开后有多高 —— 一个**量出来的数**，不是一个 `auto`。

    ⚠️ 这是这个组件里最容易做错的一处：CSS **无法在 `auto` 与长度之间插值**，
    所以「从固定高换成高度自适应」这种写法只有展开那一下是有动画的，收起会硬切。
    要两边都有动画，两端就必须都是具体的长度。

    量的是影子节点那份——它是一份**完整换行**的副本，绝对定位、不可见，
    所以无论当前是展开还是收起，它报的都是「展开后会有多高」。它一变（轮换到一条
    更长的），这个数就跟着变，面板的高度也就跟着补间过去 —— 站主要的「轮换时高度
    不同也要有动画」是同一个机制顺带解决的。
  */
  const measureRef = React.useRef<HTMLDivElement>(null);
  const [expandedHeight, setExpandedHeight] = React.useState<number | null>(null);

  const swapSeconds = motionDurationMs("--duration-slow", 300) / 1000;

  const go = React.useCallback(
    (direction: 1 | -1) => {
      setIndex((previous) => {
        const next = previous + direction;
        // 两端都绕回去 —— 一言是循环的，到头就停会让「还有更多」这件事不成立。
        return (next + items.length) % items.length;
      });
    },
    [items.length],
  );

  /*
    自动轮转。

    ⚠️ **`reduceMotion` 时不挂这个定时器**，不是挂了再让它什么都不做 —— 前者连
    一次唤醒都没有。见文件头那句「第五问」。
  */
  React.useEffect(() => {
    if (reduceMotion || items.length < 2) return;

    const timer = window.setInterval(() => {
      if (paused) return;
      if (Date.now() < holdUntil.current) return;
      setIndex((previous) => (previous + 1) % items.length);
    }, ROTATE_MS);

    return () => window.clearInterval(timer);
  }, [reduceMotion, items.length, paused]);

  /*
    切到后台时也停。

    用一个独立的状态而不是直接读 `document.hidden`：`visibilitychange` 不会让组件
    重渲染，而定时器回调里读到的 `paused` 是它被创建那一刻的闭包值。
  */
  React.useEffect(() => {
    const onVisibility = () => setPaused(document.hidden);

    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, []);

  const current = items[index];

  /*
    ⚠️ 这个 effect 必须在 `current` 可能为 undefined 之前**无条件**调用 ——
    所以它在下面那个提前 return 之前，而且自己判掉 `capsule`。
    放到 return 后面会让 hook 的调用顺序随数据变化，React 会直接报错。
  */
  const hasCurrent = current !== undefined;

  React.useEffect(() => {
    if (variant !== "capsule" || !hasCurrent) return;

    const element = measureRef.current;
    if (!element) return;

    const measure = () => setExpandedHeight(element.offsetHeight);
    measure();

    /*
      用 ResizeObserver 而不是「在渲染里算」：轮换到另一条时内容换了、高度变了，
      而那不是一次 props 变化 —— 只有观察器能接住。
    */
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [variant, hasCurrent, current?.id]);

  if (!current) return null;

  const capsule = variant === "capsule";

  const date = formatDate(current.publishedAt);
  /*
    ⚠️ 胶囊与横幅的 meta 不是同一串。

    胶囊悬浮时才露出的那一行**只要来源与作者** —— 它是「这句话谁说的」，
    而日期在一枚小胶囊上不携带信息，只会把那一行挤窄。横幅那边照旧带上日期，
    它是一块完整的信息面。
  */
  const attribution = [current.author, current.source]
    .filter(Boolean)
    .join(" · ");
  const meta = capsule
    ? attribution
    : [date, attribution].filter(Boolean).join(" · ");

  function manual(direction: 1 | -1) {
    holdUntil.current = Date.now() + MANUAL_HOLD_MS;
    go(direction);
  }

  return (
    <>
      <div
        className={cn(
          "group/capsule",
          /*
            ── 胶囊：一块悬浮 Banner，**展开时不改变它占的位置** ──────────────

            它是 `h-10`（与社交图标那排的 `size-10` 同高），而里面那一层是
            `absolute` —— 于是展开时长得再高，也**不参与布局**，上面那个头像与
            左边那组标题一个像素都不会动。

            ⚠️ 这一条看着像洁癖，其实是这个组件最容易做错的地方：只要展开是
            真的把盒子撑高，父级又是居中的（全屏海报就是），整组内容就会被重新
            居中 —— 头像与标题一起往上挪。参考实现里那个 WP 组件没做这件事，
            但它那是妥协；这里无论一言多长、用了几行，上面那两块都不能动。
          */
          capsule ? "relative mx-auto h-10 w-full max-w-[19rem]" : "w-full",
        )}
        /*
          ⚠️ 悬停与**聚焦**都要停。只用 `onMouseEnter` 的话，键盘用户把焦点移进来之后
          内容照样在他读的时候被换掉 —— 而那正是这个组件最不该做的事。
          `onFocus` / `onBlur` 会冒泡，所以一层就够。
        */
        onMouseEnter={() => {
          setPaused(true);
          setHovered(true);
        }}
        onMouseLeave={() => {
          setPaused(false);
          setHovered(false);
        }}
        onFocus={() => {
          setPaused(true);
          setHovered(true);
        }}
        onBlur={() => {
          setPaused(false);
          setHovered(false);
        }}
        onKeyDown={(event) => {
          if (event.key === "ArrowLeft") {
            event.preventDefault();
            manual(-1);
          } else if (event.key === "ArrowRight") {
            event.preventDefault();
            manual(1);
          }
        }}
      >
        {/*
          ⚠️ 胶囊模式下这一层是 `absolute`，键盘与读屏不受影响（顺序没变），
          但它**不再参与父级的尺寸计算** —— 那正是展开时不影响周围的原因。

          这一层用 `items-stretch`：它让**行高等于正文那一层的高度**，正文长多少它
          就多高。按钮自己不参与这个拉伸（`self-center` + 固定尺寸），所以它始终是
          一枚居中的圆，不会随正文拉长成一条。
        */}
        <div
          className={cn(
            "flex items-stretch",
            /*
              ⚠️ `bottom-0` 不是 `top-0` —— 一言是**向上**长的。

              它在全屏海报的最底下，往下长就是往屏幕外面长。锚在底边之后，
              盒子变高时多出来的那一段自然往上去。

              这一层仍然是 `absolute`，所以无论往哪边长，都不参与布局、
              也推不动上面的头像与标题。
            */
            capsule && "absolute inset-x-0 bottom-0",
          )}
        >
          {/*
            正文那一半。

            ⚠️ 它是 `flex-1`，而右边那枚按钮默认宽度是 0 —— 于是默认态它占满整个容器。
            悬浮时按钮变宽，它**自动**让出那一截。不需要去算任何宽度。

            ── 圆角与遮罩 ────────────────────────────────────────────────────
            圆角走 `rounded-2xl`（`--radius-2xl` 是 `--radius` 的 1.8 倍），所以它跟着
            设置里那一档走，而且**展开与收起是同一个值**。参考实现也是固定的 24px，
            不是胶囊 —— 它是一块悬浮 Banner，不是药丸。

            遮罩只有模糊，**没有任何颜色填充**：默认 `blur(2px)`，悬浮加厚到 `blur(23px)`
            并把饱和度提到 180%，与参考实现 `mtkit-excerpt.css` 里那两个数一致。
            那圈 `border` 是勾边，在没有底色时负责把边界交代清楚。
          */}
          <motion.div
            className={cn(
              "min-w-0 flex-1",
              capsule
                ? cn(
                    "live-text-capsule relative flex flex-col overflow-hidden rounded-2xl border border-white/25 px-4 py-2.5 text-white",
                    /*
                      默认那一档仍然写在类名里，有两个用处：JS 还没接上时首帧是对的，
                      以及 motion 的补间要有一个起点可读。

                      ⚠️ 但**展开那一档由 motion 接管**（见下面的 animate），
                      类名里不再写 group-hover —— 两套引擎抢同一个属性的话，
                      中间帧会互相打断，看起来像卡了一下。

                      ⚠️ 全站那个「关闭模糊」的开关照旧生效：它的选择器带 class
                      前缀并带 `!important`，压得过 motion 写的行内样式。

                      justify-center 也去掉了：收起时面板比内容矮，居中的话露出来的是
                      正文中间那一段，而收起态要看的是第一行。
                    */
                    "backdrop-blur-[2px] backdrop-saturate-[120%]",
                  )
                : "live-text-banner tint-surface rounded-2xl border border-border/60 bg-card/60 px-4 py-3 backdrop-blur-xs",
            )}
            /*
              运行期标记：只加属性，不动样式、不动行为。

              部署之后不用浏览器也能回答两件事：挂件是否渲染、拿到几条数据。收起态的首帧
              由服务端给出，所以 curl 首页只看到首帧的 index；要看 index 随轮转变化仍然
              需要浏览器（水合之后 useEffect 才开始推进）。

              两个属性都取自组件里的 index 与 items，与轮转同源，不另立计数。横幅一支的
              类名里补了 `live-text-banner`（不带任何样式），两种摆法因此各有一个能选的
              锚点。
            */
            data-live-text-index={index}
            data-live-text-total={items.length}
            /*
              两端都是数：收起是 40，展开是量出来的那个高度。

              这正是原先做错的地方 —— 原先展开那一端写的是 auto，而 auto 与长度之间
              插不了值，于是收起那一下是硬切、没有任何动画。

              还没量到时给收起那个数，首帧本来就是收起的；量到之后再展开就有动画。
            */
            initial={false}
            animate={
              capsule
                ? {
                    height:
                      hovered && expandedHeight !== null
                        ? expandedHeight
                        : CAPSULE_HEIGHT_PX,
                    /*
                      ⚠️ 与高度放在**同一个 animate 对象**里，而不是各写一条过渡。

                      分开写的话两次补间会各自计时、各自被中途打断，高度走到一半时
                      模糊可能已经结束了 —— 合成起来是一顿一顿的。
                    */
                    backdropFilter: hovered
                      ? "blur(23px) saturate(180%)"
                      : "blur(2px) saturate(120%)",
                  }
                : undefined
            }
            transition={{ duration: swapSeconds, ease: EASE.standard }}
          >
            {/*
              ⚠️ 量高度用的影子。

              它是一份**完整换行、永远带着落款**的副本，绝对定位、`invisible` ——
              所以它不参与面板的尺寸，报出来的永远是「展开后有多高」。

              ⚠️ 它报出来的数会**直接当成面板的 height**，而 height 是 `border-box`
              的，所以要量的是面板的整个外框，三处都得对上：

                · `-inset-x-px` —— 往左右各撑出一像素，抵掉面板那两条边框，
                  这样它的**内容宽度**才与面板的内容区一样宽（宽度差一像素就可能
                  让文字多折一行，量出来的高度就跳一截）；
                · `border border-transparent` —— 把面板那两条边框的高度补进来；
                · `px-4 py-2.5` —— 与面板自己的内边距一致。

              少算 2px 的症状是展开之后落款被切掉一半，而那看起来像是「高度算错了」。
            */}
            {capsule ? (
              <div
                ref={measureRef}
                aria-hidden
                className="pointer-events-none invisible absolute top-0 -inset-x-px border border-transparent px-4 py-2.5"
              >
                <Line current={current} meta={meta} capsule measure />
              </div>
            ) : null}

            <div className={cn(capsule && "shrink-0")}>
              <AnimatePresence mode="wait" initial={false}>
                  <motion.div
                    key={current.id}
                    className="min-w-0"
                    initial={{ opacity: 0, y: 4 }}
                    animate={{
                      opacity: 1,
                      y: 0,
                      transition: { duration: swapSeconds, ease: EASE.standard },
                    }}
                    exit={{
                      opacity: 0,
                      y: -4,
                      transition: { duration: swapSeconds, ease: EASE.standard },
                    }}
                  >
                    {openDetail ? (
                      <button
                        type="button"
                        onClick={(event) =>
                          setOpened({
                            id: current.id,
                            rect: event.currentTarget.getBoundingClientRect(),
                          })
                        }
                        className="block w-full rounded-lg text-left focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                      >
                        <Line current={current} meta={meta} capsule={capsule} />
                      </button>
                    ) : (
                      <Line current={current} meta={meta} capsule={capsule} />
                    )}
                </motion.div>
              </AnimatePresence>
            </div>
          </motion.div>

          {/*
            轮换按钮。

            两条以上才出现 —— 只有一条时它是一枚按下去什么都不变的按钮。

            ⚠️ 默认 `w-0` 而不是「渲染出来但透明」：宽度真的为 0，正文那一边才能占满。
            四条过渡属性里必须写 `width` —— Tailwind v4 的 `w-*` 就是 `width`，
            与位移那条用的 `translate` 不同。

            ⚠️ 胶囊模式下**不写高度** —— 交给上面那层的 `items-stretch`，于是它始终与
            正文同高。它也有自己的模糊底，是半透明的，不是一块实色。
          */}
          {items.length > 1 ? (
            /*
              ⚠️ 宽度与外观分成两层，不能合在一个按钮上。

              合在一起的话，`opacity` 上那个延迟会**连带**把宽度变化也推迟，而这
              正好反了 —— 要的是「胶囊先向左退缩，按钮再渐变出来」。外面这一层只管
              让出地方（宽度与左边距），里面那一层管长什么样。

              ⚠️ 也没有任何缩放：按钮是以不透明度出现的，不是从小放大。
            */
            <button
              type="button"
              aria-label="换一条"
              onClick={() => manual(1)}
              className={cn(
                "grid shrink-0 place-items-center self-center overflow-hidden transition-[width,margin] duration-(--duration-spring) ease-spring motion-reduce:transition-none",
                "w-0 group-hover/capsule:ml-2 group-hover/capsule:w-9 focus-visible:ml-2 focus-visible:w-9",
                "focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
                capsule && "h-9",
              )}
            >
              <span
                data-slot="live-text-swap"
                className={cn(
                  "grid size-full place-items-center opacity-0 transition-opacity duration-(--duration-slow) delay-150 group-hover/capsule:opacity-100 focus-visible:opacity-100 motion-reduce:transition-none",
                  capsule
                    ? "rounded-full border border-white/25 text-white/80 backdrop-blur-[23px] backdrop-saturate-[180%]"
                    : "rounded-lg text-muted-foreground",
                )}
              >
                <RepeatIcon aria-hidden className="size-4" />
              </span>
            </button>
          ) : null}
        </div>
      </div>

      <ModalPresence>
        {opened ? (
          <LiveTextDetailModal
            key={opened.id}
            id={opened.id}
            rect={opened.rect}
            onClose={() => setOpened(null)}
          />
        ) : null}
      </ModalPresence>
    </>
  );
}

function Line({
  current,
  meta,
  capsule,
  measure = false,
}: {
  current: LiveTextWidgetItem;
  meta: string;
  capsule: boolean;
  /**
   * 这一份是给**量高度**用的影子，不是画给人看的。
   *
   * 它要的是「展开后有多高」，所以正文**完整换行**、落款**一直在** ——
   * 与画给人看的那一份恰好相反（那一份收起时截断、落款不占位）。
   * 两者的字号与行高必须一致，否则量出来的数不是展开后的真实高度。
   */
  measure?: boolean;
}) {
  return (
    <span className="flex min-w-0 flex-col">
      <span
        className={cn(
          capsule
            ? measure
              ? // 量高度用：完整换行，不截断、也不要省略号。
                "text-sm"
              : // 默认一行、写不下省略；悬浮时把限制撤掉，整句露出来。
                "truncate text-sm group-hover/capsule:overflow-visible group-hover/capsule:whitespace-normal"
            : "text-[0.95rem] leading-relaxed",
        )}
      >
        {current.content}
      </span>

      {meta ? (
        <span
          className={cn(
            "truncate text-xs",
            capsule
              ? /*
                  靠右。画给人看的那一份**只在悬浮时出现** —— 它与正文抢同一行高度，
                  而默认态那一行要给正文用。颜色比正文淡一档：它是落款，不是内容。

                  ⚠️ 影子那一份不能跟着 `hidden`：它一收，量出来的高度就少了落款
                  那一行，展开后会把落款切掉一半。
                */
                measure
                ? "text-right text-white/60"
                : "hidden text-right text-white/60 group-hover/capsule:block"
              : // 海报底图亮度不可控，压在一张亮画面上时普通灰会糊掉。
                "mt-0.5 text-muted-foreground",
          )}
        >
          {meta}
        </span>
      ) : null}
    </span>
  );
}
