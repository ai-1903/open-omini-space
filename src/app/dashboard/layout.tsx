import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { connection } from "next/server";

import { DashboardSessionMonitor } from "@/components/auth/dashboard-session-monitor";
import { DashboardShell } from "@/components/dashboard/dashboard-shell";
import { BindingGate } from "@/components/identity/binding-gate";
import { LocationGatewayProvider } from "@/components/location/location-gateway-provider";
import { getAppearance, getDashboardFont } from "@/lib/appearance";
import { dashboardLoginHref } from "@/lib/auth/dashboard-routes";
import {
  DASHBOARD_UNLOCK_PREFIX,
  MIGRATION_PATH,
  requireDashboardEntry,
} from "@/lib/auth/dashboard-entry";
import { requireEditor } from "@/lib/auth/guard";
import { requireInitialized } from "@/lib/auth/require-setup";
import { readDashboardNotices } from "@/lib/dashboard-notices";
import { getDevModeInfo } from "@/lib/services/dev-mode";
import { visibleNav } from "@/lib/services/nav";
import { ensureUnlockPath } from "@/lib/services/settings-encryption";
import { listLocationGrants } from "@/lib/services/location";
import { getSiteConfig } from "@/lib/site-settings";
import { themeAppliesTo } from "@/lib/theme/presets";
import { PATHNAME_HEADER } from "@/proxy";
import { noindexRobots } from "@/lib/seo/indexable";

export const metadata: Metadata = {
  robots: noindexRobots(),
};

export default async function DashboardLayout({
  children,
}: LayoutProps<"/dashboard">) {
  // 让整个后台退出静态生成。否则 `next build` 会在构建期求值一次鉴权
  //（构建环境没有会话，必然拒绝），把页面固化成"未登录"的快照。
  await connection();

  // 1. 未初始化：先去完成首次运行向导。
  await requireInitialized();

  /*
    ⚠️ `x-pathname` 是 `proxy.ts` 注入的（Next 的服务端组件拿不到当前路径）。
    去掉尾斜杠再比 —— `/x/` 与 `/x` 是同一个地址，而字符串不等会让下面那些
    判断全部判不中（解锁页会把自己重定向走，转成一个死循环）。
  */
  const pathname = ((await headers()).get(PATHNAME_HEADER) ?? "").replace(
    /\/+$/,
    "",
  );

  const renderWithoutShell = async () => {
    const { dashboardFont } = await getAppearance();
    return <div data-dashboard-font={dashboardFont}>{children}</div>;
  };

  /*
    ══════════════════════════════════════════════════════════════════════════
      解锁那一段路径 —— **先判它，再判锁不锁**
    ══════════════════════════════════════════════════════════════════════════

    这一段路径下只有**一个**合法地址：当前那一串。别的都当作不存在（404）。

    ⚠️ **必须在渲染外壳之前判，而且必须在 `isLocked()` 之前判。**
    两个理由，第二个是 2026-09-12 实测踩出来的：

      1. 解锁页**不套外壳**（`DashboardShell` 要读站点设置，锁定时读不出来）；
      2. 把它挪到下面去、交给那一页自己 `notFound()` 是不行的 ——
         站点**没锁**的时候，布局会先把外壳渲染出去、响应头跟着发出去，
         那一页再抛 `notFound()` 就**改不了状态码**了：实测得到的是一个
         **200 的空壳**（内容确实是「找不到」，状态却是 200）。
         判在这一层，它在任何东西被写出去之前就抛，404 才是真 404。

    ⚠️ 顺带说明它为什么**不重定向**：重定向等于「你把正确的串告诉我了」——
    任何知道这个前缀的人随便填一段就会被领到真的那一页上。
    404 让对方只知道「我猜错了」。
  */
  if (pathname.startsWith(DASHBOARD_UNLOCK_PREFIX)) {
    if (pathname !== `${DASHBOARD_UNLOCK_PREFIX}${await ensureUnlockPath()}`) notFound();

    // 是解锁页本身 —— 照常渲染，但不套外壳。
    // ⚠️ **不要求登录**（站主 2026-09-12 定）：它更像 macOS 的「文件保险箱」，
    // 开机时验一次，而那一次不需要你先能登进系统。那串密钥自己就是凭据。
    return renderWithoutShell();
  }

  const { pendingMigration } = await requireDashboardEntry(pathname);
  const auth = await requireEditor("admin");
  if (!auth.ok) redirect(dashboardLoginHref(pathname));

  /*
    标准保护下的更新门 —— 与高级保护分支为同一道门，仅授权不同。

    放在登录之后、外壳之前：标准保护下更新页的授权是管理员会话（见该页守卫），
    放在登录之前会与登录页来回打转（门送去更新页、更新页送回登录）。

  */
  if (pendingMigration) {
    redirect(MIGRATION_PATH);
  }

  /*
    主题在控制台是否生效（0.40：晨昏在后台不生效）。

    该结论属行为数据，判据集中在 `themeAppliesTo`；外壳只负责写
    `data-console-tint`，由 `globals.css` 撤除页面色相与卡片散射。
  */
  const [appearance, dashboardFont] = await Promise.all([getAppearance(), getDashboardFont()]);
  const tintApplies = themeAppliesTo(appearance.tint.presetId, "dashboard");

  const [config, devMode, nav, notices, locationGrants] = await Promise.all([
    getSiteConfig(),
    getDevModeInfo(),
    /*
      侧边栏要用的导航树。过滤在服务端做，因为「哪个可选功能启用了」要读库 ——
      见 `services/nav.ts`。没有条目声明条件时它原样返回 `NAV`，一次库都不查。
    */
    visibleNav(),
    /*
      侧边栏上的待办提醒标记。红点与数字来自库里的状态，客户端读不到，所以在此处
      读好递给外壳。见 `lib/dashboard-notices.ts`。
    */
    readDashboardNotices(),
    /*
      位置授权记录。仪表盘天气会在挂载后申请浏览器定位，因此后台各页都要有位置网关
      的弹窗与持久化通道；授权记录由服务端读好，客户端不直接碰设置表。
    */
    listLocationGrants(),
  ]);

  return (
    <div data-dashboard-font={dashboardFont}>
      <DashboardShell
        siteTitle={config.title}
        devMode={devMode}
        nav={nav}
        notices={notices}
        tintApplies={tintApplies}
        activationBanner={null}
      >

        {/*
          绑定缓冲期的弹窗。**后台这一处不能省** —— 绑定要求覆盖整个站，
          只挂前台的话，一个到期未绑定的用户从后台正常进出而前台拦着，
          比完全不拦更让人费解（`spec.md`「四」专门提醒过这个范围差别）。
        */}
        <DashboardSessionMonitor />
        <BindingGate />

        <LocationGatewayProvider grants={locationGrants}>
          {children}
        </LocationGatewayProvider>
      </DashboardShell>
    </div>
  );
}
