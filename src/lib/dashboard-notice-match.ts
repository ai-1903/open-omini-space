/**
 * 后台提醒标记的形状与匹配规则。
 *
 * 与 `dashboard-notices.ts` 分开的原因只有一个：后者读写 site_settings，顶着
 * server-only；而后台侧边栏与设置侧边栏都是客户端组件，要按地址决定哪个条目画
 * 红点，因此无法加载该文件。形状与两个纯函数放在此处，服务端与浏览器都能加载。
 * 读写的一半在 `dashboard-notices.ts`，并从该处转出以下名字，于是服务端
 * 调用点仍然只认 `dashboard-notices`。
 */

export type DashboardNotice = {
  /** 显示的数字。 */
  count: number;
  /** 置上的时刻，ISO 字符串。 */
  since: string;
  /** 一句话，给提示与无障碍朗读用。 */
  summary: string;
  /** 命中的后台路径。 */
  targets: string[];
};

/** 参数地址是不是命中了某个根：等于该根，或者位于其下。 */
function within(pathname: string, root: string): boolean {
  return pathname === root || pathname.startsWith(`${root}/`);
}

/**
 * 当前所在的地址命中哪个标记。
 *
 * 前缀方向是「标记的 target 为路径的前缀」：标记只声明了
 * `/dashboard/settings` 时，访问其下任意一层都算命中。此函数给「按当前页面判断
 * 有无提醒」的场景用，与下面按条目地址判断的函数是两种用法。
 */
export function dashboardNoticeFor(
  notices: Readonly<Record<string, DashboardNotice>>,
  pathname: string,
): DashboardNotice | null {
  for (const notice of Object.values(notices)) {
    if (notice.targets.some((target) => within(pathname, target))) return notice;
  }

  return null;
}

/**
 * 某个导航项（按条目自身的地址）命中哪个标记。
 *
 * 判据是 target 与地址相等，不用前缀。前缀会把命中「通用」的标记同时落到「外观」
 * 等兄弟分组上，因为同层分组的地址同样以 `/dashboard/settings` 开头。标记的
 * targets 已经逐个列出了要提示的位置，所以此处按相等判定，避免误伤同层的邻居。
 */
export function dashboardNoticeForTarget(
  notices: Readonly<Record<string, DashboardNotice>>,
  href: string,
): DashboardNotice | null {
  for (const notice of Object.values(notices)) {
    if (notice.targets.includes(href)) return notice;
  }

  return null;
}
