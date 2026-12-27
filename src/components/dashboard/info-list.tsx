import type { ReactNode } from "react";

import { Card, CardContent } from "@/components/ui/card";
import { cn } from "@/lib/utils";

/**
 * 只读信息的「标签 — 值」列表。
 *
 * 「关于此服务器」「软件更新」「软件激活」三页都是同一件事：把一组只读的观测值摆出来，
 * 没有输入框、没有保存按钮。抽出来是因为它们连排版都该一致 —— 三页看起来像三个人做的，
 * 比任何一处用词不当都更显眼。
 *
 * 值一律可以是一个节点而不只是字符串：数据库那一行要带状态圆点，版本号要带等宽字体。
 */

/** 一组同主题的信息行，带一个居左的灰色小标题。 */
export function InfoGroup({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <Card>
      <CardContent>
        <h2 className="text-[11px] font-medium tracking-[0.08em] text-muted-foreground">
          {title}
        </h2>
        <dl className="mt-3 divide-y divide-border">{children}</dl>
      </CardContent>
    </Card>
  );
}

/** 一行。`mono` 用于版本号、内核串这类「值本身有固定形状」的内容。 */
export function InfoRow({
  label,
  children,
  mono = false,
}: {
  label: string;
  children: ReactNode;
  mono?: boolean;
}) {
  return (
    <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1 py-2.5">
      <dt className="w-28 shrink-0 text-xs text-muted-foreground">{label}</dt>
      <dd
        className={cn(
          // `break-words` 是必要的：CPU 型号与 Postgres 版本串都可能很长，窄屏上
          // 不换行就会把卡片撑破。
          "min-w-0 flex-1 break-words text-sm",
          mono && "font-mono text-xs",
        )}
      >
        {children}
      </dd>
    </div>
  );
}

/** 一个状态圆点，用在「在线 / 离线」这类行上。 */
export function StatusDot({ tone }: { tone: "ok" | "warn" | "off" }) {
  const colour = {
    ok: "bg-emerald-500",
    warn: "bg-amber-500",
    off: "bg-muted-foreground",
  }[tone];

  return (
    <span
      aria-hidden
      className={cn("inline-block size-1.5 shrink-0 rounded-full", colour)}
    />
  );
}
