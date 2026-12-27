import type { Metadata } from "next";
import { Suspense } from "react";

import OverviewClassic from "@/components/dashboard/overview-classic";
import OverviewV2, {
  OverviewV2Skeleton,
} from "@/components/dashboard/overview-v2";
import { redirectToLogin, requireEditor } from "@/lib/auth/guard";
import { getSettingValue } from "@/lib/services/settings";

export const metadata: Metadata = { title: "概览" };

/**
 * 后台概览的路由层。
 *
 * 只做两件事：读「仪表盘版本」与「是否显示天气」两项设置，然后二选一渲染。
 * 两套版面各自独立成组件（`overview-classic.tsx` / `overview-v2.tsx`），旧版面
 * 原样保留，切回经典版不会经过任何重写。
 *
 * 新版整页放进 `Suspense`：统计与图表要并发查几次库，加载期间给同形状的骨架，
 * 内容到位时不至于大幅跳动。天气在新版内部另有一层 `Suspense`。
 */

const DASHBOARD_VERSION_KEY = "admin.dashboard.version";
const DASHBOARD_WEATHER_KEY = "admin.dashboard.weather";

type DashboardVersion = "classic" | "v2";

/** 库里的值可能来自旧版本或被手工改过，认不出时回退默认值。 */
function parseVersion(value: unknown): DashboardVersion | undefined {
  if (value === "classic") return "classic";
  if (value === "v2") return "v2";
  return undefined;
}

export default async function DashboardPage() {
  const auth = await requireEditor();
  if (!auth.ok) redirectToLogin();

  const [version, weatherEnabled] = await Promise.all([
    getSettingValue<DashboardVersion>(
      DASHBOARD_VERSION_KEY,
      "v2",
      parseVersion,
    ),
    getSettingValue<boolean>(DASHBOARD_WEATHER_KEY, false),
  ]);

  const displayName = auth.data.nickname.trim() || auth.data.username.trim() || "站长";

  if (version === "v2") {
    return (
      <Suspense fallback={<OverviewV2Skeleton />}>
        <OverviewV2 weatherEnabled={weatherEnabled} displayName={displayName} />
      </Suspense>
    );
  }

  return <OverviewClassic />;
}
