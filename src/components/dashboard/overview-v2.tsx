import {
  ArrowUpRightIcon,
  CalendarDaysIcon,
  EyeIcon,
  FileTextIcon,
  MessageSquareIcon,
  NotebookPenIcon,
  PencilLineIcon,
  SparklesIcon,
  TrendingUpIcon,
  UserRoundIcon,
} from "lucide-react";
import type { ComponentType, ReactNode, SVGProps } from "react";
import Link from "next/link";
import { Suspense } from "react";

import { HourlyTrafficChart, MonthlyWritingChart } from "@/components/dashboard/charts";
import { NAV_ICONS } from "@/components/dashboard/nav-icons";
import { NoticesPanel } from "@/components/dashboard/notices-panel";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { WeatherSlot } from "@/components/weather/weather-slot";
import { WeatherWidgetSkeleton } from "@/components/weather/weather-widget";
import { Skeleton } from "@/components/perf/skeleton";
import { checkNotices, type NoticesFeed } from "@/lib/notices/feed";
import { listRecentArticles } from "@/lib/services/articles";
import {
  listCommentsForModeration,
  type ModeratedComment,
} from "@/lib/services/comments";
import {
  getDashboardCounts,
  getMonthlyWritingActivity,
  getPopularArticles,
  getTodayTraffic,
  type DashboardCounts,
  type MonthlyWritingPoint,
  type PopularArticle,
  type TodayTraffic,
} from "@/lib/services/dashboard";
import { visibleNav } from "@/lib/services/nav";
import { getTimeContext } from "@/lib/site-settings";
import { COMMENT_STATUSES } from "@/lib/settings/comments";
import { commentTargetHref, commentTargetLabel } from "@/lib/comment-target";
import {
  FALLBACK_TIME_CONTEXT,
  dayGreeting,
  formatDate,
  formatRelativeTime,
  formatPostDate,
  formatWeekday,
  type TimeContext,
} from "@/lib/time";
import { cn } from "@/lib/utils";

/**
 * 新版后台概览（内容大屏）。
 *
 * 版面：页头（日期、天气、写文章）、一排计数卡、三列内容区。
 * 整页限宽 72rem：概览是内容大屏，限位后图表与三列区在超宽屏上不会一路铺开。
 *   左二：今日流量、写作节律、热门文章
 *   右一：继续写作、近期回声、项目公告
 *
 * 取数与失败：每一组数据独立取、独立降级，某一组失败时只有对应区块显示「读取
 * 失败」，其余照常呈现。页面整体由路由层的 `Suspense` 兜住加载态（见
 * `dashboard/page.tsx`）；天气另有一层 `Suspense`，上游气象服务最慢要等 8 秒，
 * 不能挡住其它模块。
 *
 * 项目公告保留在右栏最后一块：旧版概览中位置相同，理由也相同——本页其余内容都是
 * 站主自身的内容，公告是外部动态，应当先看到自身事项。
 */

type IconComponent = ComponentType<SVGProps<SVGSVGElement>>;

const NUMBER_FORMAT = new Intl.NumberFormat("zh-CN");

function formatCount(value: number): string {
  return NUMBER_FORMAT.format(value);
}

/** 数据块外壳：标题、可选操作、内容。 */
function Panel({
  title,
  action,
  children,
  className,
}: {
  title: string;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section
      className={cn(
        "flex min-w-0 flex-col overflow-hidden rounded-xl border border-border/60 bg-card",
        className,
      )}
    >
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-border/40 px-3 py-2 sm:px-4 lg:py-2.5">
        <h2 className="text-sm font-medium">{title}</h2>
        {action}
      </header>
      <div className="min-w-0 flex-1 p-3 sm:p-4">{children}</div>
    </section>
  );
}

/** 读取失败的统一说明。 */
function ReadFailed({ what }: { what: string }) {
  return (
    <p className="py-5 text-center text-xs leading-relaxed text-muted-foreground lg:py-8">
      {what}读取失败。稍后刷新页面重试。
    </p>
  );
}

function Empty({ children }: { children: ReactNode }) {
  return (
    <p className="py-5 text-center text-xs leading-relaxed text-muted-foreground lg:py-8">
      {children}
    </p>
  );
}

/** 计数卡。数值缺失（读取失败）时不显示 0，避免被读成「今天没人来」。 */
function StatCard({
  label,
  icon: Icon,
  value,
  hint,
}: {
  label: string;
  icon: IconComponent;
  value: ReactNode;
  hint: ReactNode;
}) {
  return (
    <div className="min-w-0 overflow-hidden rounded-xl border border-border/60 bg-card p-3 sm:p-4">
      <div className="flex items-center justify-between gap-2">
        <p className="text-[10px] font-medium tracking-[0.08em] text-muted-foreground sm:text-[11px]">
          {label}
        </p>
        <Icon
          className="size-3.5 shrink-0 text-muted-foreground/70 sm:size-4"
          aria-hidden
        />
      </div>
      <p className="mt-1.5 text-xl font-semibold tabular-nums tracking-tight sm:mt-2 sm:text-2xl">
        {value}
      </p>
      <p className="mt-1 line-clamp-2 text-[10px] leading-relaxed text-muted-foreground sm:text-[11px]">
        {hint}
      </p>
    </div>
  );
}

function statusLabel(comment: ModeratedComment): string | null {
  if (comment.parentId !== null && comment.status === "approved") return "回复";
  if (comment.status === "approved") return null;

  const status = COMMENT_STATUSES.find((entry) => entry.id === comment.status);
  return status?.label ?? "待处理";
}

/** 近期回声里的一条：作者、时间、挂载对象、内容摘要。 */
function EchoRow({ comment, now }: { comment: ModeratedComment; now: Date }) {
  const label = statusLabel(comment);
  const target = comment.target;
  const href = target === null ? null : commentTargetHref(target);
  const targetLabel = target === null ? "目标已删除" : commentTargetLabel(target);
  const excerpt = comment.content.replace(/\s+/g, " ").trim();

  return (
    <li className="border-b border-border/40 py-2 last:border-b-0 last:pb-0 first:pt-0 lg:py-2.5">
      <div className="flex items-center gap-2 text-xs">
        <span className="min-w-0 flex-1 truncate font-medium">
          {comment.authorName}
        </span>
        {label === null ? null : (
          <Badge variant="outline" className="shrink-0 text-[10px]">
            {label}
          </Badge>
        )}
        <span className="shrink-0 text-muted-foreground">
          {formatRelativeTime(comment.createdAt, now)}
        </span>
      </div>

      <p className="mt-1 line-clamp-2 text-xs leading-relaxed break-words text-muted-foreground">
        {excerpt}
      </p>

      <p className="mt-1 truncate text-[11px] text-muted-foreground">
        {href === null ? (
          targetLabel
        ) : (
          <Link
            href={href}
            className="underline-offset-4 transition-colors hover:text-foreground hover:underline"
          >
            {targetLabel}
          </Link>
        )}
      </p>
    </li>
  );
}

type Settled<T> = T | null;

/** 页头与计数卡。 */
function OverviewHeader({
  time,
  now,
  weatherEnabled,
  displayName,
}: {
  time: TimeContext;
  now: Date;
  weatherEnabled: boolean;
  displayName: string;
}) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-4">
      <div className="min-w-0">
        <p className="text-[11px] font-medium tracking-[0.18em] text-muted-foreground uppercase lg:hidden">
          后台首页 · 概览
        </p>
        <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">
          {dayGreeting(now, time)}，{displayName}
        </h1>
        <p className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground">
          <CalendarDaysIcon className="size-3.5" aria-hidden />
          {formatDate(now, time)} {formatWeekday(now, time)}
        </p>
      </div>

      <div className="flex w-full flex-wrap items-center gap-1.5 lg:w-auto lg:gap-2">
        <Suspense fallback={<WeatherWidgetSkeleton />}>
          <WeatherSlot enabled={weatherEnabled} />
        </Suspense>
        <Button
          nativeButton={false}
          render={<Link href="/dashboard/editor/new" prefetch={false} />}
        >
          <PencilLineIcon data-icon="inline-start" />
          写文章
        </Button>
        <Button
          nativeButton={false}
          variant="outline"
          render={<Link href="/dashboard/essays/new" prefetch={false} />}
        >
          <NotebookPenIcon data-icon="inline-start" />
          写随笔
        </Button>
        <Button
          nativeButton={false}
          variant="outline"
          render={<Link href="/dashboard/moments/new" prefetch={false} />}
        >
          <SparklesIcon data-icon="inline-start" />
          瞬息灵感
        </Button>
      </div>
    </div>
  );
}

function StatsGrid({
  counts,
  traffic,
}: {
  counts: Settled<DashboardCounts>;
  traffic: Settled<TodayTraffic>;
}) {
  const overview = traffic?.overview ?? null;
  const uniqueVisitors = overview?.uniqueVisitors ?? null;

  return (
    <div className="grid grid-cols-2 gap-2.5 sm:gap-3 xl:grid-cols-3">
      <StatCard
        label="今日访问"
        icon={EyeIcon}
        value={
          overview === null ? "读取失败" : formatCount(overview.inboundVisits)
        }
        hint={
          overview === null
            ? "流量数据读取失败"
            : `阅读 ${formatCount(overview.reads)} 次`
        }
      />
      <StatCard
        label="独立访客"
        icon={UserRoundIcon}
        value={uniqueVisitors === null ? "暂无" : formatCount(uniqueVisitors)}
        hint={
          uniqueVisitors === null
            ? "未采集访客标识，暂无数据来源"
            : "按访客标识去重"
        }
      />
      <StatCard
        label="文章"
        icon={FileTextIcon}
        value={counts === null ? "读取失败" : formatCount(counts.articles.total)}
        hint={
          counts === null
            ? "文章计数读取失败"
            : `已发布 ${formatCount(counts.articles.published)} 篇`
        }
      />
      <StatCard
        label="随笔与手记"
        icon={NotebookPenIcon}
        value={
          counts === null
            ? "读取失败"
            : formatCount(counts.essays.total + counts.moments.total)
        }
        hint={
          counts === null
            ? "随笔与手记计数读取失败"
            : `随笔 ${formatCount(counts.essays.total)} 篇 · 手记 ${formatCount(counts.moments.total)} 条`
        }
      />
      <StatCard
        label="评论"
        icon={MessageSquareIcon}
        value={counts === null ? "读取失败" : formatCount(counts.totalComments)}
        hint={
          counts === null
            ? "评论计数读取失败"
            : `待审核 ${formatCount(counts.comments.pending)} 条`
        }
      />
      <StatCard
        label="总阅读"
        icon={TrendingUpIcon}
        value={counts === null ? "读取失败" : formatCount(counts.totalReads)}
        hint="文章、随笔与手记对外显示的阅读量合计"
      />
    </div>
  );
}

/** 左栏：今日流量、写作节律、热门文章。 */
function MainColumn({
  traffic,
  monthly,
  popular,
}: {
  traffic: Settled<TodayTraffic>;
  monthly: Settled<MonthlyWritingPoint[]>;
  popular: Settled<PopularArticle[]>;
}) {
  return (
    <div className="min-w-0 space-y-3 lg:col-span-2 lg:space-y-4">
      {/*
        窄屏不展示图表：概览在手机上先给入口与列表，图表留到平板与桌面。
        隐藏用 CSS 而不是不渲染，桌面与窄屏共用同一份服务端结果，避免为断点
        多查一次数据库。
      */}
      <div className="hidden space-y-3 lg:block lg:space-y-4">
        <Panel
          title="今日流量"
        action={
          traffic === null ? null : (
            <span className="text-[11px] text-muted-foreground">
              入站 {formatCount(traffic.overview.inboundVisits)} 次 · 阅读{" "}
              {formatCount(traffic.overview.reads)} 次
            </span>
          )
        }
      >
        {traffic === null ? (
          <ReadFailed what="今日流量" />
        ) : (
          <HourlyTrafficChart points={traffic.series} />
        )}
      </Panel>

      <Panel
        title="写作节律"
        action={
          <span className="text-[11px] text-muted-foreground">近十二个月</span>
        }
      >
        {monthly === null ? (
          <ReadFailed what="写作节律" />
        ) : (
          <MonthlyWritingChart points={monthly} />
        )}
        </Panel>
      </div>

      <Panel
        title="热门文章"
        action={
          <Link
            href="/posts"
            className="inline-flex items-center gap-1 text-[11px] text-muted-foreground transition-colors hover:text-foreground"
          >
            查看全部
            <ArrowUpRightIcon className="size-3" aria-hidden />
          </Link>
        }
      >
        {popular === null ? (
          <ReadFailed what="热门文章" />
        ) : popular.length === 0 ? (
          <Empty>
            尚无已发布文章。
            <Link
              href="/dashboard/editor/new"
              prefetch={false}
              className="ml-1 underline underline-offset-4 hover:text-foreground"
            >
              写一篇
            </Link>
          </Empty>
        ) : (
          <ol className="space-y-1">
            {popular.map((article, index) => (
              <li key={article.id}>
                <Link
                  href={`/posts/${article.slug}`}
                  className="flex items-center gap-3 rounded-lg px-1 py-1.5 transition-colors hover:bg-muted/50 lg:py-2"
                >
                  <span className="w-5 shrink-0 font-mono text-xs text-muted-foreground">
                    {String(index + 1).padStart(2, "0")}
                  </span>
                  <span className="min-w-0 flex-1 truncate text-sm">
                    {article.title}
                  </span>
                  <span className="inline-flex shrink-0 items-center gap-1 font-mono text-[11px] tabular-nums text-muted-foreground">
                    <EyeIcon className="size-3" aria-hidden />
                    {formatCount(article.viewCount)}
                  </span>
                </Link>
              </li>
            ))}
          </ol>
        )}
      </Panel>
    </div>
  );
}

/** 右栏：继续写作、近期回声、项目公告。 */
function SideColumn({
  recent,
  echoes,
  notices,
  time,
  now,
}: {
  recent: Settled<Awaited<ReturnType<typeof listRecentArticles>>>;
  echoes: Settled<Awaited<ReturnType<typeof listCommentsForModeration>>>;
  notices: NoticesFeed;
  time: TimeContext;
  now: Date;
}) {
  return (
    <div className="min-w-0 space-y-3 lg:space-y-4">
      <Panel
        title="继续写作"
        action={
          <span className="text-[11px] text-muted-foreground">最近编辑</span>
        }
      >
        {recent === null ? (
          <ReadFailed what="最近编辑" />
        ) : recent.length === 0 ? (
          <Empty>
            尚无文章。
            <Link
              href="/dashboard/editor/new"
              prefetch={false}
              className="ml-1 underline underline-offset-4 hover:text-foreground"
            >
              写一篇
            </Link>
          </Empty>
        ) : (
          <ul className="divide-y divide-border/40">
            {recent.map((article) => (
              <li key={article.id}>
                <Link
                  href={`/dashboard/editor/${article.id}`}
                  className="group flex items-center gap-2 py-2 transition-colors hover:text-foreground lg:py-2.5"
                >
                  <FileTextIcon
                    className="size-4 shrink-0 text-muted-foreground"
                    aria-hidden
                  />
                  <span className="min-w-0 flex-1 truncate text-sm">
                    {article.title}
                  </span>
                  <Badge
                    variant={article.status === "published" ? "default" : "secondary"}
                    className="shrink-0"
                  >
                    {article.status === "published" ? "已发布" : "草稿"}
                  </Badge>
                </Link>
                <p className="-mt-1 pb-1.5 pl-6 text-[11px] text-muted-foreground lg:pb-2">
                  {formatPostDate(article.updatedAt, time, now)}
                </p>
              </li>
            ))}
          </ul>
        )}
      </Panel>

      <Panel title="近期回声" action={<span className="text-[11px] text-muted-foreground">评论与回复</span>}>
        {echoes === null ? (
          <ReadFailed what="近期评论" />
        ) : echoes.rows.length === 0 ? (
          <Empty>暂无评论。</Empty>
        ) : (
          <ul>
            {echoes.rows.map((comment) => (
              <EchoRow key={comment.id} comment={comment} now={now} />
            ))}
          </ul>
        )}
      </Panel>

      {notices.ok ? (
        <NoticesPanel initial={notices.notices} initialItems={notices.noticeHtmlItems} />
      ) : (
        <section className="space-y-2">
          <h2 className="text-sm font-medium">公告和动态</h2>
          <p className="rounded-lg border border-dashed border-border/70 bg-card p-4 text-xs leading-relaxed text-muted-foreground">
            {notices.message}
          </p>
        </section>
      )}
    </div>
  );
}

export default async function OverviewV2({
  weatherEnabled,
  displayName,
}: {
  weatherEnabled: boolean;
  displayName: string;
}) {
  const now = new Date();

  const [counts, monthly, popular, traffic, recent, echoes, notices, time, nav] =
    await Promise.all([
      getDashboardCounts().catch(() => null),
      getMonthlyWritingActivity(12).catch(() => null),
      getPopularArticles(5).catch(() => null),
      getTodayTraffic().catch(() => null),
      listRecentArticles(5).catch(() => null),
      listCommentsForModeration({ status: "all", limit: 6 }).catch(() => null),
      checkNotices().catch(
        (): NoticesFeed => ({
          ok: false,
          message: "读取项目动态失败。",
        }),
      ),
      getTimeContext().catch(() => FALLBACK_TIME_CONTEXT),
      visibleNav().catch(() => []),
    ]);

  /*
    窄屏入口：后台外壳在窄屏隐藏侧边栏，概览本身必须提供进入其它功能的入口。
    条目取主侧边栏的一级功能，分组用首个后代页作为落点，概览不重复出现。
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

  return (
    <div className="mx-auto w-full min-w-0 max-w-6xl space-y-3.5 overflow-x-clip lg:space-y-5">
      <OverviewHeader
        time={time}
        now={now}
        weatherEnabled={weatherEnabled}
        displayName={displayName}
      />
      <StatsGrid counts={counts} traffic={traffic} />

      {mobileModules.length === 0 ? null : (
        <section aria-labelledby="mobile-entry-heading" className="lg:hidden">
          <h2
            id="mobile-entry-heading"
            className="mb-2 text-sm font-medium text-muted-foreground"
          >
            功能入口
          </h2>
          <ul className="grid grid-cols-2 gap-2.5">
            {mobileModules.map((module) => {
              const Icon = NAV_ICONS[module.icon];

              return (
                <li key={module.href}>
                  <Link
                    href={module.href}
                    className="flex min-h-20 items-center gap-3 rounded-xl border border-border/60 bg-card p-3 transition-colors hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                  >
                    <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-muted text-foreground">
                      <Icon className="size-4" aria-hidden />
                    </span>
                    <span className="min-w-0 text-sm font-medium">
                      {module.label}
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      <div className="grid gap-3 lg:grid-cols-3 lg:gap-4">
        <MainColumn traffic={traffic} monthly={monthly} popular={popular} />
        <SideColumn
          recent={recent}
          echoes={echoes}
          notices={notices}
          time={time}
          now={now}
        />
      </div>
    </div>
  );
}

/** 路由层加载占位。形状与新概览一致，避免内容到位时大幅跳动。 */
export function OverviewV2Skeleton() {
  return (
    <div className="mx-auto w-full min-w-0 max-w-6xl space-y-5 overflow-x-clip">
      <div className="flex items-start justify-between gap-4">
        <div className="space-y-2">
          <Skeleton className="h-3 w-24 lg:hidden" />
          <Skeleton className="h-7 w-40" />
          <Skeleton className="h-3 w-32" />
        </div>
        <Skeleton className="h-8 w-40 lg:w-28" />
      </div>
      <div className="grid grid-cols-2 gap-2.5 sm:gap-3 xl:grid-cols-3">
        {[0, 1, 2, 3, 4, 5].map((slot) => (
          <div
            key={slot}
            className="rounded-xl border border-border/60 bg-card p-3 sm:p-4"
          >
            <Skeleton className="h-3 w-20" />
            <Skeleton className="mt-3 h-7 w-16" />
            <Skeleton className="mt-2 h-3 w-24" />
          </div>
        ))}
      </div>
      <div className="grid gap-3 lg:grid-cols-3 lg:gap-4">
        <div className="min-w-0 space-y-3 lg:col-span-2 lg:space-y-4">
          <Skeleton className="h-56 rounded-xl lg:hidden" />
          <div className="hidden space-y-3 lg:block lg:space-y-4">
            <Skeleton className="h-64 rounded-xl" />
            <Skeleton className="h-64 rounded-xl" />
          </div>
        </div>
        <Skeleton className="h-64 rounded-xl" />
      </div>
    </div>
  );
}
