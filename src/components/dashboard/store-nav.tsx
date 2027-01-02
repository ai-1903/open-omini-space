"use client";
import { createContext, useContext, useEffect } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Compass,
  Palette,
  Layers,
  CodeXml,
  Search,
  RefreshCw,
  UserRound,
  Activity,
} from "lucide-react";
import { cn } from "@/lib/utils";

export const StoreCount = createContext<(n: number) => void>(() => {});
export function PublishCount({ count }: { count: number }) {
  const set = useContext(StoreCount);
  useEffect(() => {
    set(count);
    return () => set(0);
  }, [count, set]);
  return null;
}
const entries = [
  ["", "探索", Compass],
  ["/create", "创意", Palette],
  ["/productivity", "效率", Layers],
  ["/develop", "开发", CodeXml],
  ["/search", "搜索", Search],
  ["/updates", "更新", RefreshCw],
  ["/mine", "我的", UserRound],
] as const;
export function StoreNav({
  mobile,
  collapsed,
  count,
  paired,
}: {
  mobile?: boolean;
  collapsed?: boolean;
  count: number;
  paired: boolean;
}) {
  const path = usePathname();
  const status = paired ? "管理器已配对" : "管理器未连接";
  return (
    <nav
      aria-label="商店频道"
      className={cn(
        "flex gap-1 text-sm",
        mobile ? "overflow-x-auto p-3" : "h-full flex-col",
      )}
    >
      {entries.map(([route, label, Icon], i) => {
        const href = "/dashboard/store" + route;
        return (
          <div
            key={href}
            className={cn(
              "shrink-0",
              i === 4 && (mobile ? "ml-2 border-l pl-2" : "mt-2 border-t pt-2"),
            )}
          >
            <Link
              href={href}
              title={label}
              aria-label={label}
              aria-current={path === href ? "page" : undefined}
              className={cn(
                "relative flex items-center gap-2 rounded-lg p-2.5 hover:bg-muted aria-[current=page]:bg-card aria-[current=page]:font-semibold",
                collapsed && "justify-center",
              )}
            >
              <Icon size={17} />
              {!collapsed && label}
              {route === "/updates" && count > 0 && (
                <span
                  className={cn(
                    "ml-auto rounded-full bg-foreground px-1.5 text-xs text-background",
                    collapsed && "absolute right-0 top-0",
                  )}
                >
                  {count}
                </span>
              )}
            </Link>
          </div>
        );
      })}
      <div
        title={status}
        className="mt-auto flex shrink-0 items-center gap-2 p-2.5 text-xs text-muted-foreground"
      >
        <Activity size={16} />
        {!collapsed && status}
      </div>
    </nav>
  );
}
