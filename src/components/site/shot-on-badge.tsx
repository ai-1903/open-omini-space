"use client";

import { AppleIcon } from "@/components/icons";
import { appleDeviceOf } from "@/lib/photo-format";

/**
 * 「Shot on iPhone / iPad」。
 *
 * ⚠️ 两个地方都用它（瀑布流的悬停遮罩、详情的参数面板），所以是一个组件而不是
 * 两段各写一遍的 JSX —— 两处的字号与透明度本来就该一致，而抄一份的结局是它们
 * 慢慢长成两个样子。
 *
 * ── 图标从哪来 ──────────────────────────────────────────────────────────
 * 从 `@/components/icons` 取 `AppleIcon` —— 与社交链接那些品牌图形（GitHub、X、
 * 哔哩哔哩……）**同一个文件、同一套约定**（站主 2026-09-13 定的）。
 *
 * 那个文件里的路径逐字来自 Simple Icons（CC0），文件头写着「不要手工改写」：
 * 品牌图形的曲线靠肉眼对着改只会改坏。要换成别处取的图形，走那条规矩。
 *
 * ⚠️ 它是 Apple 的**商标图形**，这里是指明性使用 —— 说明「这张照片是 Apple 的
 * 设备拍的」这个事实，不暗示与 Apple 有关联或授权。社交链接那边画着 GitHub 与
 * Discord 的标志，是同一件事。
 *
 * ── 认不出来就什么都不渲染 ──────────────────────────────────────────────
 * 判据在 `appleDeviceOf()`，它认不出时返回 `null`。这里跟着返回 `null` ——
 * 让调用方不必再写一次条件判断，也就不会出现「一个组件在两种情况下都要记得判」
 * 这种缝。
 *
 * ⚠️ 那句标语**保持英文**。它不是界面文案，是 Apple 的固定说法；译成中文既不成立，
 * 也不再是那句话了。
 *
 * ── 开关 ────────────────────────────────────────────────────────────────
 * 显示与否由站主在「设置 → 外观 → 相册」里定（`appearance.showShotOn`），
 * 由调用方读出来传进来 —— 这个组件不认识设置系统，它只认识「显示 / 不显示」。
 */
export function ShotOnBadge({
  device,
  className = "",
}: {
  /** 已经判好的设备名。**传 `null` 就什么都不渲染。** */
  device: "iPhone" | "iPad" | null;
  className?: string;
}) {
  if (device === null) return null;

  return (
    <span
      className={`inline-flex items-center gap-1 text-[11px] text-white/70 ${className}`}
    >
      {/* `aria-hidden` 在图标组件自己身上（`icons.tsx` 的约定）—— 命名由这句
          可见文字负责，图标再说一遍「Apple」是多余的。 */}
      <AppleIcon className="size-3.5 shrink-0" />
      Shot on {device}
    </span>
  );
}

/**
 * 从机型直接出徽章的那一刻。
 *
 * ⚠️ 分两个组件是为了让调用方**一次判完**：`appleDeviceOf()` 是纯函数，在渲染路径上
 * 调用它没有问题，但两个调用点各写一次 `x ? <ShotOnBadge device={x}/> : null`
 * 就是两份需要同步的判断。这里把它收成一句。
 */
export function ShotOnBadgeFor({
  cameraModel,
  enabled,
  className = "",
}: {
  cameraModel: string | null;
  /** 站主那个开关。关着时直接不渲染。 */
  enabled: boolean;
  className?: string;
}) {
  if (!enabled) return null;

  return (
    <ShotOnBadge device={appleDeviceOf(cameraModel)} className={className} />
  );
}
