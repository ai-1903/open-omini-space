import { ArrowUpRightIcon, FileTextIcon } from "lucide-react";
import Link from "next/link";

import { NAV_ICONS } from "@/components/dashboard/nav-icons";
import { NoticesPanel } from "@/components/dashboard/notices-panel";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { checkNotices } from "@/lib/notices/feed";
import { getArticleCounts, listRecentArticles } from "@/lib/services/articles";
import { visibleNav } from "@/lib/services/nav";
import { listSettings } from "@/lib/services/settings";
import { getTimeContext } from "@/lib/site-settings";
import { formatPostDate } from "@/lib/time";

/**
 * 经典版后台概览。
 *
 * 内容与行为保持新版出现之前的样子：桌面为统计卡、最近编辑、设置与公告，移动端
 * 为功能宫格。新旧版本由设置「仪表盘版本」切换（见 `lib/settings/registry.ts`），
 * 本组件仅在选到经典版时渲染。
 *
 * 为什么从页面里移出来：版本判断在页面层，两套版面各占一个组件，页面只负责读设置
 * 与二选一。旧版面因此一行未改地保留下来，回退时不存在「搬动过程中改了别处」的
 * 风险。
 */

const STATUS_LABEL = { published: "已发布", draft: "草稿" } as const;
const STATUS_VARIANT = { published: "default", draft: "secondary" } as const;

export default async function OverviewClassic() {
  /*
    公告不放进 `Promise.all` 一起等：该项需要访问外网，而其余几项都是本地查询。
    混在一起时激活服务器慢一次，整页概览就跟着慢一次。
  */
  const [counts, recent, settings, time, feed, nav] = await Promise.all([
    getArticleCounts(),
    listRecentArticles(),
    listSettings(),
    getTimeContext(),
    checkNotices().catch(() => ({
      ok: false as const,
      message: "读取项目动态失败。",
    })),
    visibleNav(),
  ]);

  /*
    移动端宫格的条目：主侧边栏的一级功能。分组取首个后代页作为入口
    （与桌面侧边栏分组标题的落点一致），概览不再出现在宫格里。
  */
  const mobileModules = nav.flatMap((node) => {
    if (node.kind === "link") {
      return node.href === "/dashboard"
        ? []
        : [{ href: node.href, label: node.label, icon: node.icon }];
    }

    const first = node.children[0];
    return first === undefined
      ? []
      : [{ href: first.href, label: node.label, icon: node.icon }];
  });

  // 一次算好「现在」，让整张列表基于同一个时刻判定。
  const now = new Date();
  const latest = recent;
  const privateSettings = settings.filter((s) => s.exposure !== "public").length;

  return (
    <>
      {/* 移动端后台首页：两列模块宫格，取代桌面概览（桌面端保持原样）。 */}
      <div className="mx-auto w-full max-w-6xl space-y-5 lg:hidden">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">后台</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            选择一个功能开始。
          </p>
        </div>

        <ul className="grid grid-cols-2 gap-3">
          {mobileModules.map((module) => {
            const Icon = NAV_ICONS[module.icon];

            return (
              <li key={module.href}>
                <Link
                  href={module.href}
                  className="flex min-h-28 flex-col justify-between gap-3 rounded-2xl border border-border/60 bg-card p-4 transition-colors hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                >
                  <span className="grid size-10 place-items-center rounded-xl bg-muted text-foreground">
                    <Icon className="size-5" aria-hidden />
                  </span>
                  <span className="text-sm font-medium">{module.label}</span>
                </Link>
              </li>
            );
          })}
        </ul>
      </div>

      <div className="mx-auto hidden w-full max-w-6xl space-y-6 lg:block">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">概览</h1>
          </div>
          {/*
            预取关掉：写文章那一页在渲染期间就往库里建草稿，悬停或滚动到视口都会触发预取。
            理由与 `lib/nav.ts` 的 `NavLink.noPrefetch` 同一条。
          */}
          <Button
            nativeButton={false}
            render={<Link href="/dashboard/editor/new" prefetch={false} />}
          >
            写文章
          </Button>
        </div>

        <div className="grid gap-3 sm:grid-cols-3">
          <StatCard label="文章总数" value={counts.total} />
          <StatCard label="已发布" value={counts.published} />
          <StatCard label="草稿" value={counts.draft} />
        </div>

        <Card>
          <CardHeader>
            <CardTitle>最近编辑</CardTitle>
          </CardHeader>
          <CardContent>
            {latest.length === 0 ? (
              <p className="py-6 text-center text-sm text-muted-foreground">
                尚无文章。{" "}
                <Link
                  href="/dashboard/editor/new"
                  prefetch={false}
                  className="underline underline-offset-4 hover:text-foreground"
                >
                  写一篇
                </Link>
              </p>
            ) : (
              <ul className="divide-y divide-border/60">
                {latest.map((article) => (
                  <li key={article.id}>
                    <Link
                      href={`/dashboard/editor/${article.id}`}
                      className="group flex items-center gap-3 py-3 transition-colors hover:text-foreground"
                    >
                      <FileTextIcon className="size-4 shrink-0 text-muted-foreground" />
                      <span className="min-w-0 flex-1 truncate text-sm">
                        {article.title}
                      </span>
                      <Badge variant={STATUS_VARIANT[article.status]}>
                        {STATUS_LABEL[article.status]}
                      </Badge>
                      <span className="hidden text-[11px] text-muted-foreground sm:inline">
                        {formatPostDate(article.updatedAt, time, now)}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>

        <div className="grid gap-3 sm:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle>站点设置</CardTitle>
              <CardDescription>
                共计 {settings.length} 项；其中 {privateSettings} 项为私有
              </CardDescription>
            </CardHeader>
            <CardContent>
              <Button
                variant="outline"
                size="sm"
                nativeButton={false}
                render={<Link href="/dashboard/settings" />}
              >
                管理设置
                <ArrowUpRightIcon data-icon="inline-end" />
              </Button>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>公开站点</CardTitle>
            </CardHeader>
            <CardContent>
              <Button
                variant="outline"
                size="sm"
                nativeButton={false}
                render={<Link href="/posts" />}
              >
                查看文章
                <ArrowUpRightIcon data-icon="inline-end" />
              </Button>
            </CardContent>
          </Card>
        </div>

        {/*
          公告与动态排在最后，判据与旧版一致：这一页其余内容都是站主自己的事，
          公告是外部动态。`checkNotices()` 失败时给一句说明，不留空白。
        */}
        {feed.ok ? (
          <NoticesPanel initial={feed.notices} initialItems={feed.noticeHtmlItems} />
        ) : (
          <section className="space-y-2">
            <h2 className="text-sm font-medium">公告和动态</h2>
            <p className="rounded-lg border border-dashed border-border/70 bg-card p-4 text-xs leading-relaxed text-muted-foreground">
              {feed.message}
            </p>
          </section>
        )}
      </div>
    </>
  );
}

function StatCard({ label, value }: { label: string; value: number }) {
  return (
    <Card>
      <CardContent>
        <p className="text-[11px] uppercase tracking-[0.14em] text-muted-foreground">
          {label}
        </p>
        <p className="mt-1 text-3xl font-semibold tabular-nums tracking-tight">
          {value}
        </p>
      </CardContent>
    </Card>
  );
}
