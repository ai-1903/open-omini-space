"use client";

import * as React from "react";

import type { GalleryPhotoContract } from "@/lib/data/collections";
import { AgeMaskThumb } from "@/components/media/age-mask";
import { ShotOnBadgeFor } from "@/components/site/shot-on-badge";
import { formatBytes } from "@/lib/photo-format";
import { thumbhashToDataUrl } from "@/lib/thumbhash";
import { cn } from "@/lib/utils";

/**
 * 相册的瀑布流。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么自己算位置，而不是交给 CSS
 * ══════════════════════════════════════════════════════════════════════════
 * CSS 多列（`columns-3`）能排出漂亮的瀑布流，但它有一个要命的性质：内容被分成
 * 几**栏**、每栏各自向下堆。于是：
 *
 *   - DOM 顺序与视觉顺序**不一致**（第 4 张可能在第 2 栏顶部，而它在 DOM 里排第四）；
 *   - **没法虚拟化** —— 你不知道「哪一栏的哪一项现在在视口里」。
 *
 * 而站主明确要了虚拟化（「页面外的不加载，加载过但不在页面内的也不渲染」）。
 * 所以这里用绝对定位：每张图的 `x` / `y` 由我们算出来，于是「谁在视口里」是一个
 * 简单的不等式。
 *
 * ── 位置为什么能算得**准** ─────────────────────────────────────────────
 * 因为宽高在库里（`gallery_photos.width` / `height`，生成派生图时由 sharp 拿的）。
 * 高度 = 列宽 × (原高 / 原宽) —— 这在图片下载**之前**就是确定的，所以：
 *
 *   - 排版不依赖图片到达（这正是 `width`/`height` 那两列存在的理由）；
 *   - 虚拟化的判据是**真的**，不是一个「大概」。
 *
 * ⚠️ 这正是当初把那一对列做成 `notNull`（而不是沿用 `media` 那边可空的浏览器探测值）
 * 的原因 —— 见 `lib/db/schema.ts` 那张表上关于 `width` 的注释。
 */

/** 项与项之间的间距（像素）。 */
const GAP = 12;

/**
 * 骨架屏每一块的高度（像素）。
 *
 * ⚠️ **不要用 `Math.random()` 生成** —— 这个值同时被服务端与客户端首帧用到，
 * 两边不一致就是 hydration 不一致。而且 `react-hooks/purity` 也不允许在渲染期间
 * 调随机数（同一条约束在 `lib/site-tint.ts` 上踩过）。
 *
 * ── 为什么是 15 块 ──────────────────────────────────────────────────────
 * 三列各五块、每块两百多像素高，合起来一千两百像素上下 —— 稳稳超过一屏。
 * 这一点不是审美：骨架屏**必须比视口高**，否则首帧页面是短的、不出现纵向滚动条，
 * 等内容上来页面变高、滚动条才出现，容器宽度就会在那一刻少掉一条滚动条的宽度。
 * 那正是这一版要修掉的那个跳动，换个地方冒出来就没有意义了。
 *
 * 高度各不相同只是为了看起来像一片瀑布流，值本身没有含义。
 */
const SKELETON_HEIGHTS = [
  240, 180, 300, 200, 260, 160, 320, 220, 190, 280, 210, 170, 250, 300, 190,
];

/** 视口外多渲染一屏，滚动时不至于看到空白。 */
const OVERSCAN = 1;

/*
 * 入场动画要等「这一格进视口进得够多」才开始，而不是它刚碰到底边。
 *
 * 为什么需要这个数：虚拟化会把视口上下各多渲染一屏（`OVERSCAN`），那些图在**视口外**
 * 就解码完了。而淡入此前是由「解码完」触发的 —— 于是动画在用户看不见的地方就跑完了，
 * 滚过去看到的是一张已经静止的图，等于白做。
 *
 * 取 120px：照片格高约 200 到 400，露出 120px 大致是三分之一 —— 看得出它在动，又不至于
 * 让人等。再大就变成「滚过去了才突然冒出来」。
 */
const REVEAL_LEAD = 120;

/** 列数。断点与 Tailwind 的 `sm` / `lg` / `xl` 对齐，免得两处说的不是一件事。 */
function columnsFor(width: number): number {
  if (width >= 1280) return 4;
  if (width >= 1024) return 3;
  if (width >= 640) return 2;
  return 1;
}

type Placed = {
  photo: GalleryPhotoContract;
  x: number;
  y: number;
  width: number;
  height: number;
};

/**
 * 把照片依次放进**当前最矮的那一列**。
 *
 * 这是瀑布流的标准做法，也是「从上至下、按原始比例」这句话的算法版本：
 * 每张图找最短的列落下去，于是各列高度差始终最小。
 *
 * ⚠️ 不用「第 n 张放第 n % 列数 列」。那种写法看起来更简单，但当图片高度不一时
 * 各列会越差越多 —— 最后变成一道斜的阶梯，而每一列底部都留着大片空白。
 */
function layoutPhotos(
  photos: readonly GalleryPhotoContract[],
  columns: number,
  columnWidth: number,
): Placed[] {
  const heights = new Array<number>(columns).fill(0);

  return photos.map((photo) => {
    const height = Math.max(
      1,
      Math.round((columnWidth * photo.height) / photo.width),
    );

    let column = 0;
    for (let index = 1; index < columns; index += 1) {
      if (heights[index]! < heights[column]!) column = index;
    }

    const placed: Placed = {
      photo,
      x: Math.round(column * (columnWidth + GAP)),
      y: heights[column]!,
      width: columnWidth,
      height,
    };

    heights[column] = placed.y + height + GAP;
    return placed;
  });
}

export function GalleryMasonry({
  photos,
  showShotOn,
  onOpen,
}: {
  photos: readonly GalleryPhotoContract[];
  /** 站主那个开关（设置 → 外观 → 相册）。 */
  showShotOn: boolean;
  /**
   * 点开某一张。
   *
   * `index` 是它在 `photos` 里的位置（翻页要用）；`rect` 是被点那一格在视口里
   * 的位置 —— 详情的展开动画要用它当起点（见 `photo-lightbox.tsx` 的 `flip`）。
   * 位置在**点击的那一刻**取，因为滚动与重排之后它就变了。
   */
  onOpen?: (index: number, rect: DOMRect) => void;
}) {
  const containerRef = React.useRef<HTMLDivElement>(null);
  /*
    ⚠️ **`null` 是「还没量到」，不是一个可以拿来排版的数。**

    这里曾经写死过 `INITIAL_WIDTH = 1024`（服务端与客户端首帧都用它，图一个
    hydration 一致）。那个做法一致，但**不一致于真实宽度** —— 于是首帧按 1024 排一次、
    `useLayoutEffect` 量到真宽度之后再排一次，格子的宽度在页面上当场变一次。

    症状就是站主看到的那一条：整片瀑布流在刚加载出来的时候宽度突变二十来像素
    （三列、每列差 6 到 9 像素，铺满一行就是二十上下）。而它必然**看得见** ——
    服务端那版 HTML 先被浏览器画出来，React 要等 JS 下载完才 hydrate，
    中间隔的那几百毫秒就是那一下跳动。

    「服务端和客户端算得一样」和「算得对」是两件事。这里换成前者牺牲后者，
    所以拆掉它：没量到就画骨架屏，量到了再画真的。于是**错误的那一版排版从来
    没被画出来过**，也就无所谓要不要跟它对得上。
  */
  const [width, setWidth] = React.useState<number | null>(null);
  const [view, setView] = React.useState({ top: 0, height: 900 });

  /**
   * 已经「入场」到哪一条线 —— 视口底边减去 `REVEAL_LEAD` 的位置，**只增不减**。
   *
   * 用一个数而不是一组 id：格子是按 y 排的，「谁该入场了」就是「谁的顶边在这条线之上」，
   * 一个数就够。只增不减还有一层意思 —— 往回滚时不该重新播一遍入场。
   */
  const [revealedThrough, setRevealedThrough] = React.useState(0);

  /* 量容器宽度：ResizeObserver 而不是 window.addEventListener("resize") ——
     后者只在窗口变化时触发，而侧边栏折叠、滚动条出现这些都会改变容器宽度。 */
  React.useLayoutEffect(() => {
    const element = containerRef.current;
    if (!element) return;

    setWidth(element.clientWidth);

    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (entry) setWidth(Math.round(entry.contentRect.width));
    });

    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  /*
    视口在**页面**里的位置。

    这一页是整页滚动（不是内部滚动容器），所以要拿容器自己的 `offsetTop`
    把 `window.scrollY` 换算过来 —— 直接用 scrollY 会让判据整体偏移一个
    页头的高度，而那个偏移的症状是「滚动到相册时上半屏是空的」。
  */
  React.useEffect(() => {
    const element = containerRef.current;
    if (!element) return;

    const update = () => {
      const top = -element.getBoundingClientRect().top;
      const height = window.innerHeight;

      setView({ top, height });
      /*
        这个 setState 在值没变时会返回同一个数，React 因此跳过重渲染 —— 所以它不会
        让每次滚动多渲染一次。它只在「视口底边又往下推了」的时候才真的改变状态。
      */
      setRevealedThrough((previous) =>
        Math.max(previous, top + height - REVEAL_LEAD),
      );
    };

    update();
    window.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update);

    return () => {
      window.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
    };
  }, []);

  const measuring = width === null;

  const columns = measuring ? 1 : columnsFor(width);
  const columnWidth = measuring
    ? 1
    : Math.max(1, (width - GAP * (columns - 1)) / columns);

  /*
    ⚠️ 还没量到就交一个**空数组**，而不是按某个猜的宽度先排一版。

    空数组会让下面两句都自然退化成「什么都不渲染」：`totalHeight` 是 0，
    `visible` 是空的 —— 所以渲染那一层不需要为「在量」单独写一个分支。
  */
  const placed = React.useMemo(
    () => (measuring ? [] : layoutPhotos(photos, columns, columnWidth)),
    [measuring, photos, columns, columnWidth],
  );

  const totalHeight =
    placed.length > 0
      ? Math.max(...placed.map((item) => item.y + item.height))
      : 0;

  /*
    ⚠️ 虚拟化的判据。上下各多留 `OVERSCAN` 屏 —— 不留的话，快速滚动时
    会先看到一块空白，然后图片才「跳」进来。

    `view.top` 是**相册容器顶部**在视口中的位置（向上滚时为负）。
  */
  const visible = placed.filter(
    (item) =>
      item.y + item.height > view.top - view.height * OVERSCAN &&
      item.y < view.top + view.height * (OVERSCAN + 1),
  );

  const indexOf = React.useMemo(() => {
    const map = new Map<string, number>();
    photos.forEach((photo, index) => map.set(photo.id, index));
    return map;
  }, [photos]);

  return (
    /*
      ⚠️ 这一层**在两种状态下都是同一个元素**，量宽度的 `ResizeObserver` 挂在它身上。

      拆成两个元素（骨架一个、内容一个）会让 ref 在切换时搬家，而 `useLayoutEffect`
      的依赖是空的 —— 它不会再跑一次，观察器就永远停在那个已经卸载的节点上了。
      所以外壳不变，只在里面换孩子。
    */
    <div
      ref={containerRef}
      className="relative w-full"
      /*
        ⚠️ 在量的时候**不要**写 `height: 0`。骨架屏是靠自己的内容把页面撑起来的，
        外壳一旦钉死成 0 高，首帧的页面就是短的 —— 纵向滚动条要等内容上来才出现，
        那一刻容器宽度少一条滚动条，又是一次跳动（换了个地方冒出来而已）。
      */
      style={measuring ? undefined : { height: totalHeight }}
    >
      {measuring ? <MasonrySkeleton /> : null}

      {visible.map((item) => (
        <GalleryTile
          key={item.photo.id}
          item={item}
          index={indexOf.get(item.photo.id) ?? 0}
          showShotOn={showShotOn}
          revealed={item.y < revealedThrough}
          onOpen={onOpen}
        />
      ))}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* 骨架屏                                                                      */
/* -------------------------------------------------------------------------- */

/**
 * 还没量到宽度时铺的东西。
 *
 * ── 它为什么比「等比占位」更适合这里 ────────────────────────────────────
 * 瀑布流的每一格多高，取决于列宽 —— 而列宽正是还没量到的那个数。所以这一层**不能用
 * 真实比例**去铺，它只能是一片形状像瀑布流的灰块。好在它活着的时间只有「首帧到
 * hydration 完成」那一段，读者看到的是「有的东西在等」，而不是「排版错了一下」。
 *
 * ── 列数与 `columnsFor` 对齐 ────────────────────────────────────────────
 * `sm` / `lg` 两个断点（640 / 1024）与 `columnsFor` 的前两档是同一组数。
 * ⚠️ **这里刻意没有 `xl:columns-4`**：真实排版永远到不了四列 —— 外层的
 * `max-w-6xl` 是 1152px，再减掉左右各 24px 的 `px-6`，容器最宽 1104px，
 * 够不到 `columnsFor` 的四列线（1280）。所以骨架屏也不该有第四列，
 * 否则在宽屏上骨架是四列、内容是三列，那又是一次跳动。
 *
 * ── 不透明度归零由设置接管 ──────────────────────────────────────────────
 * 用 `animate-pulse` 这一个类名就够了：`html[data-skeleton="off"]` 那条规则会把动画
 * 停掉并把不透明度归零（占位的空间仍然留着）。所以这里不需要知道设置是什么。
 */
function MasonrySkeleton() {
  return (
    <div aria-hidden className="columns-1 gap-3 sm:columns-2 lg:columns-3">
      {SKELETON_HEIGHTS.map((height, index) => (
        // 高度是一串固定常量，下标就是这一块的身份 —— 拿它当 key 是稳的。
        <span
          key={index}
          className="mb-3 block break-inside-avoid animate-pulse rounded-xl bg-muted-foreground/15"
          style={{ height }}
        />
      ))}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* 一格                                                                        */
/* -------------------------------------------------------------------------- */

/**
 * 一张照片。
 *
 * ── 分级加载：模糊占位 → 缩略图 → （点开之后才是中清与原图）──────────────
 * 模糊图（24 px）用**背景图**铺在底下，缩略图（480 px）叠在上面。缩略图到达之前
 * 看到的就是那层模糊 —— 而不是一块灰色。它只有几百字节，几乎总是先到。
 *
 * 为什么不给模糊层加 `filter: blur()`：那张图只有 24 px，被拉到几百像素宽时
 * **本身就是模糊的**。再加一层 `blur()` 只是让浏览器多跑一遍滤镜。
 */
function GalleryTile({
  item,
  index,
  showShotOn,
  revealed,
  onOpen,
}: {
  item: Placed;
  index: number;
  showShotOn: boolean;
  /** 这一格是否已经进视口进得够多（见 `REVEAL_LEAD`）。入场动画要等它。 */
  revealed: boolean;
  onOpen?: (index: number, rect: DOMRect) => void;
}) {
  const { photo } = item;

  const [loaded, setLoaded] = React.useState(false);

  /*
    ⚠️ 解一次就存住。ThumbHash 的解析要跑一遍逆 DCT，而这个组件会因为
    `revealed`、`loaded` 反复重渲染 —— 每次渲染都解一遍是白烧 CPU。
  */
  const placeholder = React.useMemo(
    () => thumbhashToDataUrl(photo.thumbhash),
    [photo.thumbhash],
  );

  /*
    「该显示了吗」的两个条件合在一处：图解码好了，**而且**这一格已经进视口进得够多。

    合起来放在这里，是为了让骨架屏与图片的淡入读的是同一个数 —— 分头写的话，
    「骨架屏收起了但图还是透明的」这种中间态迟早会出现一次，而它的样子是
    「有一格忽然空了」，很难归因到两处判断不同步上。
  */
  const shown = loaded && revealed;

  return (
    <figure
      className="group absolute overflow-hidden rounded-xl bg-muted"
      style={{
        left: item.x,
        top: item.y,
        width: item.width,
        height: item.height,
      }}
    >
      {/*
        还没显示出来的时候铺什么。

        ⚠️ 判据是 `shown`（解码完了**而且**这一格已经进视口进得够多），不是只有 `loaded` ——
        虚拟化会把视口上下各多渲染一屏，那些图在视口外就解码完了；按 `loaded` 收起占位层，
        滚过去时看到的会是一块静止的灰底，而不是「在等」的样子。

        ── 两档占位 ──────────────────────────────────────────────────────────
        有 ThumbHash 的照片铺它解出来的色块 —— 那是「这张图的颜色先到了」，
        然后真图淡入盖上去。没有的照片（在这一列存在之前加进来的）退回骨架屏：
        用 `animate-pulse` 这一个类名就够了，`html[data-skeleton="off"]` 那条规则会
        自动接管（停掉动画、不透明度归零，占位的空间仍然留着）。
        底下那块 `bg-muted` 是最后一层兜底。
      */}
      {!shown ? (
        placeholder ? (
          /* 解出来的图与这一格的比例大致相同，`bg-cover` 铺满即可。 */
          <div
            aria-hidden
            className="absolute inset-0 bg-cover bg-center"
            style={{ backgroundImage: `url(${placeholder})` }}
          />
        ) : (
          <span
            aria-hidden
            className="absolute inset-0 animate-pulse bg-muted-foreground/15"
          />
        )
      ) : null}

      <button
        type="button"
        onClick={(event) =>
          onOpen?.(index, event.currentTarget.getBoundingClientRect())
        }
        className="block size-full cursor-zoom-in text-left"
        aria-label={photo.title || "查看这张照片"}
      >
        {/*
          ⚠️ 遮罩包在**按钮里面**，不是盖在它上面。

          列表里的读者只是划过，所以用两秒倒计时那种交互（`AgeMaskThumb`），
          而不是详情页那个按钮 —— 那正是站主要的「预览图一律用悬浮两秒」。
          包在按钮里让两件事各归各位：揭开的倒计时挂在这一层的 `mouseenter` 上，
          而点在遮罩上仍然冒泡到按钮、照常打开详情。
        */}
        <AgeMaskThumb rating={photo.ageRating} className="size-full">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={photo.thumbUrl}
            alt={photo.title || "相册里的照片"}
            /*
            ⚠️ `loading="lazy"` 在这里是**多余的**，而且有害：虚拟化已经决定了
            只渲染视口附近的那几张，浏览器再懒加载一次只会让它们在滚进来之后
            才开始下载。所以这里是 `eager` —— 渲染即下载，而渲染的范围是我们
            自己控制的。
          */
            loading="eager"
            decoding="async"
            className={cn(
              "size-full object-cover transition-opacity duration-(--duration-slower) ease-entrance group-hover:scale-[1.02]",
              shown ? "opacity-100" : "opacity-0",
            )}
            /*
            淡入要**同时**满足两件事 —— 图解码好了，而且这一格已经进视口进得够多了
            （`REVEAL_LEAD`）。只等解码的话，动画会在视口外跑完。

            用 `onLoad` 而不是 CSS 动画，因为要等的正是「这一张真的解码好了」。
            已经在缓存里的图不会再触发 `onLoad`，所以下面用 ref 兜一次：`complete`
            为真就当场记上。两条判据合起来不漏。
          */
            onLoad={() => setLoaded(true)}
            ref={(element) => {
              if (element?.complete) setLoaded(true);
            }}
          />

          {/* 悬停时压暗下半部分，让文字读得清。 */}
          <span
            aria-hidden
            className="absolute inset-x-0 bottom-0 h-1/2 bg-gradient-to-t from-black/70 to-transparent opacity-0 transition-opacity duration-(--duration-slow) group-hover:opacity-100"
          />

        <figcaption className="pointer-events-none absolute inset-x-0 bottom-0 translate-y-2 p-3 opacity-0 transition-all duration-(--duration-slow) group-hover:translate-y-0 group-hover:opacity-100">
          <span className="block truncate text-sm font-medium text-white">
            {photo.title || "未命名照片"}
          </span>

          <span className="mt-1 block truncate text-[11px] text-white/75">
            {[
              photo.mimeType.replace("image/", "").toUpperCase(),
              `${photo.width} × ${photo.height}`,
              formatBytes(photo.sizeBytes),
            ].join(" · ")}
          </span>

          {photo.tags.length > 0 ? (
            <span className="mt-1 block truncate text-[11px] text-white/60">
              {photo.tags.join(" · ")}
            </span>
          ) : null}

          {/*
            ⚠️ 它**自己会判断该不该显示**（认不出机型就返回 `null`），所以这里不需要
            再包一层条件 —— 那种「上下两处都要记得判」的写法迟早有一处忘掉。
          */}
          <ShotOnBadgeFor
            cameraModel={photo.cameraModel}
            enabled={showShotOn}
            className="mt-1.5 block"
          />
        </figcaption>
        </AgeMaskThumb>
      </button>
    </figure>
  );
}
