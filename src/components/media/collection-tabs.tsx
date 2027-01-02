import { FilesIcon, FolderIcon, ImagesIcon, UserRoundIcon } from "lucide-react";
import Link from "next/link";

import type { MediaCollection } from "@/lib/db/schema";
import { cn } from "@/lib/utils";

const COLLECTION_ICONS = new Map([
  ["album", ImagesIcon],
  ["avatar", UserRoundIcon],
  ["system", FolderIcon],
]);

/**
 * 照片页顶部的分类选项卡。
 *
 * ── 为什么分类在这里而不在侧边栏 ────────────────────────────────────────
 * 侧边栏回答的是「后台有哪些功能」。分类不是功能，它是**一个功能内部的分组** —— 把它
 * 摆进二级菜单会同时踩两个坑：语义上不对（点分类是在换视图，不是去另一个页面），而且
 * 分类随时可以新增，侧边栏会跟着无限变长。
 *
 * 放进主区域顶部之后，新增一个分类只让这一排变长一格，而这一排本来就可以横向滚动。
 *
 * ── 服务端组件 ──────────────────────────────────────────────────────────
 * 没有 `"use client"`：它不做任何交互，选中态由 URL 决定，切换靠 `Link`。为此付一份
 * 客户端包体不值得。
 */
export function CollectionTabs({
  collections,
  activeSlug,
}: {
  collections: readonly MediaCollection[];
  activeSlug: string;
}) {
  return (
    <nav
      aria-label="照片分类"
      /*
        `-mx-1 px-1` 让首尾两个选项卡的悬停底色不会被容器裁掉，同时整排仍然与页面左边
        对齐。横向滚动是为分类变多准备的：到那时它自己就能滑，不需要改成换行。
      */
      className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1"
    >
      {collections.map((collection) => {
        const Icon = COLLECTION_ICONS.get(collection.slug) ?? FilesIcon;
        const active = collection.slug === activeSlug;

        return (
          <Link
            key={collection.slug}
            href={`/dashboard/photos/${collection.slug}`}
            aria-current={active ? "page" : undefined}
            className={cn(
              "inline-flex shrink-0 items-center gap-2 rounded-lg border px-3 py-2 text-sm transition-all",
              active
                ? "border-border/80 bg-card font-medium text-foreground shadow-[0_1px_2px_oklch(0_0_0/5%)] dark:shadow-none"
                : "border-transparent text-muted-foreground hover:bg-card/70 hover:text-foreground",
            )}
          >
            <Icon className="size-4 shrink-0" />
            <span className="truncate">{collection.label}</span>
          </Link>
        );
      })}
    </nav>
  );
}
