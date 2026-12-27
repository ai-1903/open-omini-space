import type { PageUpdateFrequencyStyle } from "@/lib/apps/page-blocks/contract";
import { getHomeWritingActivity } from "@/lib/services/home-activity";

import { UpdateFrequencyClient } from "./update-frequency-client";

/**
 * 首页与块页面的「更新频率」模块。
 *
 * 数据在服务端聚合后传入客户端交互组件，支持月度柱状图悬停气泡与 GitHub 风格按天热力图。
 */
export async function UpdateFrequencyModule({
  title,
  style = "bars",
  className,
}: {
  title?: string;
  style?: PageUpdateFrequencyStyle;
  className?: string;
}) {
  const activity = await getHomeWritingActivity();

  return (
    <UpdateFrequencyClient
      title={title}
      style={style}
      total={activity.total}
      split={activity.split}
      months={activity.months}
      days={activity.days}
      latest={activity.latest}
      className={className}
    />
  );
}
