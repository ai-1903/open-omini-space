import "server-only";

import { cache } from "react";

import { getCommittedSettingValue } from "@/lib/services/settings";

/**
 * 二级导航栏的总闸。
 *
 * 管理员 2026-09-19 定的形状：一个总闸，将来再加各处各级的小开关 —— 电闸与开关的
 * 关系。总闸关着时，无论下级小开关怎么写，二级导航栏都不出现。
 *
 * 今天只有总闸。分级的位置留在 `subNavEnabled()` 一处：加的时候在函数体里与总闸相与
 * 即可，调用方读的都是同一个函数，届时一行都不用改。
 *
 * 本模块只放需要读库的一半。判断当前路径属于哪一类页面的纯函数在 `nav-layout.ts`：
 * 客户端组件也要用该函数，而本模块带 `server-only`。
 */

/** 总闸的设置键。 */
export const SUB_NAV_KEY = "appearance.subNav";

/**
 * 二级导航栏现在开不开。
 *
 * 读已发布的一份（`getCommittedSettingValue`）—— 与页头的读法一致：前台看到的东西
 * 不该被后台一份还没「应用」的草稿改掉。
 *
 * `cache()` 包一层：同一请求里外壳与页面各问一次，不该查两次库。
 *
 * 结果是个全局开关，不随路径变化，所以调用本函数的服务端组件即使被 Next 复用了
 * 上一次的渲染结果也不会答错。带路径的一半判断不在此处，理由见文件头。
 */
export const subNavEnabled = cache(
  async (): Promise<boolean> =>
    getCommittedSettingValue<boolean>(SUB_NAV_KEY, true),
);
