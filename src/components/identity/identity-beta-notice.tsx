import { AlertTriangleIcon } from "lucide-react";

import { IDENTITY_NAME } from "@/lib/brand";

/**
 * 「统一身份中心为测试功能，请谨慎开启。」—— **只有呈现，没有判定**。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么要把这块单独拆出来
 * ══════════════════════════════════════════════════════════════════════════
 * 两个地方要显示同一句话，而它们的**数据来源完全不同**：
 *
 *   · 后台那一整层（`dashboard/identity/layout.tsx`）—— 服务端组件，
 *     由 `IdentityBetaBanner` 自己读设置；
 *   · OOBE 第 9 步 —— **客户端组件**，值必须由服务端算好传下来。
 *
 * 所以「长什么样」收在这里，「该不该显示」留在各自的调用点。这样两处的视觉
 * 不会各演化一份 —— 而那种漂移要等到有人截图对比才会被发现。
 *
 * ⚠️ 这个文件**不能** import `lib/identity/beta.ts`（那里面有 `server-only`）。
 * 一 import，OOBE 那条客户端路径就会把服务端模块拖进浏览器包，构建直接失败。
 * 这正是「取数与呈现分开」在这里不是洁癖、而是硬约束的原因。
 *
 * ── 那一句是逐字给定的 ──────────────────────────────────────────────────
 * 站主 2026-09-13：「……添加一个页内的 Banner：『统一身份中心为测试功能，
 * 请谨慎开启。』」所以这一句照抄 —— 不加解释、不加第二段、不改语气。
 * 其中「统一身份中心」取 `IDENTITY_NAME`，改名时这里跟着走。
 *
 * ── 配色 ────────────────────────────────────────────────────────────────
 * 走语义变量（`--warning`），站长在「外观 → 色彩」里改了「警告」那一档，
 * 这条跟着变。⚠️ 文字用 `text-foreground` 而不是 `text-warning`：黄底黄字在
 * 浅色主题下对比度不够，而这一条是要**被读到**的。
 */
export function IdentityBetaNotice() {
  return (
    <div className="flex items-start gap-2.5 rounded-xl border border-warning/30 bg-warning/10 p-4 text-sm">
      <AlertTriangleIcon
        className="mt-0.5 size-4 shrink-0 text-warning"
        aria-hidden
      />
      <p className="min-w-0 leading-relaxed">
        {IDENTITY_NAME}为测试功能，请谨慎开启。
      </p>
    </div>
  );
}
