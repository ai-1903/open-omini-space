"use client";

import * as React from "react";

import type { BackgroundEffectId } from "@/lib/validation/background";

/**
 * 动态背景效果。
 *
 * 三个效果都在同一块 canvas 上实现，而不是一个用 canvas、另一个用 CSS 动画：
 * 混着来意味着两套「暂停 / 重绘 / 尊重 reduce-motion」的逻辑，而这些恰恰是
 * 最容易漏掉一半的地方。
 *
 * ── 几条不显眼但必要的处理 ──────────────────────────────────────────────
 *
 * 1. **自带深色底**。效果层先铺一层近黑，再画光点与曲线。不这么做的话，粒子
 *    压在浅色页面上会完全看不见 —— 效果本身就该保证自己的对比度，而不是指望
 *    上层页面是什么颜色。
 *
 * 2. **DPR 封顶到 2**。4K 屏上 devicePixelRatio 可能更高，而这块 canvas 覆盖
 *    整个视口，像素数按平方增长；再高的收益肉眼不可见，开销却是实打实的。
 *
 * 3. **标签页隐藏时停帧**。背景动画没人看的时候不该继续烧 CPU —— 这是这类
 *    组件最常被忘掉的一条。
 *
 * 4. **prefers-reduced-motion 时只画一帧**。不是关掉效果（那样背景会变成纯黑
 *    块），而是画一幅静止的构图，视觉上仍然成立。
 */

const DARK_BASE = "#08080c";
const MAX_DPR = 2;

type Particle = { x: number; y: number; vx: number; vy: number };

type Curve = {
  phase: number;
  amplitude: number;
  speed: number;
  offset: number;
  hue: number;
};

export function AnimatedBackdrop({
  effect,
  intensity,
}: {
  effect: BackgroundEffectId;
  intensity: number;
}) {
  const canvasRef = React.useRef<HTMLCanvasElement>(null);

  React.useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const context = canvas.getContext("2d");
    if (!context) return;

    const motionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");

    let width = 0;
    let height = 0;
    let particles: Particle[] = [];
    let curves: Curve[] = [];
    let frame = 0;
    let elapsed = 0;
    let last = 0;

    function seed() {
      // Counts scale with area so a phone and a 4K monitor get a similar
      // density rather than the same absolute number.
      const area = (width * height) / 1000;
      const particleCount = Math.round(
        Math.min(140, Math.max(24, area * 0.12)) * intensity,
      );

      particles = Array.from({ length: particleCount }, () => ({
        x: Math.random() * width,
        y: Math.random() * height,
        vx: (Math.random() - 0.5) * 0.22,
        vy: (Math.random() - 0.5) * 0.22,
      }));

      const curveCount = Math.max(3, Math.round(5 * intensity));
      curves = Array.from({ length: curveCount }, (_, index) => ({
        phase: Math.random() * Math.PI * 2,
        amplitude: height * (0.06 + Math.random() * 0.1),
        speed: 0.12 + Math.random() * 0.18,
        offset: (height / (curveCount + 1)) * (index + 1),
        hue: 190 + index * 34,
      }));
    }

    function resize() {
      const dpr = Math.min(window.devicePixelRatio || 1, MAX_DPR);
      width = canvas!.clientWidth;
      height = canvas!.clientHeight;
      canvas!.width = Math.max(1, Math.floor(width * dpr));
      canvas!.height = Math.max(1, Math.floor(height * dpr));
      context!.setTransform(dpr, 0, 0, dpr, 0, 0);
      seed();
    }

    function paintParticles() {
      context!.fillStyle = DARK_BASE;
      context!.fillRect(0, 0, width, height);

      for (const particle of particles) {
        particle.x += particle.vx;
        particle.y += particle.vy;

        // Wrap rather than bounce: a bounce reads as a wall, a wrap reads as
        // an endless field.
        if (particle.x < 0) particle.x += width;
        if (particle.x > width) particle.x -= width;
        if (particle.y < 0) particle.y += height;
        if (particle.y > height) particle.y -= height;
      }

      // Lines first, so the dots sit on top of them.
      for (let i = 0; i < particles.length; i += 1) {
        for (let j = i + 1; j < particles.length; j += 1) {
          const a = particles[i]!;
          const b = particles[j]!;
          const distance = Math.hypot(a.x - b.x, a.y - b.y);

          if (distance > 130) continue;

          context!.strokeStyle = `rgba(150, 200, 255, ${(1 - distance / 130) * 0.22})`;
          context!.lineWidth = 1;
          context!.beginPath();
          context!.moveTo(a.x, a.y);
          context!.lineTo(b.x, b.y);
          context!.stroke();
        }
      }

      context!.fillStyle = "rgba(200, 225, 255, 0.75)";
      for (const particle of particles) {
        context!.beginPath();
        context!.arc(particle.x, particle.y, 1.6, 0, Math.PI * 2);
        context!.fill();
      }
    }

    function paintPlasma(delta: number) {
      context!.fillStyle = DARK_BASE;
      context!.fillRect(0, 0, width, height);

      const step = 14;

      for (const curve of curves) {
        curve.phase += delta * curve.speed;

        const gradient = context!.createLinearGradient(0, 0, width, 0);
        gradient.addColorStop(0, `hsla(${curve.hue}, 85%, 62%, 0.05)`);
        gradient.addColorStop(0.5, `hsla(${curve.hue}, 85%, 66%, 0.55)`);
        gradient.addColorStop(1, `hsla(${curve.hue}, 85%, 62%, 0.05)`);

        context!.strokeStyle = gradient;
        context!.lineWidth = 1.6;
        context!.beginPath();

        for (let x = 0; x <= width; x += step) {
          const y =
            curve.offset +
            Math.sin(x * 0.0042 + curve.phase) * curve.amplitude +
            Math.sin(x * 0.011 - curve.phase * 0.7) * curve.amplitude * 0.35;

          if (x === 0) context!.moveTo(x, y);
          else context!.lineTo(x, y);
        }

        context!.stroke();
      }
    }

    function paintAurora(delta: number) {
      context!.fillStyle = DARK_BASE;
      context!.fillRect(0, 0, width, height);

      elapsed += delta;

      const blobs = Math.max(3, Math.round(4 * intensity));

      for (let index = 0; index < blobs; index += 1) {
        const t = elapsed * 0.12 + index * 1.7;
        const x = width * (0.5 + Math.sin(t * 0.31 + index) * 0.42);
        const y = height * (0.45 + Math.cos(t * 0.23 + index * 1.3) * 0.38);
        const radius = Math.max(width, height) * (0.28 + (index % 3) * 0.06);
        const hue = 200 + index * 42;

        const gradient = context!.createRadialGradient(x, y, 0, x, y, radius);
        gradient.addColorStop(0, `hsla(${hue}, 80%, 58%, 0.3)`);
        gradient.addColorStop(1, `hsla(${hue}, 80%, 58%, 0)`);

        context!.fillStyle = gradient;
        context!.fillRect(0, 0, width, height);
      }
    }

    function paint(delta: number) {
      if (effect === "particles") paintParticles();
      else if (effect === "plasma") paintPlasma(delta);
      else paintAurora(delta);
    }

    function loop(timestamp: number) {
      // Clamped so a backgrounded tab that resumes after seconds does not jump
      // every curve forward in one frame.
      const delta = last === 0 ? 0 : Math.min(0.05, (timestamp - last) / 1000);
      last = timestamp;

      paint(delta);
      frame = window.requestAnimationFrame(loop);
    }

    function start() {
      if (frame !== 0) return;
      last = 0;
      frame = window.requestAnimationFrame(loop);
    }

    function stop() {
      if (frame === 0) return;
      window.cancelAnimationFrame(frame);
      frame = 0;
    }

    function applyMotionPreference() {
      if (motionQuery.matches) {
        stop();
        // One still frame: the composition stays, the movement does not.
        paint(0);
      } else {
        start();
      }
    }

    function onVisibilityChange() {
      if (document.hidden) stop();
      else applyMotionPreference();
    }

    resize();

    /*
      尺寸变了要重画一次。

      `resize()` 里给 `canvas.width` 赋值会清空位图，而「减少动态效果」档位无循环去补画：
      启动时只 `paint(0)` 一次，若该次落在布局完成之前（尺寸为零），此后 observer 只
      重新播种、不重画，画面便一直是一块空白 —— 注释里承诺的「一帧静止构图」并不存在。
      此处补上重画；有循环的档位不受影响，下一帧本来就会画。
    */
    const observer = new ResizeObserver(() => {
      resize();
      if (motionQuery.matches) paint(0);
    });
    observer.observe(canvas);

    motionQuery.addEventListener("change", applyMotionPreference);
    document.addEventListener("visibilitychange", onVisibilityChange);

    applyMotionPreference();

    return () => {
      stop();
      observer.disconnect();
      motionQuery.removeEventListener("change", applyMotionPreference);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [effect, intensity]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden
      // `h-full w-full` rather than `inset-0`: a canvas needs a laid-out box to
      // report clientWidth/clientHeight, and an absolutely positioned one with
      // no size reports zero until the first paint.
      className="absolute inset-0 size-full"
    />
  );
}
