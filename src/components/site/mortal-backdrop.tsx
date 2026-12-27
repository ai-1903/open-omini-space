import type { CSSProperties } from "react";

import type { BackdropSettings } from "@/lib/settings/backdrop";

/**
 * 尘世主题的全站背景与遮罩。
 *
 * 由前台外壳渲染（`components/site-shell.tsx`），只在选中尘世主题时出现。背景资源
 * 用 `<img>` / `<video>` 呈现，不走 CSS `background-image`：视频需要 `autoplay`、
 * `muted`、`loop` 与 `playsInline` 四个属性，加载失败也要能被浏览器按资源错误处理；
 * 背景地址由站主填写，可能是任意上传地址，交给元素更适合。
 *
 * 遮罩颜色与浓度经 `appearance.ts` 读取侧的校验，只会是 `#rrggbb` 与 0 至 100 的
 * 数；此处按数值拼 `color-mix()`，不接受未经校验的字符串。
 *
 * 层级：整块固定在视口上、`-z-10`，与既有 `SiteBackdrop` 采用同一档。正文所在的
 * 外壳未建立新的层叠上下文，所以内容自然压在背景层之上。
 */
export function MortalBackdrop({ backdrop }: { backdrop: BackdropSettings }) {
  if (backdrop.mode === "none") return null;

  const source =
    backdrop.mode === "image" ? backdrop.image : backdrop.video;

  // 模式已选中资源类型，但地址可能为空（站主尚未上传），此时不渲染空图层。
  if (source === "") return null;

  const mediaStyle: CSSProperties = {
    opacity: `${backdrop.opacity}%`,
    filter: `blur(${backdrop.blur}px) saturate(${backdrop.saturation}%)`,
  };

  const maskTint = `color-mix(in oklab, ${backdrop.maskColor} ${backdrop.maskOpacity}%, transparent)`;

  const maskStyle: CSSProperties =
    backdrop.maskStyle === "solid"
      ? { backgroundColor: maskTint }
      : backdrop.maskStyle === "gradient"
        ? {
            backgroundImage: `linear-gradient(${backdrop.maskAngle}deg, ${maskTint}, transparent)`,
          }
        : {};

  return (
    <div aria-hidden className="fixed inset-0 -z-10 overflow-hidden">
      <div className="absolute inset-0" style={mediaStyle}>
        {backdrop.mode === "image" ? (
          // eslint-disable-next-line @next/next/no-img-element -- 背景地址来自设置，可能是任意上传源；与 SiteBackdrop 同一处理。
          <img
            src={source}
            alt=""
            className="size-full object-cover"
            fetchPriority="low"
          />
        ) : (
          <video
            src={source}
            autoPlay
            muted
            loop
            playsInline
            aria-hidden
            className="size-full object-cover"
          />
        )}
      </div>

      {backdrop.maskStyle === "none" ? null : (
        <div className="absolute inset-0" style={maskStyle} />
      )}
    </div>
  );
}
