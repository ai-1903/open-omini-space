"use client";

import type { Container, ISourceOptions } from "@tsparticles/engine";
import * as React from "react";

import { toSrgbHex } from "@/lib/theme/srgb-color";
import { cn } from "@/lib/utils";

import type { PageCtaTexture } from "./contract";

/**
 * 号召行动块的自定义纹理层。
 *
 * 三种纹理各走一条按需加载的路径：
 *   等高线  d3-contour 在噪声场上取等值线，simplex-noise 提供噪声；
 *   粒子    @tsparticles/engine 的完整引擎，@tsparticles/slim 注册形状与更新器；
 *   颗粒    纯 CSS：feTurbulence 生成噪声作为遮罩，不需要任何依赖。
 *
 * 三条路径都只在纹理被选中、且块进入视口之后才加载与计算：本组件本身由
 * cta-block.tsx 引用，但 d3 与 tsparticles 都是动态 import，不进入首屏主包。
 *
 * 减弱动效：等高线与颗粒本来就是静态的；粒子在 prefers-reduced-motion 下保留
 * 星点但关闭移动。窄屏与触屏设备降低采样密度与粒子数量。
 */

export type CtaTextureLayerProps = {
  texture: PageCtaTexture;
  /** 已解析的 CSS 颜色，允许 light-dark()；子纹理一律用 currentColor 取值。 */
  color: string;
  /** 0-100。 */
  opacity: number;
  className?: string;
};

export function CtaTextureLayer({
  texture,
  color,
  opacity,
  className,
}: CtaTextureLayerProps) {
  const ref = React.useRef<HTMLDivElement | null>(null);
  const visible = useFirstVisible(ref);

  if (texture === "none") return null;

  const strength = Number.isFinite(opacity)
    ? Math.min(100, Math.max(0, opacity)) / 100
    : 0;

  return (
    <div
      ref={ref}
      aria-hidden
      className={cn(
        "pointer-events-none absolute inset-0 overflow-hidden",
        className,
      )}
      style={{ color, opacity: strength }}
    >
      {texture === "grain" ? <GrainTexture /> : null}
      {texture === "contour" && visible ? <ContourTexture /> : null}
      {texture === "particles" && visible ? <ParticleTexture /> : null}
    </div>
  );
}

/**
 * 第一次进入视口后保持为真。
 *
 * 纹理是装饰层：滚出视口后不销毁、不重建。持续运行的代价远低于反复创建与销毁，
 * 且可避免明显的重播。
 */
function useFirstVisible(ref: React.RefObject<HTMLElement | null>): boolean {
  const [visible, setVisible] = React.useState(false);

  React.useEffect(() => {
    const element = ref.current;
    if (element === null) return;

    if (typeof IntersectionObserver === "undefined") {
      // 在 effect 里同步 setState 会触发一次级联渲染；放到与观察器回调同档的
      // 定时任务里，行为一致且不阻塞本次提交。
      const timer = window.setTimeout(() => setVisible(true), 0);

      return () => window.clearTimeout(timer);
    }

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisible(true);
          observer.disconnect();
        }
      },
      { rootMargin: "160px 0px" },
    );

    observer.observe(element);

    return () => observer.disconnect();
  }, [ref]);

  return visible;
}

/* 颗粒 */

/**
 * feTurbulence 生成的噪声位图，作为纯色元素的透明度遮罩。
 *
 * 固定 140px 平铺，颜色由外层 currentColor 提供 —— 因此浅色与深色的纹理颜色能用
 * 同一个 DOM 表达。数据 URI 是常量，不拼接任何用户输入。
 */
const GRAIN_MASK =
  "url(\"data:image/svg+xml," +
  encodeURIComponent(
    "<svg xmlns='http://www.w3.org/2000/svg' width='140' height='140'>" +
      "<filter id='g'><feTurbulence type='fractalNoise' baseFrequency='0.82' " +
      "numOctaves='2' stitchTiles='stitch'/>" +
      "<feColorMatrix type='saturate' values='0'/></filter>" +
      "<rect width='140' height='140' filter='url(#g)'/></svg>",
  ) +
  "\")";

function GrainTexture() {
  return (
    <span
      className="absolute inset-0"
      style={{
        backgroundColor: "currentColor",
        maskImage: GRAIN_MASK,
        maskSize: "140px 140px",
        WebkitMaskImage: GRAIN_MASK,
        WebkitMaskSize: "140px 140px",
      }}
    />
  );
}

/* 等高线 */

/** 可复现的伪随机数：同一块页面每次渲染得到同一组等高线。 */
function mulberry32(seed: number): () => number {
  let state = seed >>> 0;

  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);

    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

function formatCoordinate(value: number): string {
  return (Math.round(value * 10) / 10).toString();
}

/** 把 MultiPolygon 坐标压成一条 path；坐标系按列数等比缩放。 */
function contourToPath(
  coordinates: number[][][][],
  columns: number,
): string {
  const scale = 100 / columns;
  const parts: string[] = [];

  for (const polygon of coordinates) {
    for (const ring of polygon) {
      if (ring.length < 2) continue;

      ring.forEach((point, index) => {
        const command = index === 0 ? "M" : "L";
        parts.push(
          `${command}${formatCoordinate(point[0] * scale)},${formatCoordinate(point[1] * scale)}`,
        );
      });

      parts.push("Z");
    }
  }

  return parts.join("");
}

type ContourShape = { path: string; viewBox: string };

function ContourTexture() {
  const [shape, setShape] = React.useState<ContourShape | null>(null);

  React.useEffect(() => {
    let cancelled = false;

    void (async () => {
      // 两个库都只在真正需要等高线时加载。
      const [d3, { createNoise2D }] = await Promise.all([
        import("d3-contour"),
        import("simplex-noise"),
      ]);

      if (cancelled) return;

      const narrow =
        typeof window !== "undefined" &&
        window.matchMedia("(max-width: 640px)").matches;
      const columns = narrow ? 72 : 112;
      const rows = narrow ? 44 : 68;

      const noise2D = createNoise2D(mulberry32(0x9e3779b9));
      const values: number[] = [];

      for (let row = 0; row < rows; row += 1) {
        for (let column = 0; column < columns; column += 1) {
          const x = column / columns;
          const y = row / rows;

          values.push(
            noise2D(x * 3.4, y * 3.4) * 0.82 +
              noise2D(x * 7.8 + 13.1, y * 7.8 + 7.7) * 0.18,
          );
        }
      }

      const contours = d3
        .contours()
        .size([columns, rows])
        .thresholds([-0.5, -0.3, -0.1, 0.1, 0.3, 0.5])(values);

      if (cancelled) return;

      setShape({
        path: contours
          .map((contour) => contourToPath(contour.coordinates, columns))
          .filter((path) => path !== "")
          .join(""),
        viewBox: `0 0 100 ${formatCoordinate((rows / columns) * 100)}`,
      });
    })().catch((error: unknown) => {
      // 纹理是装饰层：库加载或计算失败时保持无纹理，不影响块内容。
      console.warn("[cta-texture] 等高线纹理加载失败。", error);
    });

    return () => {
      cancelled = true;
    };
  }, []);

  if (shape === null) return null;

  return (
    <svg
      viewBox={shape.viewBox}
      preserveAspectRatio="none"
      className="size-full"
    >
      <path
        d={shape.path}
        fill="none"
        stroke="currentColor"
        strokeWidth={0.32}
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}

/* 粒子 */

/**
 * 全页共用的引擎初始化。
 *
 * loadSlim 必须在引擎第一次 init 之前调用，且只能成功调用一次：多次注册同一批
 * 插件会抛 pluginRegisterAfterLoad 或重复注册。页面可能同时有多块号召行动块，
 * 因此用模块级 Promise 收口。
 */
let particlesReady: Promise<typeof import("@tsparticles/engine")> | null = null;

function ensureParticlesReady(): Promise<typeof import("@tsparticles/engine")> {
  if (particlesReady === null) {
    particlesReady = (async () => {
      const [engine, { loadSlim }] = await Promise.all([
        import("@tsparticles/engine"),
        import("@tsparticles/slim"),
      ]);

      await loadSlim(engine.tsParticles);

      return engine;
    })();
  }

  return particlesReady;
}

let particleContainerSeq = 0;

/**
 * 粒子纹理。
 *
 * 主题切换后按新颜色重建容器：引擎按像素绘制，颜色在创建时解析一次，不随 CSS
 * 变量变化；浅色主题的深色星点留在深色底上会看不清。
 */
function ParticleTexture() {
  const canvasRef = React.useRef<HTMLCanvasElement | null>(null);

  React.useEffect(() => {
    const canvas = canvasRef.current;
    if (canvas === null) return;

    const element: HTMLCanvasElement = canvas;
    let disposed = false;
    let generation = 0;
    let container: Container | undefined;

    function colorScheme(): string {
      return window.getComputedStyle(document.documentElement).colorScheme;
    }

    async function mount(): Promise<void> {
      const current = (generation += 1);
      const { tsParticles } = await ensureParticlesReady();

      if (disposed || current !== generation || !element.isConnected) return;

      const reduceMotion = window.matchMedia(
        "(prefers-reduced-motion: reduce)",
      ).matches;
      const narrow = window.matchMedia(
        "(max-width: 640px), (pointer: coarse)",
      ).matches;
      const color = toSrgbHex(
        window.getComputedStyle(element).color,
      );

      particleContainerSeq += 1;

      const options = {
        fullScreen: { enable: false },
        detectRetina: true,
        fpsLimit: reduceMotion ? 30 : 45,
        pauseOnBlur: true,
        pauseOnOutsideViewport: true,
        background: { color: { value: "transparent" } },
        interactivity: {
          events: {
            onHover: { enable: false },
            onClick: { enable: false },
            resize: { enable: true },
          },
        },
        particles: {
          number: {
            value: reduceMotion ? 16 : narrow ? 22 : 34,
            density: { enable: true, width: 720, height: 480 },
          },
          // v4 把颜色、填充与描边收到 paint 下；旧版的 particles.color 会被静默忽略。
          paint: {
            color: { value: color },
            fill: {
              enable: true,
              opacity: { min: 0.2, max: reduceMotion ? 0.45 : 0.7 },
            },
            stroke: { width: 0 },
          },
          size: { value: { min: 0.8, max: 2.2 } },
          shape: { type: "circle" },
          links: { enable: false },
          move: {
            enable: !reduceMotion,
            speed: { min: 0.12, max: 0.5 },
            direction: "none",
            random: true,
            straight: false,
            outModes: { default: "out" },
          },
        },
      } satisfies ISourceOptions;

      const loaded = await tsParticles.load({
        id: `cta-particles-${particleContainerSeq}`,
        element,
        options,
      });

      if (disposed || current !== generation) {
        loaded?.destroy();
        return;
      }

      container = loaded;
    }

    function remount(): void {
      generation += 1;
      container?.destroy();
      container = undefined;

      void mount().catch((error: unknown) => {
        // 粒子是装饰层：引擎或插件加载失败时保持无纹理。
        console.warn("[cta-texture] 粒子纹理加载失败。", error);
      });
    }

    let scheme = colorScheme();
    const observer = new MutationObserver(() => {
      const next = colorScheme();
      if (next === scheme) return;

      scheme = next;
      remount();
    });

    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class", "style"],
    });

    void mount().catch((error: unknown) => {
      // 粒子是装饰层：引擎或插件加载失败时保持无纹理。
      console.warn("[cta-texture] 粒子纹理加载失败。", error);
    });

    return () => {
      disposed = true;
      generation += 1;
      observer.disconnect();
      container?.destroy();
      container = undefined;
    };
  }, []);

  return <canvas ref={canvasRef} className="size-full" />;
}
