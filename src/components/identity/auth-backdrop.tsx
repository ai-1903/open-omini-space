import { AnimatedBackdrop } from "@/components/backgrounds/animated-backdrop";
import {
  loginBackgroundCss,
  loginMediaFilter,
  maskSides,
  type LoginBackground,
  type LoginMask,
} from "@/lib/settings/login-screen";

/**
 * 授权屏与独立登录页的背景层。
 *
 * 六种样式都收在组件内：弥散由 CSS 绘制；科技是线网粒子动画，复用首页已有的
 * `AnimatedBackdrop`；颜色、渐变与图片铺成一层；视频用一个原生元素。图片与视频另铺
 * 遮罩，深浅模式各一层，由 `dark:` 变体挑选。
 *
 * `prefers-reduced-motion` 分两处：视频用 `motion-reduce:hidden` 隐藏（本层），粒子的
 * 「只画一帧」由 `AnimatedBackdrop` 负责。弥散不含动画。
 */
export function AuthBackdrop({ background }: { background: LoginBackground }) {
  if (background.type === "diffuse") {
    return (
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 auth-diffuse-backdrop"
      />
    );
  }

  if (background.type === "tech") {
    /*
      粒子层自带近黑底（`AnimatedBackdrop` 的 DARK_BASE）：光点压在浅色页面上看不见，
      因此该层自行保证对比度。选「科技」时，深浅两种主题下背景层都是深的；登录卡片
      仍按主题着色，只有背景是深的。此举是该组件刻意的行为，本层不覆盖。
    */
    return (
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 overflow-hidden"
      >
        <AnimatedBackdrop effect="particles" intensity={1} />
      </div>
    );
  }

  if (background.type === "color" || background.type === "gradient") {
    return (
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0"
        style={loginBackgroundCss(background)}
      />
    );
  }

  const filter = loginMediaFilter(background) ?? undefined;
  /*
    模糊会把图层边缘摊开，铺不满时视口四周会露出一圈底色。放大一点把边缘推到视口
    之外，倍率随模糊等级增加，最高不超过 1.4 倍。
  */
  const overscan =
    background.blur > 0 ? 1 + Math.min(background.blur, 200) / 500 : 1;

  return (
    <>
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 overflow-hidden"
      >
        {background.type === "video" ? (
          <video
            className="motion-reduce:hidden h-full w-full object-cover"
            style={{ filter, transform: `scale(${overscan})` }}
            src={background.src}
            autoPlay
            muted
            loop
            playsInline
          />
        ) : (
          <div
            className="h-full w-full"
            style={{
              ...loginBackgroundCss(background),
              filter,
              transform: `scale(${overscan})`,
            }}
          />
        )}
      </div>
      <MaskOverlay mask={background.mask} />
    </>
  );
}

/** 遮罩的两层。颜色与不透明度来自设置，深浅模式各取一侧。 */
function MaskOverlay({ mask }: { mask: LoginMask }) {
  const sides = maskSides(mask);

  return (
    <>
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 dark:hidden"
        style={{
          backgroundColor: sides.light.color,
          opacity: sides.light.opacity / 100,
        }}
      />
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 hidden dark:block"
        style={{
          backgroundColor: sides.dark.color,
          opacity: sides.dark.opacity / 100,
        }}
      />
    </>
  );
}
