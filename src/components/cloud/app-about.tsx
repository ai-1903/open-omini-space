import type { ReactNode } from "react";

import { Card, CardContent } from "@/components/ui/card";
import { cn } from "@/lib/utils";

/**
 * 通用「关于」页。
 *
 * 只呈现应用图标、应用名、版本号与版权信息，布局参照桌面系统的应用关于窗口：
 * 内容居中、信息少而稳定。调用方传入什么就显示什么，组件不读注册表、不读设置，
 * 因此同一个组件可服务任意 App 的关于页。
 *
 * `icon` 接收已经渲染好的图标节点。图标来源由调用方决定：云集成使用 Lucide 的云形
 * 图标，将来其它 App 可传入自身的品牌图标。
 */
export function AppAbout({
  icon,
  name,
  version,
  copyright,
  className,
}: {
  icon: ReactNode;
  /** 应用名，显示在图标下方。 */
  name: string;
  /** 版本号，原样显示，不加前缀。 */
  version: string;
  /** 版权信息，显示在版本号下方。 */
  copyright: string;
  className?: string;
}) {
  return (
    <Card className={cn("mx-auto w-full max-w-sm", className)}>
      <CardContent className="flex flex-col items-center gap-4 px-6 py-10 text-center">
        <div
          aria-hidden
          className="flex size-16 items-center justify-center rounded-2xl bg-muted text-muted-foreground"
        >
          {icon}
        </div>

        <div className="space-y-1">
          <p className="text-lg font-semibold tracking-tight">{name}</p>
          <p className="text-sm tabular-nums text-muted-foreground">{version}</p>
        </div>

        <p className="text-xs text-muted-foreground">{copyright}</p>
      </CardContent>
    </Card>
  );
}
