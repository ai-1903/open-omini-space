/*
  控制台各页在等待服务端渲染时的占位形状。

  存在的理由：此前一份 loading.tsx 也缺，客户端导航必须等服务端响应回来才会产生任何
  变化，跨洋链路上表现为点完侧边栏之后界面僵住若干秒。

  形状与降级都交给 `@/components/perf/skeleton`，本文件只描述控制台长什么样：
  页头、一排统计格、一块主面板。骨架屏开关由 `<html data-skeleton>` 加 globals.css
  接管，本文件无须为其做适配 —— 开关处于关闭状态时，此处显示全站统一的加载动画。

  覆盖范围只有内容区：dashboard/layout.tsx 已经把外壳渲染好了，骨架位于 main 之内，
  因此不要重复画侧边栏与顶栏。

  已知局限：骨架只覆盖页面，布局不受影响。layout 自身若很慢（要判锁、取会话、取站点
  配置），外壳仍须等其完成才出现。
*/

import { Loading, Skeleton } from "@/components/perf/skeleton";

export default function DashboardLoading() {
  return (
    <Loading>
      <div className="space-y-6">
        <div className="space-y-2">
          <Skeleton className="h-7 w-40" />
          <Skeleton className="h-4 w-64" />
        </div>

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {[0, 1, 2, 3].map((slot) => (
            <div key={slot} className="bg-card rounded-lg border border-border/60 p-4">
              <Skeleton className="h-4 w-24" />
              <Skeleton className="mt-3 h-8 w-16" />
            </div>
          ))}
        </div>

        <div className="bg-card rounded-lg border border-border/60 p-6">
          <Skeleton className="h-5 w-32" />
          <div className="mt-4 space-y-3">
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-4 w-10/12" />
            <Skeleton className="h-4 w-8/12" />
          </div>
        </div>
      </div>
    </Loading>
  );
}
