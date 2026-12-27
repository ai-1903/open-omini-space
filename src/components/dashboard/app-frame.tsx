import { AppNav } from "@/components/dashboard/app-nav";
import type { AppShell } from "@/lib/app-shell";

/**
 * 一个 App 在自己区域里的外框 —— **左边是它自己的导航，右边是它的页面**。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 为什么 App 的导航长在这里，而不是后台的主侧边栏上
 * ══════════════════════════════════════════════════════════════════════════
 * App 是**扩展**，不是基础功能。设置系统与身份中心各自是一片独立的去处，进去换一整套
 * 导航是对的；而 App 不该那样 —— 把它的导航挂在公共侧边栏上，每加一个 App 就往公共
 * 空间里再塞一整列，而站主从 Linker 跳到文章列表还要先「返回」。
 *
 * 判据是**这块界面属于谁**：App 的工具栏属于 App，就该长在 App 里面。所以主侧边栏
 * 永远是那棵树，App 的这一份作为主空间里的一列出现。
 *
 * 📌 **它由地址派生，App 不需要各自写一个 layout。** 外壳用 `appForPathname()`
 * 判断当前在哪一片地址空间里，是就套上这一层 —— 加一个 App 仍然只改
 * `lib/app-shell.ts` 一处。
 *
 * ── 窄屏 ────────────────────────────────────────────────────────────────
 * 放不下第二列时收成一条可横向滚动的条，位置与主侧边栏的窄屏形态一致（都在内容
 * 上方）。两处用的是同一份声明，所以不会出现「某一屏少了一条」。
 */
export function AppFrame({
  app,
  children,
}: {
  app: AppShell;
  children: React.ReactNode;
}) {
  return (
    <div className="flex w-full flex-col gap-6 lg:flex-row lg:gap-8">
      {/* 窄屏：一条横条 */}
      <div className="lg:hidden">
        <AppNav app={app} variant="bar" />
      </div>

      {/* 宽屏：主空间里的一列 */}
      <aside className="hidden lg:block lg:w-44 lg:shrink-0">
        <div className="sticky top-[calc(var(--dashboard-header-h)+2rem)]">
          <p className="px-3 pb-1.5 text-xs font-medium tracking-tight text-muted-foreground">
            {app.name}
          </p>
          <AppNav app={app} variant="nested" />
        </div>
      </aside>

      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}
