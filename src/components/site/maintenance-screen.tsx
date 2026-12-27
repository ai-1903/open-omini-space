import {
  ClockIcon,
  ConstructionIcon,
  HammerIcon,
  ServerOffIcon,
  SettingsIcon,
  WrenchIcon,
} from "lucide-react";

import type { MaintenanceState } from "@/lib/maintenance";
import { getTimeContext } from "@/lib/site-settings";
import { formatDateTime } from "@/lib/time";
import type { MaintenanceIcon } from "@/lib/settings/content";

/**
 * 维护期间访客看到的整屏内容。
 *
 * ── 为什么是整屏，而不是盖在页面上的遮罩 ────────────────────────────────
 * 「遮罩」会留下页头、页脚和一个空掉的正文区 —— 那看起来像页面加载失败，而不像
 * 「这里正在维护」。整屏换掉之后，访客看到的是一句完整的话，而不是一个坏掉的站点。
 *
 * ── 为什么不用 `position: fixed` 盖住 ───────────────────────────────────
 * 那需要访客先加载完整个页面（包括它的所有资源）才看到这层东西，而维护期间那些资源
 * 很可能正是站主在改的。整屏替换之后，这个页面只有它自己的几个元素。
 *
 * ── 这个组件是服务端渲染的 ──────────────────────────────────────────────
 * 所以没有任何交互、没有客户端状态，也不需要请求里带用户信息。图标按名字从一张固定
 * 的表里取 —— 名字来自设置，组件从表里挑，设置里塞不进一个组件。
 */

const ICONS: Record<MaintenanceIcon, typeof WrenchIcon> = {
  wrench: WrenchIcon,
  hammer: HammerIcon,
  construction: ConstructionIcon,
  settings: SettingsIcon,
  clock: ClockIcon,
  "server-off": ServerOffIcon,
};

export async function MaintenanceScreen({ state }: { state: MaintenanceState }) {
  const [time, Icon] = [await getTimeContext(), ICONS[state.icon]];

  return (
    <main className="flex min-h-dvh flex-col items-center justify-center px-6 py-16 text-center">
      <Icon className="size-12 text-muted-foreground" aria-hidden />

      <h1 className="mt-6 text-2xl font-semibold tracking-tight">
        {state.title}
      </h1>

      {state.message ? (
        <p className="mt-3 max-w-md text-sm leading-relaxed text-muted-foreground">
          {state.message}
        </p>
      ) : null}

      {/*
        「维护间提示」。只有排期维护才有这一刻 —— 手动开的维护没有结束时间可言，
        写上一个是凭空许诺。

        在服务端按**站点时区**格式化（`formatDateTime`）。交给浏览器再去格式化一次
        的话，水合之后它会跳成访客的时区 —— 维护时间是个约定，不是「你那边几点」。
      */}
      {state.endsAt ? (
        <p className="mt-6 text-xs text-muted-foreground">
          维护预计于 {formatDateTime(state.endsAt, time, { seconds: true })} 结束
        </p>
      ) : null}
    </main>
  );
}

