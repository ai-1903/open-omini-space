import type { Metadata } from "next";

import { LiveTextSettingsPanel } from "@/components/dashboard/live-text-settings-panel";
import { listSlotPaths } from "@/lib/services/site-paths";

export const metadata: Metadata = { title: "设置 · Live Text" };

/**
 * Live Text 的「设置」。
 *
 * ⚠️ **它住在这里，不住在全局的「设置」里。** 这一片的配置只有这一片关心，而站主
 * 是在看这一片的时候想起「那个要改」的 —— 见 `lib/app-shell.ts` 里 Live Text 那段。
 *
 * ── 这一页只放这个 App 自己的两样 ─────────────────────────────────────────
 * 前台地址，以及 `apps.liveText.*` 那几项（总开关、首页挂件、详情、搜索）。
 * 后者那组的**控件**由设置系统统一渲染，这里只给一个入口，不另抄一套编辑器。
 */
export default async function LiveTextSettingsPage() {
  // 只取属于这一片的那些槽位 —— 归属由取数那一层保证，这里不必再自己过滤一遍。
  const ownSlots = await listSlotPaths("liveText");

  return (
    <div className="mx-auto w-full max-w-3xl space-y-6">
      <div>
        <h1 className="text-xl font-medium">设置</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Live Text 自身的地址。总开关、首页挂件与搜索项在「设置 → App → Live
          Text」中配置。
        </p>
      </div>

      <LiveTextSettingsPanel slots={ownSlots} />
    </div>
  );
}
