"use client";

import * as React from "react";
import {
  motion,
  useInView,
  useMotionTemplate,
  type MotionValue,
  type UseInViewOptions,
} from "motion/react";

import { cn } from "@/lib/utils";

/**
 * 旅闻纪行票券用到的 Magic UI 效果。
 *
 * 全部按 Magic UI 官方注册表（magicui.design/r/<name>.json）取回的源码改写，
 * 对应关系如下：
 *   blur-fade 对应 TravelBlurFade
 *   glare-hover 对应 TravelGlare
 *   magic-card 对应 TravelSpotlight
 *   shine-border 对应 TravelShineBorder
 *   animated-gradient-text 对应 TravelLaserText
 *
 * 改写做四件事：颜色改成项目 CSS 变量（浅色与深色各有一套，见 globals.css 的
 * 旅闻段）；去掉 next-themes 依赖，深浅色由样式表判断；减弱动效与触屏设备下关闭
 * 位移、流动与高光，只保留静态表面；文字渐变去掉注册表源码里的无限 CSS 动画，
 * 改为只在指针移动时由 Motion 更新位置，静止时不动。
 */

/* 媒体查询                                                                    */

/**
 * 订阅一个媒体查询。
 *
 * 不使用 motion 的 `useReducedMotion`：本文件里所有「减弱动效」判据都走同一个
 * 入口，便于在设计规范要求的地方保持同一份行为；`useSyncExternalStore` 让客户端
 * 首帧就拿到真实值，不会先播一段动画再停。
 */
export function useMediaQuery(query: string): boolean {
  return React.useSyncExternalStore(
    (onChange) => {
      const list = window.matchMedia(query);
      list.addEventListener("change", onChange);
      return () => list.removeEventListener("change", onChange);
    },
    () => window.matchMedia(query).matches,
    () => false,
  );
}

/** 减弱动效。 */
export function useTravelReducedMotion(): boolean {
  return useMediaQuery("(prefers-reduced-motion: reduce)");
}

/** 精确指针设备（悬停可用）。触屏与遥控器等粗指针设备返回 false。 */
export function useFinePointer(): boolean {
  return useMediaQuery("(hover: hover) and (pointer: fine)");
}

/* blur-fade                                                                   */

const BLUR_FADE_MARGIN: UseInViewOptions["margin"] = "-60px";

/**
 * 进入视口时的模糊淡入。
 *
 * 与注册表源码的差别：`duration` 改用项目令牌换算，减弱动效下只保留透明度淡入，
 * 不做位移与模糊 —— 位移与模糊在减弱动效模式下最容易引起不适。
 */
export function TravelBlurFade({
  children,
  className,
  delay = 0,
  direction = "up",
  blur = "6px",
  offset = 10,
  once = true,
}: {
  children: React.ReactNode;
  className?: string;
  /** 秒。与项目动效令牌同一刻度，由调用点按顺序递进。 */
  delay?: number;
  direction?: "up" | "down" | "left" | "right";
  blur?: string;
  offset?: number;
  once?: boolean;
}) {
  const ref = React.useRef<HTMLDivElement>(null);
  const reduceMotion = useTravelReducedMotion();
  const inView = useInView(ref, { once, margin: BLUR_FADE_MARGIN });

  const axis = direction === "left" || direction === "right" ? "x" : "y";
  const sign = direction === "right" || direction === "down" ? -offset : offset;

  const hidden = reduceMotion
    ? { opacity: 0 }
    : { opacity: 0, [axis]: sign, filter: `blur(${blur})` };
  const visible = reduceMotion
    ? { opacity: 1 }
    : { opacity: 1, [axis]: 0, filter: "blur(0px)" };

  return (
    <motion.div
      ref={ref}
      initial="hidden"
      animate={inView ? "visible" : "hidden"}
      variants={{ hidden, visible }}
      transition={{
        delay: reduceMotion ? 0 : delay,
        duration: reduceMotion ? 0.15 : 0.45,
        ease: [0.22, 1, 0.36, 1],
      }}
      className={className}
    >
      {children}
    </motion.div>
  );
}

/* glare-hover                                                                 */

/**
 * 斜向掠过的高光层。
 *
 * 注册表源码用 `::before` 与 `background-position` 过渡；此处保留同一套
 * `linear-gradient` 与 `background-size` 几何，改成独立一层，因为票券需要同时叠
 * 镭射层与聚光层，伪元素只有一个。角度、尺寸、颜色、时长全部由 CSS 变量控制，
 * 变量从组件入参写进 style，样式表只负责过渡。
 */
export function TravelGlare({
  className,
  angle = 120,
  size = 250,
  duration = 650,
  color = "var(--travel-glare)",
}: {
  className?: string;
  /** 渐变角度，单位度。 */
  angle?: number;
  /** 高光块的百分比尺寸。 */
  size?: number;
  /** 掠过时长，单位毫秒。 */
  duration?: number;
  /** 高光颜色，默认取主题变量。 */
  color?: string;
}) {
  return (
    <span
      aria-hidden="true"
      className={cn("travel-glare", className)}
      style={
        {
          "--travel-glare-angle": `${angle}deg`,
          "--travel-glare-size": `${size}%`,
          "--travel-glare-duration": `${duration}ms`,
          "--travel-glare-color": color,
        } as React.CSSProperties
      }
    />
  );
}

/* magic-card                                                                  */

/**
 * 跟随指针的径向聚光。
 *
 * 注册表源码把指针位置写进两个 MotionValue，再用 `useMotionTemplate` 生成
 * `radial-gradient` 的圆心。此处沿用同样的做法，只把嵌套的边框与底色层省掉 ——
 * 票面已经有表面，聚光只作为上面的一层。
 */
export function TravelSpotlight({
  x,
  y,
  radius = 420,
  className,
  color = "var(--travel-spotlight)",
}: {
  /** 指针相对卡片的横坐标（像素）。 */
  x: MotionValue<number>;
  /** 指针相对卡片的纵坐标（像素）。 */
  y: MotionValue<number>;
  /** 光斑直径，单位像素。 */
  radius?: number;
  className?: string;
  color?: string;
}) {
  const background = useMotionTemplate`radial-gradient(${radius}px circle at ${x}px ${y}px, ${color}, transparent 70%)`;

  return (
    <motion.span
      aria-hidden="true"
      className={cn("travel-spotlight", className)}
      style={{ background }}
    />
  );
}

/* shine-border                                                                */

/**
 * 沿边框流动的光环。
 *
 * 沿用注册表源码的遮罩写法：两层 `linear-gradient` 的内容盒与边框盒做 xor，只留下
 * 边框一圈；`background-image` 是带透明间隔的径向渐变，`background-position` 由
 * keyframes 推动，看起来就是光在边框上走。
 */
export function TravelShineBorder({
  borderWidth = 1,
  duration = 8,
  shineColor = "var(--travel-shine)",
  className,
}: {
  borderWidth?: number;
  /** 一圈的时长，单位秒。 */
  duration?: number;
  shineColor?: string;
  className?: string;
}) {
  return (
    <span
      aria-hidden="true"
      className={cn("travel-shine-border", className)}
      style={
        {
          "--travel-shine-width": `${borderWidth}px`,
          "--travel-shine-duration": `${duration}s`,
          "--travel-shine-color": shineColor,
        } as React.CSSProperties
      }
    />
  );
}

/* animated-gradient-text                                                      */

/**
 * 票面上的镭射文字：默认是普通前景色，悬停时才显示镭射渐变。
 *
 * 注册表源码用无限 CSS 动画推动 `background-position`。票面上同时有多处渐变文字
 * （编号与出发到达地名），无限动画在无交互时会持续重绘并被观感读成「快速闪烁」，
 * 因此改为两层：底层始终是正常文字，上层是同一段文字用于渐变的副本，只在
 * 「精确指针设备悬停、且未开启减弱动效」时淡入；渐变位置仍只由指针移动驱动
 * （`pan`），静止时不产生任何动画。
 */
export function TravelLaserText({
  children,
  className,
  pan,
}: {
  children: React.ReactNode;
  className?: string;
  /** 指针横向位置（0 到 100），由票面传入；省略时渐变静止。 */
  pan?: MotionValue<number>;
}) {
  const backgroundPosition = useMotionTemplate`${pan ?? 50}% 50%`;

  return (
    <span className={cn("travel-laser-text", className)}>
      <span className="travel-laser-text-base">{children}</span>
      <motion.span
        aria-hidden="true"
        className="travel-laser-text-hover"
        style={pan === undefined ? undefined : { backgroundPosition }}
      >
        {children}
      </motion.span>
    </span>
  );
}
