import "server-only";

import {
  IDENTITY_BETA_DEFAULT,
  IDENTITY_BETA_KEY,
} from "@/lib/settings/custom-keys";
import { getDomainSettingValue } from "@/lib/services/settings";

/**
 * 「统一身份中心还在测试阶段」这件事，此刻该不该在界面上说出来。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么是一个配置项，而不是一个写死的常量
 * ══════════════════════════════════════════════════════════════════════════
 * 站主 2026-09-13 定的：那条提示的开关要做成**开发者选项 → 自定义配置项**里的
 * 一个布尔值（`system.unifiedId.isBeta`）。两个理由：
 *
 *   · 它现在要显示，但**这个功能会稳定下来** —— 那一天来了，把这一项关掉即可，
 *     不必改代码、不必重新部署；
 *   · 关它的人正是站长自己，而自定义配置项那一页就是为「像 Chrome 的 Flag
 *     那样、手填一个约定好的键」而存在的（见 `lib/settings/custom-keys.ts` 头注释）。
 *
 * ⚠️ **缺省是「显示」。** 「没配」不等于「关掉」—— 缺省成隐藏的话，一个还没建过
 * 这一项的站点会把提示藏起来，而那恰恰是最需要它的时候。这一条写在
 * `IDENTITY_BETA_DEFAULT` 上。
 *
 * ── 读的是**已发布版本** ────────────────────────────────────────────────
 * `getDomainSettingValue` 内部走快照，与 `binding.ts` 的缓冲天数同一个做法：
 * 这是运行时判定，开发模式里还没「应用」的改动不该影响线上的访客。
 *
 * ── 它为什么不是一个组件
 * ────────────────────────────────────────────────────────────────────────
 * 两个地方要问同一个问题：后台那一整层（`dashboard/identity/layout.tsx`）与
 * OOBE 那一步（那边是客户端组件，值由服务端算好传下去）。判定只有一份，
 * 摆在这里，两边都来问。
 */
export async function isIdentityBetaBannerEnabled(): Promise<boolean> {
  const value = await getDomainSettingValue<boolean>(
    "system",
    IDENTITY_BETA_KEY,
    IDENTITY_BETA_DEFAULT,
  );

  /*
    ⚠️ 读回来再判一次类型，而不是直接 `return value`。

    与 `binding.ts` 的 `resolveGraceDays()` 同一条理由：`custom-keys.ts` 那张表
    管得住**从那一页存进来的**，管不住手工改库、更早的历史数据、以及暴露域被填错时
    `getDomainSettingValue` 交回来的兜底值。一道防止写错，一道防止读到错的。

    症状上这一条尤其要紧：一个非布尔的真值（比如字符串 `"false"`）在 `if` 里
    是**真**的，于是站长明明把它关了，提示条还在。
  */
  return typeof value === "boolean" ? value : IDENTITY_BETA_DEFAULT;
}
