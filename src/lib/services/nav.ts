import "server-only";

import { NAV, type NavLink, type NavNode } from "@/lib/nav";
import {
  conditionHolds,
  type Json,
  type VisibleCondition,
} from "@/lib/settings/registry";
import { getSettingValue } from "@/lib/services/settings";
import { resolveAppOrigin } from "@/lib/apps/origin";
import { dashboardEntrySchema } from "@/lib/apps/runtime-contract";
import { activeRuntimeApps, configuredSiteUrl, runtimeAppProblem } from "@/lib/apps/runtime-store";


/**
 * 后台侧边栏用的导航树：把声明了条件的条目按当前设置过滤一遍。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么过滤在服务端，而不是在侧边栏组件里
 * ══════════════════════════════════════════════════════════════════════════
 * 侧边栏是客户端组件，读不了库；而把设置值整包递给它是另一个方向的问题 ——
 * 那会让「哪些值能到浏览器」这件事取决于谁恰好需要它们。过滤留在这里，客户端拿到的
 * 就是一串已经定下来的地址：它不需要知道有「条件」这回事，更不需要知道依赖的是哪个键。
 *
 * 📌 读的是**工作副本**（`getSettingValue`，不是 `getCommittedSettingValue`）：
 * 这是后台自己的导航，站主刚在设置里把某个功能打开、切回侧边栏就该看见它。
 * 开发模式下那两个值不同，前台看的是快照。
 */
export async function visibleNav(): Promise<readonly NavNode[]> {
  const conditions = collectConditions(NAV);

  const values: Record<string, Json | undefined> = {};

  for (const key of new Set(conditions.map((condition) => condition.key))) {
    values[key] = await getSettingValue<Json | undefined>(
      key,
      undefined,
      (value) => value as Json,
    );
  }

  const apps: NavLink[] = [
    { kind: "link", href: "/dashboard/apps", label: "第三方 App", icon: "boxes", match: "exact" },
    ...await runtimeAppNav(),
  ];
  const nodes = NAV.map((node) => node.kind === "group" && node.id === "apps"
    ? { ...node, children: [...node.children, ...apps] }
    : node);
  return filterNav(nodes, values);
}

async function runtimeAppNav(): Promise<NavLink[]> {
  try {
    const apps = await activeRuntimeApps();
    if (apps.length === 0) return [];
    const siteUrl = await configuredSiteUrl();

    return apps.flatMap((app): NavLink[] => {
      const entry = dashboardEntrySchema.safeParse(app.dashboardEntry);
      if (!entry.success || runtimeAppProblem(app, siteUrl) ||
          !resolveAppOrigin(app.appId, siteUrl, process.env.OMINI_APPS_DOMAIN)) return [];
      return [{
        kind: "link",
        match: "prefix",
        label: entry.data.label,
        href: `/dashboard/apps/${encodeURIComponent(app.appId)}`,
        icon: "boxes",
        fullDocument: true,
      }];
    });
  } catch {
    console.warn("无法读取第三方 App 导航。");
    return [];
  }
}

/**
 * 按一组设置值过滤导航树。**纯函数** —— 不读库、不看时间、没有副作用。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么它与 `visibleNav()` 分开
 * ══════════════════════════════════════════════════════════════════════════
 * 过滤的规则（哪一项留下、被滤空的分组怎么办）与「值从哪儿来」是两件事。分开之后，
 * 规则这一半可以直接喂进构造好的值来验证 —— 不必先往库里写一行、再指望某个键恰好
 * 是某个值。而这个仓库里「读得到值才测得出」的那类改动，恰恰是最容易漏测的。
 */
export function filterNav(
  nodes: readonly NavNode[],
  values: Readonly<Record<string, Json | undefined>>,
): readonly NavNode[] {
  /*
    返回值标注在这里是必须的：`flatMap` 会把「丢掉」写成的空数组也当成一种元素类型，
    于是上面那两处 `return []` 让推断在 `NavLink` 与 `NavGroup` 之间打架。
  */
  return nodes.flatMap((node): NavNode[] => {
    if (!keeps(node.visibleWhen, values)) return [];

    if (node.kind === "link") return [node];

    const children = node.children.filter((child) =>
      keeps(child.visibleWhen, values),
    );

    /*
      子项被条件滤空的分组**整个消失**，而不是渲染成一个点开什么都没有的壳。

      分组的标题链接的就是它的第一个子项（见 `NavGroupItem`）—— 没有子项时那个标题
      没有去处，展开之后也是一片空白。而「这一组现在没有可走的地方」与「这一组不在
      导航里」对读者是同一件事。
    */
    return children.length === 0 ? [] : [{ ...node, children }];
  });
}

/** 条件不成立就丢掉这一项；没有声明条件的一律留下。 */
function keeps(
  condition: VisibleCondition | undefined,
  values: Readonly<Record<string, Json | undefined>>,
): boolean {
  return !condition || conditionHolds(condition, values);
}

/** 树里所有声明过的条件，用来一次定出要读哪几个键。 */
function collectConditions(nodes: readonly NavNode[]): VisibleCondition[] {
  const found: VisibleCondition[] = [];

  for (const node of nodes) {
    if (node.visibleWhen) found.push(node.visibleWhen);

    if (node.kind === "group") {
      for (const child of node.children) {
        if (child.visibleWhen) found.push(child.visibleWhen);
      }
    }
  }

  return found;
}
