import { OutboundAnchor } from "@/components/site/outbound-anchor";
import {
  LINKER_REACHABILITY_LABELS,
  type LinkerReachability,
} from "@/lib/linker";
import { cn } from "@/lib/utils";

/**
 * 一张友链卡片。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它为什么不认识分类
 * ══════════════════════════════════════════════════════════════════════════
 * 把分类写死成几个枚举、每种配一套视觉，这条路在我们这里不成立：
 * 分类是一张真表，站主随时能加第四个、名字也能改。
 *
 * 这一版的办法是：**卡片根本不知道自己是哪个分类。** 分类只决定它出现在哪一节，
 * 不进入卡片的任何视觉；强调色来自链接自己的 `accentColor`，与分类无关。
 * 于是分类从 3 个长到 30 个，这个文件一行都不用改。
 *
 * ── 它也不认识数据层 ────────────────────────────────────────────────────
 * 入参是下面那个 `LinkerCardData`，不是 `PublicLinkerLink`。多出来那两个字段
 * （`id` 与 `categoryId`）卡片用不上，而**申请页的实时预览要渲染一个还没提交、
 * 因而也没有 id 的卡片** —— 两边共用同一个组件，就不必再画一份「预览专用卡片」。
 * 预览与真卡片不一致，是这类界面最常见的毛病，而根源永远是同一样东西画了两遍。
 *
 * 📌 所以这里**不 import `lib/linker/service`**（那个模块带 `server-only`，
 * 装进客户端组件会让构建失败）。类型从 `lib/linker` 引，那是零依赖的那一层。
 */

/** 卡片真正要用到的那几个字段。`PublicLinkerLink` 结构上满足它。 */
export type LinkerCardData = {
  name: string;
  url: string;
  description: string;
  iconUrl: string | null;
  /** 形如 `R G B / A`。自由文本，服务端不作校验，所以这里要能接住任何东西。 */
  accentColor: string | null;
  reachability: LinkerReachability;
  latencyMs: number | null;
};

/**
 * 从那串 `R G B / A` 里取出色相；取不出返回 `null`。
 *
 * 为什么要色相而不是直接用它当颜色：卡片上那层散射是**低饱和**的，直接拿站点的
 * 品牌色铺上去会浓得像一块色卡。只取色相、饱和度与明度由主题那边统一压住，
 * 出来的才是「同一族的、淡淡的一层」—— 这正是「同色域低饱和度」那句话要的东西。
 *
 * ⚠️ 这里的正则与 `linker-apply-form.tsx` 那边**是各自的一份** —— 那边管的是把站主
 * 填的东西写成 `R G B / A`，这边管的是把库里那串读回来。两边中间隔着一个契约，
 * 而契约明说这一列不作校验，所以要能接住任何东西。
 */
function hueFromAccent(raw: string | null): number | null {
  if (!raw) return null;

  const matched = /^\s*(\d{1,3})\s+(\d{1,3})\s+(\d{1,3})/.exec(raw);
  if (!matched) return null;

  const [r, g, b] = [matched[1], matched[2], matched[3]].map(Number) as [
    number,
    number,
    number,
  ];
  if ([r, g, b].some((value) => value > 255)) return null;

  // 灰色没有色相可言 —— 那时不给散射，卡片就回到中性的那一档。
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  if (max === min) return null;

  const span = max - min;
  const raw6 =
    max === r
      ? ((g - b) / span) % 6
      : max === g
        ? (b - r) / span + 2
        : (r - g) / span + 4;

  return Math.round((((raw6 * 60) % 360) + 360) % 360);
}

/**
 * 名称的头一个字。
 *
 * 用展开而不是 `name[0]` —— 后者按 UTF-16 码元切，一个 emoji 或生僻字会被切成
 * 半个代理对，画出来是一个替换字符方块。
 */
function firstGlyph(name: string): string {
  return [...name.trim()][0] ?? "?";
}

/** 延迟数字：只在真的测到了、且这一档确实是「可访问」时才显示。 */
function latencyLabel(link: LinkerCardData): string | null {
  if (link.reachability !== "online") return null;
  if (link.latencyMs === null || !Number.isFinite(link.latencyMs)) return null;

  return `${Math.round(link.latencyMs)} 毫秒`;
}

export function LinkerCard({ link }: { link: LinkerCardData }) {
  /*
    ⚠️ 只有 `offline` 是不可点的。

    `unknown` 不是「坏」，是「没测到 / 测了但结果不可信」，所以它照常可以点 ——
    把一个我们其实不知道好坏的站挡在门外，是拿访客的体验去替一个不存在的事实买单。
  */
  const offline = link.reachability === "offline";
  const latency = latencyLabel(link);

  const content = (
    <>
      {/*
        图标层。

        ── 为什么是 `<img>` 而不是 `background-image` ──────────────────────
        参考实现把地址拼进一个 CSS 变量（`--mtl-icon-url: url(...)`）。那个地址
        来自访客填的申请表单，也就是说它是一段不可信文本；拼进 CSS 时，一个 `)`
        就能把声明拆开。`<img src>` 由 React 负责转义，不存在这个问题。

        ── 那一层遮罩：径向，不是线性 ────────────────────────────────────
        `mask-image` 里的渐变**不画任何东西**，它只给每个像素一个不透明度。所以
        这里用 `transparent → currentColor`，而不是写一个真的黑色 —— 用了色值反而
        会让 `check:colors` 把它当成新增的硬编码颜色
        （`scripts/check-css-colors.mjs` 里有一段专门讲这个）。

        ⚠️ **用径向而不是线性。** 线性渐变只把一个方向上的不透明度拉成一道斜坡，
        图标是被「从左边擦掉」的 —— 它剩下的形状仍然跟着这一半的方框走，是一块
        上边与下边都切齐的方形。径向按「到中心的距离」衰减，图标收成一个边缘柔化的
        圆，看起来像从卡片后面透出来的一团光。

        ── 圆心为什么在 `100% 50%`，不在正中间 ────────────────────────────
        圆心在正中间（`50% 50%`）的话，衰减是**以图标中心向两边对称铺开**的，
        右侧那半边也会跟着淡掉。要的是「左边化开、右边实」，所以圆心落在图标的
        **右缘中点**：从那里向左衰减，右侧始终是最实的一端。

        ── 半径为什么是 `farthest-side` ────────────────────────────────────
        这一半是个长方形（宽是卡片的一半，高是整张卡）。`farthest-side` 取到最远
        那条边的距离，对它是「到左缘的距离」＝这一半的宽度。卡片宽高比接近 2:1 时，
        这一半的宽度恰好等于卡片高度 —— 于是**直径约等于卡片高度的两倍**，也就是
        想要的那个尺度。

        ⚠️ 不要改回 `closest-side`：那以短边为准，半径只剩卡片高度的一半，圆缩在
        图标中间，右侧一大圈都是被裁掉的方角。

        ── 两个色标之间不加中间档 ──────────────────────────────────────────
        `currentColor 0%, transparent 100%` 让衰减**走满整条半径**：圆心最实，
        到半径尽头刚好透明。中间插一档（比如 `currentColor 45%`）会让衰减挤在后半
        段，前半段是一块死平的颜色，看着像「到一半才突然开始化」。
      */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-y-0 right-0 z-0 w-1/2 [mask-image:radial-gradient(circle_farthest-side_at_100%_50%,currentColor_0%,transparent_100%)]"
      >
        {/*
          ── 两档取值 ──────────────────────────────────────────────────────
          静止时是一块近乎看不见的水印：饱和度压到 20%、不透明度 12%。指针落在
          卡片上才「化开」—— 饱和度回到正常、不透明度升到 65%。

          ⚠️ **悬停那一档停在 65%，不是 100%。** 图标是背景而非主体，升满会把它
          推到与站名、描述同一层权重上，卡片读起来就乱了先后。

          ⚠️ **深色下没有另给一档。** 参考实现在深色里把不透明度压得更低
          （亮色 0.25 / 深色 0.19），这一版两处用同一个 12%。
        */}
        <div
          className={cn(
            "size-full transition-[opacity,filter] duration-(--duration-slow) ease-standard motion-reduce:transition-none",
            offline
              ? // 离线卡片：饱和度恒为 0，悬停也不恢复 —— 灰度本身就是那个状态。
                "opacity-[0.12] saturate-0"
              : "opacity-[0.12] saturate-[0.2] group-hover/linker:opacity-[0.65] group-hover/linker:saturate-100",
          )}
        >
          {link.iconUrl ? (
            /*
              ⚠️ 原生 `<img>` 而不是 `next/image`：地址来自访客填的申请表单，可能是
              任意外站域名，而 `next/image` 要求远端主机预先登记在 `remotePatterns`
              里。站内头像、自定义社交图标、Hero 背景走的是同一个决定。
            */
            // eslint-disable-next-line @next/next/no-img-element -- 见上面的说明
            <img
              src={link.iconUrl}
              alt=""
              loading="lazy"
              decoding="async"
              className="size-full object-cover"
            />
          ) : (
            /*
              ⚠️ 没有图标时**不留空**。

              参考实现在这种情况下右半直接是空白，卡片看起来像缺了一块。用名称
              首字撑起来，形状就还是完整的 —— 而它同样走遮罩与那档低不透明度，
              所以看着是一块水印，不是一行忘了处理的文字。
            */
            <span className="flex size-full items-center justify-center font-heading text-5xl font-medium text-foreground select-none">
              {firstGlyph(link.name)}
            </span>
          )}
        </div>
      </div>

      {/* 文字区。宽度上限一半，与图标区不重叠。 */}
      <div className="relative z-1 flex max-w-1/2 flex-col gap-1">
        <span className="truncate font-heading text-base font-medium">
          {link.name}
        </span>
        {/*
          `description` 没有时是**空串**（契约如此），不是 null。空串就直接不渲染
          这一段 —— 留一个空的行内元素会白占一行高度，网格里各张卡片的底行也就
          对不齐了。
        */}
        {link.description ? (
          <span className="line-clamp-2 text-sm leading-relaxed text-muted-foreground">
            {link.description}
          </span>
        ) : null}
      </div>

      {/* 状态行。`mt-auto` 把它压到卡片底部，让网格里各张卡片的底行对齐。 */}
      <div className="relative z-1 mt-auto flex items-center gap-2 pt-4 text-xs">
        <span
          className={cn(
            "flex items-center gap-1.5",
            /*
              ⚠️ `unknown` 用中性色，**不能**用告警色。

              它覆盖的不只是「还没探测过」，还有「探测了但结果不可信」（超时、
              被 WAF 挡下）。把不知道画成失联，会让站主去处理一批其实好着的站。
            */
            link.reachability === "online"
              ? "text-success"
              : link.reachability === "offline"
                ? "text-caution"
                : "text-muted-foreground",
          )}
        >
          <span
            className={cn(
              "size-1.5 rounded-full bg-current",
              // 探测中／结果不可信不加动效，只有明确的「可访问」才配一个稳定的小点。
              link.reachability === "unknown" && "opacity-60",
            )}
          />
          {LINKER_REACHABILITY_LABELS[link.reachability]}
        </span>

        {latency ? (
          <span className="ml-auto text-muted-foreground">{latency}</span>
        ) : null}
      </div>
    </>
  );

  const shell = cn(
    "tint-surface group/linker relative flex min-h-40 flex-col gap-2 overflow-hidden rounded-2xl border border-border/60 bg-card/60 p-5",
    /*
      ⚠️ `backdrop-blur-xs` 必须写成 **Tailwind 工具类**，不能在这个文件里裸写
      `backdrop-filter`。

      全站有一个「关闭半透明模糊」的档位，它靠
      `html[data-blur="off"] [class*="backdrop-blur"]` 这个选择器工作，并在同一处
      把 `bg-card/` 一类的半透明底色换成不透明的 `--card`。裸写属性就绕过了它 ——
      站主关掉模糊之后，卡片会留下一块透光的玻璃，底下的正文直接穿上来，
      比开着模糊更难读。

      ── 为什么是 4px 而不是参考实现的 40px ─────────────────────────────
      毛玻璃只在**背后有东西**时才看得见。本站的页面背景是纯色，卡片背后通常也是
      纯色，40px 与 4px 的观感差别很小，而合成开销差很多 —— 这个网格里可能有几十
      张卡，每一张都要多一次图层合成。
    */
    /*
      ── 卡片对指针不做任何回应 ──────────────────────────────────────────────
      没有上浮、没有阴影、没有边框染色。这一页是**一排要读的条目**，不是一排按钮：
      十几张卡各自在指针经过时抬一下、把边框换成自己的颜色，读起来是一片乱动。
      少即是多 —— 站主 2026-09-15 定的。

      📌 原先这里挂着 `hover:-translate-y-1 hover:shadow-md` 与一条强调色边框，
      以及为它们准备的那条过渡（`transition-[translate,box-shadow,border-color]`）。
      过渡属性里那个 `translate` 而不是 `transform` 的坑还在 `live-text-grid.tsx`
      的文件头记着，将来谁要加回位移动画，先去读那一段。
    */
    "backdrop-blur-xs",
    offline ? "cursor-default" : "cursor-pointer",
  );

  /*
    `--tint-hue` 给卡面那层左上散射 —— 它要的只是**色相**，饱和与明度交给主题统一
    压住，于是每一张卡片的光都是它自己那一族的、淡淡的一层。

    ⚠️ 不给 `--tint-hue` 的话，卡片会继承页面那一份；而晨昏主题下页面那一份是
    每次刷新随机的，友链卡片就会跟着页面一起乱变色。

    📌 这里原先还有第二个变量 `--linker-accent`，只服务于悬停时那条染色边框。
    悬停那一套撤掉之后它就没有读者了，一并去掉 —— 留着一个没人读的变量，
    下一个人会以为它还在被哪里用着。
  */
  const hue = hueFromAccent(link.accentColor);

  const style = {
    /*
      ⚠️ 没设卡片颜色时**什么都不写**，让它继承页面那一份 —— 页面的色相在晨昏主题下
      每次刷新都在换，所以那些卡片就是随机色。

      这与「有颜色就用它自己那一族」并不冲突：设了颜色是站主指定，没设是随页面走。
    */
    ...(hue !== null ? { "--tint-hue": hue } : {}),
  } as React.CSSProperties;

  /*
    ⚠️ 不可点的卡片**不是一个链接**。

    参考实现把它渲染成 `<a href="javascript:void(0)">`，于是键盘仍然能聚焦到一个
    什么都不做的链接上 —— 用 Tab 走过去要按好几次才越得过去，而每一次都没有反馈。
    判据：只用 Tab 走一遍，焦点不该停在离线卡片上。
  */
  if (offline) {
    return (
      <div className={shell} style={style}>
        {content}
      </div>
    );
  }

  /*
    ⚠️ `follow` 是这一处唯一传它的地方 —— **友情链接不带 `nofollow`**。

    其余每一处外链（正文、评论、瞬息、许可协议、链接卡片）都不传，于是当外链检测
    开着时它们都会带上 `nofollow`。友链是站主自己挑的、愿意为之背书的一批地址，
    对它们说「本站不推荐这个链接」是反的。
  */
  return (
    <OutboundAnchor
      href={link.url}
      follow
      className={cn(
        shell,
        // 焦点环要看得见 —— 参考实现完全没有 `:focus-visible` 样式。
        "focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
      )}
      style={style}
    >
      {content}
    </OutboundAnchor>
  );
}
