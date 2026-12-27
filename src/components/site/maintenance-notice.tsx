import { CalendarClockIcon } from "lucide-react";

import type { UpcomingMaintenance } from "@/lib/maintenance";
import { getTimeContext } from "@/lib/site-settings";
import { formatDateTime, formatDurationHours } from "@/lib/time";

/**
 * 「本站即将维护」的横条。
 *
 * ── 位置 ────────────────────────────────────────────────────────────────
 * 压在导航栏**上面**，而不是正文里。导航栏是全站唯一一个每页都在、且访客一定会看到
 * 的位置；放进正文意味着文章页、列表页、首页各自要记得渲染它一次，而漏掉哪一页的
 * 表现是「有些页面提前告知了、有些没有」—— 那种不一致比不提示更糟。
 *
 * ── 文案 ────────────────────────────────────────────────────────────────
 * 一段话说完三件事：什么时候开始、要多久、会发生什么。不做倒计时、不放关闭按钮 ——
 * 这是一条通知，不是一个可以略过的弹窗。
 *
 * 时间在服务端按**站点时区**格式化（`formatDateTime`），所以这里拿到的是字符串。
 * 水合时不会跳时区。
 */
export async function MaintenanceNotice({
  upcoming,
}: {
  upcoming: UpcomingMaintenance;
}) {
  const time = await getTimeContext();
  return (
    <div
      role="status"
      className="flex items-center justify-center gap-2 border-b border-[#9e6a03]/30 bg-[#9e6a03]/10 px-4 py-2 text-center text-xs leading-relaxed text-[#9e6a03] dark:border-[#d29922]/30 dark:bg-[#d29922]/10 dark:text-[#d29922]"
    >
      <CalendarClockIcon className="size-3.5 shrink-0" aria-hidden />

      <span>
        本站将于 {formatDateTime(upcoming.start, time, { seconds: true })} 起开始维护，维护时间预计{" "}
        {formatDurationHours(upcoming.durationMs)} 小时，届时对本站的访问可能被拒绝。
      </span>
    </div>
  );
}
