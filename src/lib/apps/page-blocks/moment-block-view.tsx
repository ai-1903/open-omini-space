import { MomentCard } from "@/components/site/moment-card";
import { getMomentForBlock } from "@/lib/services/page-aggregate";
import type { SiteMoment } from "@/lib/services/moments";
import type { SiteProfile } from "@/lib/settings/profile";
import { getProfile, getTimeContext } from "@/lib/site-settings";
import type { TimeContext } from "@/lib/time";

import type { PageMomentBlock } from "./contract";

/**
 * 瞬息卡片块的前台视图（服务端）。
 *
 * 空标识取最新一条，指定标识只认已发布的条目。卡片沿用时间流的瞬息样式，
 * 头像、名字与时间语义由 `moment-card.tsx` 统一提供。
 *
 * 查询失败或指定瞬息已不可用时隐藏该块并打一条可定位日志：公开页面不因为一次
 * 取数失败返回 500。空块由作者在编辑器里选择内容，此处不补默认内容。
 */
export async function MomentBlockView({
  block,
}: {
  block: PageMomentBlock;
}) {
  let data: {
    moment: SiteMoment | null;
    profile: SiteProfile;
    time: TimeContext;
  };

  try {
    const [moment, profile, time] = await Promise.all([
      getMomentForBlock(block.momentId),
      getProfile(),
      getTimeContext(),
    ]);

    data = { moment, profile, time };
  } catch (error) {
    console.error("[page-blocks] 瞬息卡片查询失败", {
      blockId: block.id,
      momentId: block.momentId,
      error,
    });

    return null;
  }

  if (data.moment === null) return null;

  return (
    <section aria-label="瞬息">
      <MomentCard
        moment={data.moment}
        profile={data.profile}
        time={data.time}
        now={new Date()}
      />
    </section>
  );
}
