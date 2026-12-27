/*
  探针直接写库之后要调一次的东西。

  需要的原因：配置读取在 lib/cache/store.ts 里有一层进程内缓存，一致性靠写路径失效
  —— 服务层每一处写入结束之后都调 invalidateTag(SETTINGS_TAG)。

  探针不走服务层，而是用 Drizzle 直接改 site_settings，此举是刻意的（要造出前台看不见
  的状态、要绕过校验、要在断言之间摆布数据）。绕过写路径也就绕过了失效钩子，于是本进程
  的缓存把改之前的值原样喂回来，症状是「改完紧接着读，读到旧值」。

  2026-09-22 实测：带缓存时 probe-comments.ts 81 通过 6 失败，摘掉缓存 87 通过 0 失败；
  六条红的都属于「改完设置紧接着读回来」。

  用法：在每一处直接写 site_settings 的地方之后调一次。

      await db.update(siteSettings).set({ value }).where(...);
      forgetSettings();

  宁可多调，不可少调。多调一次只是白清一遍，代价可忽略；少调一处就是一次假失败，而假
  失败最坏的地方在于看起来像产品坏了，排查方向会被带偏。

  新写探针时别忘：判据是 grep -l "siteSettings" scripts/probe-*.ts，其中凡有
  insert/update/delete 的都需要调一次。
*/

import { invalidateTag } from "@/lib/cache/store";
import { SETTINGS_TAG } from "@/lib/cache/tags";

/** 让本进程的配置缓存忘掉已读到的一切。 */
export function forgetSettings(): void {
  invalidateTag(SETTINGS_TAG);
}
