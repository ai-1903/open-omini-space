import {
  ArrowUpRightIcon,
  CalendarDaysIcon,
  EyeIcon,
  FileTextIcon,
  NotebookPenIcon,
  PencilLineIcon,
  SparklesIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import Link from "next/link";
import { Suspense } from "react";
import { and, count, eq, gte, inArray, isNotNull } from "drizzle-orm";

import { HourlyTrafficChart, MonthlyWritingChart } from "@/components/dashboard/charts";
import { NAV_ICONS } from "@/components/dashboard/nav-icons";
import { NoticesPanel } from "@/components/dashboard/notices-panel";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { WeatherSlot } from "@/components/weather/weather-slot";
import { WeatherWidgetSkeleton } from "@/components/weather/weather-widget";
import { Skeleton } from "@/components/perf/skeleton";
import { listCommerceOrders, type CommerceOrderRow } from "@/lib/commerce/console";
import { activeReadingGrant } from "@/lib/commerce/membership";
import { db } from "@/lib/db";
import { readingGrants, readingOrders } from "@/lib/db/schema";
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
import { formatMoneyMinor } from "@/lib/settings/commerce";
import { COMMENT_STATUSES } from "@/lib/settings/comments";
import { commentTargetHref, commentTargetLabel } from "@/lib/comment-target";
import {
  FALLBACK_TIME_CONTEXT,
  dayGreeting,
  formatDate,
  formatRelativeTime,
  formatPostDate,
  formatWeekday,
  instantToZonedParts,
  zonedWallTimeToInstant,
  type TimeContext,
} from "@/lib/time";
import { cn } from "@/lib/utils";

/**
 * 新版后台概览（极简编辑台 · Mix Space × Ghost 风格）。
 *
 * 版面：
 * - 页头：问候语、日期与天气、快捷创作按钮（写文章 / 写随笔 / 瞬息灵感）；
 * - 顶部统一 6 格指标条：今日访客、独立访客、文章、随笔与手记、评论、总阅读；
 * - 主体非对称两栏（1.65fr : 1fr）：
 *   · 左栏：继续写作、写作节律（12 个月胶囊柱状图）、商城与订阅
 *   · 右栏：近期回声、今日流量（平滑面积趋势图）、热门文章、项目公告
 */

const NUMBER_FORMAT = new Intl.NumberFormat("zh-CN");

function formatCount(value: number): string {
  return NUMBER_FORMAT.format(value);
}

/** 数据块外壳：克制细边框、清爽头部与内容留白。 */
function Panel({
  title,
  action,
  children,
  className,
  bodyClassName,
}: {
  title: string;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
}) {
  return (
    <section
      className={cn(
        "flex min-w-0 flex-col overflow-hidden rounded-2xl border border-border/60 bg-card",
        className,
      )}
    >
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-border/40 px-4 py-3 sm:px-5">
        <h2 className="text-[13.5px] font-semibold tracking-tight text-foreground">
          {title}
        </h2>
        {action}
      </header>
      <div className={cn("min-w-0 flex-1", bodyClassName)}>{children}</div>
    </section>
  );
}

function ReadFailed({ what }: { what: string }) {
  return (
    <p className="px-5 py-8 text-center text-xs leading-relaxed text-muted-foreground">
      {what}读取失败，稍后刷新页面重试。
    </p>
  );
}

function Empty({ children }: { children: ReactNode }) {
  return (
    <p className="px-5 py-8 text-center text-xs leading-relaxed text-muted-foreground">
      {children}
    </p>
  );
}

function statusLabel(comment: ModeratedComment): string | null {
  if (comment.parentId !== null && comment.status === "approved") return "回复";
  if (comment.status === "approved") return null;

  const status = COMMENT_STATUSES.find((entry) => entry.id === comment.status);
  return status?.label ?? "待处理";
}

function EchoRow({ comment, now }: { comment: ModeratedComment; now: Date }) {
  const label = statusLabel(comment);
  const target = comment.target;
  const href = target === null ? null : commentTargetHref(target);
  const targetLabel = target === null ? "目标已删除" : commentTargetLabel(target);
  const excerpt = comment.content.replace(/\s+/g, " ").trim();
  const initial = (comment.authorName.trim().slice(0, 1) || "访").toUpperCase();

  return (
    <li className="flex items-start gap-3 px-4 py-3 transition-colors hover:bg-muted/35 sm:px-5">
      <span
        aria-hidden
        className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-lg bg-muted text-xs font-semibold text-muted-foreground"
      >
        {initial}
      </span>

      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2 text-xs">
          <span className="min-w-0 truncate font-medium text-foreground">
            {comment.authorName}
          </span>
          {label === null ? null : (
            <Badge variant="outline" className="shrink-0 text-[10px]">
              {label}
            </Badge>
          )}
          <span className="ml-auto shrink-0 text-[11px] text-muted-foreground">
            {formatRelativeTime(comment.createdAt, now)}
          </span>
        </div>

        <p className="mt-0.5 line-clamp-2 text-xs leading-relaxed break-words text-muted-foreground">
          {excerpt}
        </p>

        <p className="mt-1 truncate text-[11px] text-muted-foreground/80">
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
      </div>
    </li>
  );
}

type Settled<T> = T | null;

/** 概览用的商城速览：三个计数与最近订单。 */
type CommerceSnapshot = {
  /** 站点时区本月内创建的订单数，不含已过期。 */
  monthOrders: number;
  /** 进行中的限时订阅权益（会员、专栏、书籍订阅）。 */
  activeSubscriptions: number;
  /** 待确认订单数。 */
  pendingOrders: number;
  recent: CommerceOrderRow[];
};

/**
 * 商城速览取数。计数与最近订单并发查询；月份按站点时区切分，与写作节律一致，
 * 避免服务器时区把月末订单算进下月。
 */
async function getCommerceSnapshot(): Promise<CommerceSnapshot> {
  const now = new Date();
  const { zone } = await getTimeContext();
  const parts = instantToZonedParts(now, zone);
  const monthStart = zonedWallTimeToInstant(
    { year: parts.year, month: parts.month, day: 1 },
    zone,
  );

  const [monthRow, subscriptionRow, pendingRow, recent] = await Promise.all([
    db
      .select({ value: count() })
      .from(readingOrders)
      .where(
        and(
          gte(readingOrders.createdAt, monthStart),
          inArray(readingOrders.status, ["pending", "fulfilled", "refunded"]),
        ),
      ),
    db
      .select({ value: count() })
      .from(readingGrants)
      .where(and(isNotNull(readingGrants.endsAt), activeReadingGrant(now))),
    db
      .select({ value: count() })
      .from(readingOrders)
      .where(eq(readingOrders.status, "pending")),
    listCommerceOrders({ limit: 3 }),
  ]);

  return {
    monthOrders: monthRow[0]?.value ?? 0,
    activeSubscriptions: subscriptionRow[0]?.value ?? 0,
    pendingOrders: pendingRow[0]?.value ?? 0,
    recent,
  };
}

const ORDER_STATUS_LABEL: Record<CommerceOrderRow["status"], string> = {
  fulfilled: "已付款",
  pending: "待确认",
  refunded: "已退款",
  expired: "已过期",
};

function OrderRow({ order, now }: { order: CommerceOrderRow; now: Date }) {
  return (
    <li className="flex items-center gap-3 px-4 py-2.5 transition-colors hover:bg-muted/35 sm:px-5">
      <div className="min-w-0 flex-1">
        <p className="truncate text-[13px] font-medium text-foreground">
          {order.productTitle}
        </p>
        <p className="mt-0.5 truncate text-[11px] text-muted-foreground">
          {order.userDisplayName} · {formatRelativeTime(new Date(order.createdAt), now)}
        </p>
      </div>
      <div className="shrink-0 text-right">
        <p className="text-[13px] font-medium tabular-nums text-foreground">
          {formatMoneyMinor(order.amountMinor, order.currency)}
        </p>
        <p
          className={cn(
            "mt-0.5 text-[11px]",
            order.status === "fulfilled"
              ? "text-success"
              : order.status === "refunded"
                ? "text-destructive"
                : "text-warning",
          )}
        >
          {ORDER_STATUS_LABEL[order.status]}
        </p>
      </div>
    </li>
  );
}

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
    <div className="flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        <p className="text-[11px] font-medium tracking-[0.18em] text-muted-foreground uppercase lg:hidden">
          后台首页 · 概览
        </p>
        <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">
          {dayGreeting(now, time)}，{displayName}
        </h1>
        <div className="mt-1 flex flex-wrap items-center gap-2.5 text-xs text-muted-foreground">
          <span className="inline-flex items-center gap-1.5">
            <CalendarDaysIcon className="size-3.5" aria-hidden />
            {formatDate(now, time)} {formatWeekday(now, time)}
          </span>
          <Suspense fallback={<WeatherWidgetSkeleton />}>
            <WeatherSlot enabled={weatherEnabled} />
          </Suspense>
        </div>
      </div>

      <div className="flex w-full flex-wrap items-center gap-2 lg:w-auto">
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

/** 顶部统一 6 格指标条。 */
function KpiStrip({
  counts,
  traffic,
}: {
  counts: Settled<DashboardCounts>;
  traffic: Settled<TodayTraffic>;
}) {
  const overview = traffic?.overview ?? null;
  const uniqueVisitors = overview?.uniqueVisitors ?? null;
  const pendingComments = counts?.comments.pending ?? 0;

  const cells: ReadonlyArray<{
    label: string;
    value: string;
    sub?: ReactNode;
  }> = [
    {
      label: "今日访问",
      value: overview === null ? "—" : formatCount(overview.inboundVisits),
      sub:
        overview === null
          ? "读取失败"
          : `阅读 ${formatCount(overview.reads)}`,
    },
    {
      label: "独立访客",
      value: uniqueVisitors === null ? "暂无" : formatCount(uniqueVisitors),
      sub: uniqueVisitors === null ? "未采集标识" : "去重 UV",
    },
    {
      label: "文章",
      value: counts === null ? "—" : formatCount(counts.articles.total),
      sub:
        counts === null
          ? "读取失败"
          : `已发布 ${formatCount(counts.articles.published)}`,
    },
    {
      label: "随笔与手记",
      value:
        counts === null
          ? "—"
          : formatCount(counts.essays.total + counts.moments.total),
      sub:
        counts === null
          ? "读取失败"
          : `${formatCount(counts.essays.total)} 随笔 · ${formatCount(counts.moments.total)} 手记`,
    },
    {
      label: "评论",
      value: counts === null ? "—" : formatCount(counts.totalComments),
      sub:
        counts === null ? (
          "读取失败"
        ) : pendingComments > 0 ? (
          <span className="font-medium text-amber-600 dark:text-amber-400">
            {formatCount(pendingComments)} 待审
          </span>
        ) : (
          "全部已处理"
        ),
    },
    {
      label: "总阅读",
      value: counts === null ? "—" : formatCount(counts.totalReads),
      sub: "全站内容累计",
    },
  ];

  return (
    <section
      aria-label="站点核心指标"
      className="grid grid-cols-2 divide-x divide-y divide-border/40 overflow-hidden rounded-2xl border border-border/60 bg-card sm:grid-cols-3 lg:grid-cols-6 lg:divide-y-0"
    >
      {cells.map((cell) => (
        <div key={cell.label} className="min-w-0 px-4 py-3.5 sm:px-5 sm:py-4">
          <p className="text-xs text-muted-foreground">{cell.label}</p>
          <p className="mt-1.5 truncate text-xl font-semibold tracking-tight tabular-nums sm:text-[22px]">
            {cell.value}
          </p>
          {cell.sub ? (
            <p className="mt-0.5 truncate text-[11px] text-muted-foreground/85">
              {cell.sub}
            </p>
          ) : null}
        </div>
      ))}
    </section>
  );
}

/** 左栏：继续写作、写作节律、商城与订阅。 */
function LeftColumn({
  recent,
  monthly,
  commerce,
  time,
  now,
}: {
  recent: Settled<Awaited<ReturnType<typeof listRecentArticles>>>;
  monthly: Settled<MonthlyWritingPoint[]>;
  commerce: Settled<CommerceSnapshot>;
  time: TimeContext;
  now: Date;
}) {
  const yearlyTotal =
    monthly?.reduce(
      (sum, point) => sum + point.articles + point.essays + point.moments,
      0,
    ) ?? null;

  return (
    <div className="min-w-0 space-y-3 lg:space-y-3.5">
      <Panel
        title="继续写作"
        action={
          <Link
            href="/dashboard/articles"
            className="inline-flex items-center gap-1 text-xs text-muted-foreground transition-colors hover:text-foreground"
          >
            全部文章
            <ArrowUpRightIcon className="size-3" aria-hidden />
          </Link>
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
                  className="group flex items-center gap-3.5 px-4 py-3 transition-colors hover:bg-muted/35 sm:px-5"
                >
                  <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-muted text-muted-foreground transition-colors group-hover:text-foreground">
                    <FileTextIcon className="size-4" aria-hidden />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[13.5px] font-medium text-foreground">
                      {article.title || "未命名文章"}
                    </p>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      {formatPostDate(article.updatedAt, time, now)}
                    </p>
                  </div>
                  <Badge
                    variant={article.status === "published" ? "default" : "secondary"}
                    className="shrink-0"
                  >
                    {article.status === "published" ? "已发布" : "草稿"}
                  </Badge>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Panel>

      <div className="hidden lg:block">
        <Panel
          title="写作节律"
          className="overflow-visible!"
          action={
            <span className="text-xs tabular-nums text-muted-foreground">
              {yearlyTotal === null
                ? "近十二个月"
                : `近一年 ${formatCount(yearlyTotal)} 篇`}
            </span>
          }
          bodyClassName="px-4 py-4 sm:px-5"
        >
          {monthly === null ? (
            <ReadFailed what="写作节律" />
          ) : (
            <MonthlyWritingChart points={monthly} />
          )}
        </Panel>
      </div>

      <Panel
        title="商城与订阅"
        action={
          <Link
            href="/dashboard/commerce"
            className="inline-flex items-center gap-1 text-xs text-muted-foreground transition-colors hover:text-foreground"
          >
            订阅和支付
            <ArrowUpRightIcon className="size-3" aria-hidden />
          </Link>
        }
      >
        {commerce === null ? (
          <div className="px-5 py-8 text-center text-xs leading-relaxed text-muted-foreground">
            <p>商城数据读取失败，稍后刷新页面重试。</p>
            <Link
              href="/dashboard/commerce"
              prefetch={false}
              className="mt-2 inline-flex items-center gap-1 underline underline-offset-4 hover:text-foreground"
            >
              前往订阅和支付
            </Link>
          </div>
        ) : (
          <>
            <div className="grid grid-cols-3 divide-x divide-border/40 border-b border-border/40">
              {[
                { label: "本月订单", value: commerce.monthOrders },
                { label: "活跃订阅", value: commerce.activeSubscriptions },
                { label: "待确认", value: commerce.pendingOrders },
              ].map((cell) => (
                <div key={cell.label} className="min-w-0 px-4 py-3 sm:px-5">
                  <p className="text-xs text-muted-foreground">{cell.label}</p>
                  <p className="mt-1 truncate text-lg font-semibold tracking-tight tabular-nums">
                    {formatCount(cell.value)}
                  </p>
                </div>
              ))}
            </div>
            {commerce.recent.length === 0 ? (
              <Empty>
                暂无订单记录。
                <Link
                  href="/dashboard/commerce"
                  prefetch={false}
                  className="ml-1 underline underline-offset-4 hover:text-foreground"
                >
                  前往订阅和支付
                </Link>
              </Empty>
            ) : (
              <ul className="divide-y divide-border/40">
                {commerce.recent.map((order) => (
                  <OrderRow key={order.id} order={order} now={now} />
                ))}
              </ul>
            )}
          </>
        )}
      </Panel>
    </div>
  );
}

/** 右栏：近期回声、今日流量、热门文章、项目公告。 */
function RightColumn({
  echoes,
  traffic,
  popular,
  notices,
  now,
}: {
  echoes: Settled<Awaited<ReturnType<typeof listCommentsForModeration>>>;
  traffic: Settled<TodayTraffic>;
  popular: Settled<PopularArticle[]>;
  notices: NoticesFeed;
  now: Date;
}) {
  return (
    <div className="min-w-0 space-y-3 lg:space-y-3.5">
      <Panel
        title="近期回声"
        action={
          <Link
            href="/dashboard/comments"
            className="inline-flex items-center gap-1 text-xs text-muted-foreground transition-colors hover:text-foreground"
          >
            评论管理
            <ArrowUpRightIcon className="size-3" aria-hidden />
          </Link>
        }
      >
        {echoes === null ? (
          <ReadFailed what="近期评论" />
        ) : echoes.rows.length === 0 ? (
          <Empty>暂无评论。</Empty>
        ) : (
          <ul className="divide-y divide-border/40">
            {echoes.rows.slice(0, 4).map((comment) => (
              <EchoRow key={comment.id} comment={comment} now={now} />
            ))}
          </ul>
        )}
      </Panel>

      <div className="hidden lg:block">
        <Panel
          title="今日流量"
          className="overflow-visible!"
          action={
            traffic === null ? null : (
              <span className="text-xs tabular-nums text-muted-foreground">
                入站 {formatCount(traffic.overview.inboundVisits)} · 阅读{" "}
                {formatCount(traffic.overview.reads)}
              </span>
            )
          }
          bodyClassName="px-4 py-3.5 sm:px-5"
        >
          {traffic === null ? (
            <ReadFailed what="今日流量" />
          ) : (
            <HourlyTrafficChart points={traffic.series} />
          )}
        </Panel>
      </div>

      <Panel
        title="热门文章"
        action={
          <Link
            href="/posts"
            className="inline-flex items-center gap-1 text-xs text-muted-foreground transition-colors hover:text-foreground"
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
          <ol className="divide-y divide-border/40">
            {popular.map((article, index) => (
              <li key={article.id}>
                <Link
                  href={`/posts/${article.slug}`}
                  className="flex items-center gap-3 px-4 py-2.5 transition-colors hover:bg-muted/35 sm:px-5"
                >
                  <span
                    className={cn(
                      "w-4 shrink-0 text-xs font-semibold tabular-nums",
                      index < 2 ? "text-primary" : "text-muted-foreground/70",
                    )}
                  >
                    {index + 1}
                  </span>
                  <span className="min-w-0 flex-1 truncate text-[13px] text-foreground">
                    {article.title}
                  </span>
                  <span className="inline-flex shrink-0 items-center gap-1 text-xs tabular-nums text-muted-foreground">
                    <EyeIcon className="size-3" aria-hidden />
                    {formatCount(article.viewCount)}
                  </span>
                </Link>
              </li>
            ))}
          </ol>
        )}
      </Panel>

      {notices.ok ? (
        <NoticesPanel initial={notices.notices} initialItems={notices.noticeHtmlItems} />
      ) : (
        <section className="space-y-2">
          <h2 className="text-sm font-medium">公告和动态</h2>
          <p className="rounded-xl border border-dashed border-border/70 bg-card p-4 text-xs leading-relaxed text-muted-foreground">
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

  const [
    counts,
    monthly,
    popular,
    traffic,
    recent,
    echoes,
    commerce,
    notices,
    time,
    nav,
  ] = await Promise.all([
    getDashboardCounts().catch(() => null),
    getMonthlyWritingActivity(12).catch(() => null),
    getPopularArticles(5).catch(() => null),
    getTodayTraffic().catch(() => null),
    listRecentArticles(5).catch(() => null),
    listCommentsForModeration({ status: "all", limit: 6 }).catch(() => null),
    getCommerceSnapshot().catch(() => null),
    checkNotices().catch(
      (): NoticesFeed => ({
        ok: false,
        message: "读取项目动态失败。",
      }),
    ),
    getTimeContext().catch(() => FALLBACK_TIME_CONTEXT),
    visibleNav().catch(() => []),
  ]);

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
    <div className="mx-auto w-full min-w-0 max-w-6xl space-y-3 overflow-x-clip lg:space-y-3.5">
      <OverviewHeader
        time={time}
        now={now}
        weatherEnabled={weatherEnabled}
        displayName={displayName}
      />

      <KpiStrip counts={counts} traffic={traffic} />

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

      <div className="grid gap-3 lg:grid-cols-[minmax(0,1.65fr)_minmax(0,1fr)] lg:gap-3.5">
        <LeftColumn
          recent={recent}
          monthly={monthly}
          commerce={commerce}
          time={time}
          now={now}
        />
        <RightColumn
          echoes={echoes}
          traffic={traffic}
          popular={popular}
          notices={notices}
          now={now}
        />
      </div>
    </div>
  );
}

/** 路由层加载占位。形状与方案 A 概览一致，避免内容到位时大幅跳动。 */
export function OverviewV2Skeleton() {
  return (
    <div className="mx-auto w-full min-w-0 max-w-6xl space-y-3 overflow-x-clip lg:space-y-3.5">
      <div className="flex items-end justify-between gap-4">
        <div className="space-y-2">
          <Skeleton className="h-3 w-24 lg:hidden" />
          <Skeleton className="h-7 w-44" />
          <Skeleton className="h-3.5 w-36" />
        </div>
        <div className="flex gap-2">
          <Skeleton className="h-9 w-24 rounded-lg" />
          <Skeleton className="h-9 w-24 rounded-lg" />
        </div>
      </div>

      <div className="grid grid-cols-2 divide-x divide-y divide-border/40 overflow-hidden rounded-2xl border border-border/60 bg-card sm:grid-cols-3 lg:grid-cols-6 lg:divide-y-0">
        {[0, 1, 2, 3, 4, 5].map((slot) => (
          <div key={slot} className="px-4 py-4 sm:px-5">
            <Skeleton className="h-3 w-14" />
            <Skeleton className="mt-2.5 h-6 w-16" />
            <Skeleton className="mt-2 h-3 w-20" />
          </div>
        ))}
      </div>

      <div className="grid gap-3 lg:grid-cols-[minmax(0,1.65fr)_minmax(0,1fr)] lg:gap-3.5">
        <div className="space-y-3 lg:space-y-3.5">
          <Skeleton className="h-64 rounded-2xl" />
          <Skeleton className="hidden h-56 rounded-2xl lg:block" />
          <Skeleton className="h-56 rounded-2xl" />
        </div>
        <div className="space-y-3 lg:space-y-3.5">
          <Skeleton className="h-56 rounded-2xl" />
          <Skeleton className="hidden h-48 rounded-2xl lg:block" />
          <Skeleton className="h-44 rounded-2xl" />
        </div>
      </div>
    </div>
  );
}
