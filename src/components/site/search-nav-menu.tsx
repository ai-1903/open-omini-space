"use client";

import { LayoutGridIcon } from "lucide-react";
import Link from "next/link";

import { SiteLink } from "@/components/site-link";
import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import type { NavLink } from "@/lib/settings/chrome";

/**
 * 搜索页右上角的站点导航入口。
 *
 * 与用户头像按钮并列为两个独立控件（Google 搜索页右上角范式）：此前导航被折叠进
 * 头像胶囊左侧，收起时胶囊边缘露馅，且缺少回首页入口。
 *
 * 浮窗直接渲染站内 `nav.links`，并在顶部固定「返回首页」—— 搜索页无常规页头，
 * 该项不能只依赖站主在后台导航清单里配置。
 */
export function SearchNavMenu({ links }: { links: readonly NavLink[] }) {
  return (
    <Popover>
      <PopoverTrigger
        render={
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="站点导航"
            className="rounded-full text-muted-foreground hover:text-foreground"
          >
            <LayoutGridIcon className="size-4.5" aria-hidden="true" />
          </Button>
        }
      />

      <PopoverContent align="end" className="w-56 p-1.5">
        <nav aria-label="站点导航" className="flex flex-col">
          <Link
            href="/"
            className="rounded-md px-2.5 py-1.5 text-sm text-foreground transition-colors hover:bg-muted"
          >
            返回首页
          </Link>

          {links.map((link) => (
            <SiteLink
              key={`${link.label}-${link.href}`}
              href={link.href}
              className="rounded-md px-2.5 py-1.5 text-sm text-foreground transition-colors hover:bg-muted"
            >
              {link.label}
            </SiteLink>
          ))}
        </nav>
      </PopoverContent>
    </Popover>
  );
}
