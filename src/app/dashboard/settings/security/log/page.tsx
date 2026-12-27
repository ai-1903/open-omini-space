import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { EventMetadataCell } from "@/components/dashboard/event-metadata-cell";
import { FilterTab } from "@/components/dashboard/filter-tab";
import { IdentityPager } from "@/components/dashboard/identity-pager";
import { SegmentedLinkTabs } from "@/components/ui/segmented-picker";
import { redirectToLogin, requireEditor } from "@/lib/auth/guard";
import { IDENTITY_NAME } from "@/lib/brand";
import { IS_INSIDER } from "@/lib/channel";
import {
  PAGE_SIZE,
  listSystemEvents,
  type SystemEventKind,
} from "@/lib/security/log";
import {
  actorLabel,
  isLogLevel,
  levelClassOf,
  levelLabelOf,
  showsActorColumn,
  type LogChannel,
  type LogLevel,
} from "@/lib/logs/levels";
import { LOG_PAGE_SIZE, listLogs } from "@/lib/logs/read";
import { getTimeContext } from "@/lib/site-settings";
import { formatDateTime } from "@/lib/time";
import { cn } from "@/lib/utils";

export const metadata: Metadata = { title: "系统日志" };

/** 这一页的路由。筛选与翻页都以它为底，改路由只要改这一处。 */
const BASE_PATH = "/dashboard/settings/security/log";

/*
  顶部的一排 Tab：三种日志，一条路由。

  三者是不同的数据（行为日志读 `security_events`，另外两种读 `system_logs` 的两个
  通道），但界面骨架相同：筛选条、表格、翻页。拆成三条路由要让整套骨架抄三遍，
  而抄错的代价是某一页的筛选或翻页悄悄失灵。

  用链接而不是面板内的状态切换：`?view=` 是一次真正的导航 —— 地址可分享、可被别处
  链接、前进后退都对，只是不换页面。

  默认档不写查询参数（`/dashboard/settings/security/log` 就是行为日志），
  所以改版之前存在的链接照旧能打开。

  侧栏的入口叫「系统日志」，是族名（`settings/registry.ts` 里 `security` 组
  下的 `log` 一节）；页面里再分三种。「行为日志」读 `security_events`，是安全审计
  之外唯一能看全部行为的地方。
*/
const LOG_VIEWS = [
  { id: "behavior", label: "行为日志" },
  { id: "system", label: "系统日志" },
  { id: "operation", label: "操作日志" },
  { id: "ui", label: "UI 日志" },
] as const;

type LogViewId = (typeof LOG_VIEWS)[number]["id"];

function isLogView(value: string | undefined): value is LogViewId {
  return (
    value === "behavior" ||
    value === "system" ||
    value === "operation" ||
    value === "ui"
  );
}

/*
  前台日志档只在正式版之外出现。

  前台日志是内测的东西（管理员 2026-09-20：内测需要额外记录前台日志），而写入路径
  尚未落地，见任务 C3。所以正式版里该档是一条永远空着的 Tab，而「点进去是空的入口」
  不该占着位置，与 app-shell.ts 里的判据同源。

  此处是运行时过滤而不是构建期剔除。之所以可以，是因为藏起来的是「一条通道的入口」
  而不是一整个功能面：正式版仍然需要 system 与 operation 两条，三者共用同一个页面
  组件，把整页剔掉不成立。
*/
const VISIBLE_LOG_VIEWS = LOG_VIEWS.filter(
  (view) => view.id !== "ui" || IS_INSIDER,
);

/** 某一档 Tab 的地址。行为日志不写查询参数，理由见上。 */
function viewHref(id: LogViewId): string {
  return id === "behavior" ? BASE_PATH : `${BASE_PATH}?view=${id}`;
}

const VIEW_HEADINGS: Record<LogViewId, { title: string; description: string }> = {
  behavior: {
    title: "行为日志",
    description: `全部安全事件：人机验证、风险评分、评论防护、登录与注册。${IDENTITY_NAME}自身产生的事件亦包含在内，另有页面单独筛选此类事件。`,
  },
  system: {
    title: "系统日志",
    description:
      "站点运行时发生的事：定时任务失败、启动期校验失败、外部依赖不可用。",
  },
  operation: {
    title: "操作日志",
    description: "管理员在后台做过的写操作：建号、改资料、改设置。",
  },
  ui: {
    title: "UI 日志",
    description: "访客浏览器里发生的事：脚本报错、资源加载失败、未被处理的异常。",
  },
};

/*
  按性质筛选。三个取值来自 `event-types.ts` 里 `kind` 的定义：

    negative  异常行为。扣分，参与风险评分。
    neutral   事实记录。不扣分，只是「这件事发生过」。
    positive  正向行为。目前不参与加分。

  ⚠️ 不在这里按**事件类型**筛（那是身份中心那个审计页的做法）：全库登记了五十多种
  类型，摊成一排标签会有五十多个，扫起来比不筛还慢。要看某一种，`?type=` 那条路
  在服务层是通的，缺的只是一个合适的控件 —— 等有人真的需要再说。
*/
const KIND_FILTERS: { value: SystemEventKind | undefined; label: string }[] = [
  { value: undefined, label: "全部" },
  { value: "negative", label: "异常" },
  { value: "neutral", label: "记录" },
  { value: "positive", label: "正向" },
];

function isKind(value: string | undefined): value is SystemEventKind {
  return value === "negative" || value === "neutral" || value === "positive";
}

/**
 * 系统日志 —— 安全线记下的全部行为。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它与身份中心那个「审计日志」是两个页面，不是一件事的两种看法
 * ══════════════════════════════════════════════════════════════════════════
 * 两者看的是同一张表 `security_events`，但范围与读者不同：
 *
 *   身份中心的审计日志（`/dashboard/identity/security/audit`）
 *     固定只有 `identity.` 那些事件。读者是在排查「统一身份中心做了什么」。
 *
 *   这一页
 *     全表。人机验证、风险评分、评论防护、登录与注册那些**不属于身份中心**的
 *     行为也在里面。读者是在处理「有人在刷评论 / 被验证码挡住 / 分数掉了」，
 *     而那件事与「用户」「评论」两页的运营工作是连着的。
 *
 * 📌 **不合并的理由是读者不同，而不是历史包袱。** 身份中心那一页的筛选条按事件类型
 * 摊开（十几种，扫得过来），这一页按性质筛（五十多种类型摊开会比不筛还慢）。
 * 把两者塞进一页，那个筛选条就得同时服务两种扫法。
 *
 * ⚠️ **取数只有一条路**（`lib/security/log.ts` → `services/security-events.ts`）。
 * 两页的 where 一旦不一致，症状是「同一段时间里两页的总数对不上」，而两页看起来
 * 都在正常工作。
 */
export default async function LogPage(
  props: PageProps<"/dashboard/settings/security/log">,
) {
  const auth = await requireEditor();
  if (!auth.ok) redirectToLogin();

  const params = await props.searchParams;

  const requestedKind =
    typeof params.kind === "string" ? params.kind : undefined;
  /*
    ⚠️ 只接受登记过的三个取值。地址栏上写别的，退回「全部」而不是查出一个空列表 ——
    空列表看起来像「该时段什么都没发生」，实际只是筛错了。
  */
  const kind = isKind(requestedKind) ? requestedKind : undefined;

  const requestedPage =
    typeof params.page === "string" ? Number(params.page) : 1;
  const page =
    Number.isFinite(requestedPage) && requestedPage >= 1
      ? Math.trunc(requestedPage)
      : 1;

  const requestedView =
    typeof params.view === "string" ? params.view : undefined;
  const view: LogViewId = isLogView(requestedView) ? requestedView : "behavior";

  /*
    正式版里前台日志档不存在，直接访问对应地址也不通。

    标签藏起来了，而地址是猜得到的：只藏标签等于「知道地址的人照样看得见」，
    与 FeedBack 所在地址空间的处理是同一条判据。
  */
  if (view === "ui" && !IS_INSIDER) notFound();
  const heading = VIEW_HEADINGS[view];

  /*
    系统日志与操作日志走另一条取数。

    分成两个 return，而不是在一个 return 里分支：行为日志的骨架因而逐字保持原样，
    列与筛选都已经过验收。
  */
  if (view !== "behavior") {
    return (
      <div className="w-full max-w-5xl space-y-6">
        <LogTabs current={view} />

        <header>
          <h1 className="text-2xl font-semibold tracking-tight">
            {heading.title}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {heading.description}
          </p>
        </header>

        <SystemLogSection channel={view} params={params} />
      </div>
    );
  }

  const [{ items, total }, time] = await Promise.all([
    listSystemEvents({ page, kind }),
    getTimeContext(),
  ]);

  // 翻页要带上当前筛选，否则翻到第二页会突然看到全部性质。
  const query: Record<string, string> = kind ? { kind } : {};

  return (
    <div className="w-full max-w-5xl space-y-6">
      <LogTabs current={view} />

      <header>
        <h1 className="text-2xl font-semibold tracking-tight">
          {heading.title}
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          {heading.description}
        </p>
      </header>

      <nav className="flex flex-wrap gap-1" aria-label="按性质筛选">
        {KIND_FILTERS.map((entry) => (
          <FilterTab
            key={entry.value ?? "all"}
            href={
              entry.value
                ? `${BASE_PATH}?kind=${encodeURIComponent(entry.value)}`
                : BASE_PATH
            }
            active={kind === entry.value}
            label={entry.label}
          />
        ))}
      </nav>

      {items.length === 0 ? (
        <p className="rounded-xl bg-card p-6 text-sm text-muted-foreground">
          {kind
            ? "此类型尚无事件。"
            : "还没有任何行为日志。站内发生需要记录的行为后，此处将出现记录。"}
        </p>
      ) : (
        <div className="overflow-x-auto rounded-xl bg-card">
          <table className="w-full text-sm">
            <thead className="border-b border-border bg-muted/40 text-left text-xs text-muted-foreground">
              <tr>
                <th className="px-3 py-2 font-medium">时间</th>
                <th className="px-3 py-2 font-medium">事件</th>
                <th className="px-3 py-2 font-medium">性质</th>
                <th className="px-3 py-2 font-medium">用户</th>
                <th className="px-3 py-2 font-medium">网段</th>
                <th className="px-3 py-2 font-medium">详情</th>
              </tr>
            </thead>

            <tbody>
              {items.map((event) => (
                <tr
                  key={event.id}
                  className="border-b border-border last:border-0"
                >
                  <td className="px-3 py-2 align-top text-muted-foreground tabular-nums">
                    {formatDateTime(event.occurredAt, time)}
                  </td>

                  <td className="px-3 py-2 align-top">
                    {event.label}
                    <span className="mt-0.5 block font-mono text-[11px] text-muted-foreground">
                      {event.type}
                    </span>
                    {/* 功能入口是选填的，没有就不占一行。 */}
                    {event.feature ? (
                      <span className="block font-mono text-[11px] text-muted-foreground/70">
                        {event.feature}
                      </span>
                    ) : null}
                  </td>

                  {/*
                    性质这一列用的是与筛选条同一套词（异常 / 记录 / 正向），不是
                    库里那个英文取值 —— 一页日志里混着两种语言，读起来要先翻译一次。
                  */}
                  <td className="px-3 py-2 align-top text-muted-foreground">
                    {KIND_FILTERS.find((entry) => entry.value === event.kind)
                      ?.label ?? event.kind}
                  </td>

                  <td className="px-3 py-2 align-top">
                    {event.userId ? (
                      <span className="text-xs text-muted-foreground">
                        {event.userId.slice(0, 8)}
                      </span>
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </td>

                  <td className="px-3 py-2 align-top font-mono text-xs text-muted-foreground">
                    {event.ipBucket ?? "—"}
                  </td>

                  <td className="px-3 py-2 align-top">
                    <EventMetadataCell metadata={event.metadata} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <IdentityPager
        basePath={BASE_PATH}
        query={query}
        page={page}
        pageSize={PAGE_SIZE}
        total={total}
      />
    </div>
  );
}

/**
 * 顶部的 Tab 条。两个 return 共用。
 *
 * 用共享的分段选择器（链接形态）而不是 Base UI 的 Tabs：三种日志是一次真实导航
 * （`?view=`），链接语义、等宽与键盘行为已由共享组件统一收口，与推流优化、
 * 法律文稿、评论/文章/瞬息列表的视图切换同形。
 */
function LogTabs({ current }: { current: LogViewId }) {
  return (
    <SegmentedLinkTabs
      ariaLabel="日志类型"
      minSegmentWidth="5.5rem"
      /*
        内测版有四个档位，窄屏等分压缩会截断标签；按内容取宽并横向滚动，
        与外层设置的移动端分段规则一致。
      */
      scrollable
      items={VISIBLE_LOG_VIEWS.map((view) => ({
        href: viewHref(view.id),
        label: view.label,
        active: view.id === current,
      }))}
    />
  );
}

/*
  系统日志与操作日志的筛选。

  顺序按严重程度从高到低：翻运维日志的人先看错误，而「全部」放最前面是因为多数
  时候先要的是全貌。
*/
const LEVEL_FILTERS: { value: LogLevel | undefined; label: string }[] = [
  { value: undefined, label: "全部" },
  { value: "error", label: "错误" },
  { value: "warning", label: "警告" },
  { value: "success", label: "成功" },
  { value: "info", label: "一般" },
];

const EMPTY_TEXT: Record<LogChannel, string> = {
  system: "还没有系统日志。站点运行中出现需要记录的事件后，此处将出现记录。",
  operation: "还没有操作日志。管理员在后台做出改动后，此处将出现记录。",
  ui: "尚无 UI 日志。访客浏览器里出现报错后，此处将出现记录。",
};

/**
 * 系统日志与操作日志的表格。两种日志共用一处。
 *
 * 通道不同，而列、筛选、翻页逐字相同。写成两份的话，改一处列宽要记得改另一处，
 * 而漏改的表现是两页长得不一样，看起来像故意的。
 */
async function SystemLogSection({
  channel,
  params,
}: {
  channel: LogChannel;
  params: Record<string, string | string[] | undefined>;
}) {
  const requestedLevel =
    typeof params.level === "string" ? params.level : undefined;
  /*
    只接受登记过的四个取值。地址栏上写别的，退回「全部」而不是查出一个空列表 ——
    空列表看起来像「该时段什么都没发生」，实际只是筛错了。
  */
  const level =
    requestedLevel !== undefined && isLogLevel(requestedLevel)
      ? requestedLevel
      : undefined;

  const requestedPage =
    typeof params.page === "string" ? Number(params.page) : 1;
  const page =
    Number.isFinite(requestedPage) && requestedPage >= 1
      ? Math.trunc(requestedPage)
      : 1;

  const [{ items, total }, time] = await Promise.all([
    listLogs({ channel, level, page, pageSize: LOG_PAGE_SIZE }),
    getTimeContext(),
  ]);

  // 翻页要带上当前档与筛选，否则翻到第二页会掉回另一档的全部。
  const query: Record<string, string> = { view: channel };
  if (level) query.level = level;

  /* 导出带上所在的档与筛选：不带的话，下载到的包与界面上看到的不一致。 */
  const exportHref = `${BASE_PATH}/export?${new URLSearchParams(query).toString()}`;

  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <nav className="flex flex-wrap gap-1" aria-label="按性质筛选">
          {LEVEL_FILTERS.map((entry) => {
            const search = new URLSearchParams({ view: channel });
            if (entry.value) search.set("level", entry.value);

            return (
              <FilterTab
                key={entry.value ?? "all"}
                href={`${BASE_PATH}?${search.toString()}`}
                active={level === entry.value}
                label={entry.label}
              />
            );
          })}
        </nav>

        {/*
          导出是一个普通的 <a>，不是按钮加一次 fetch —— 见那个路由的文件头：
          下载该由浏览器自己的下载管理器处理。
        */}
        <a
          href={exportHref}
          className="ml-auto shrink-0 rounded-md border border-border/70 px-2.5 py-1 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
        >
          导出为 JSON
        </a>
      </div>

      {items.length === 0 ? (
        <p className="rounded-xl bg-card p-6 text-sm text-muted-foreground">
          {level ? "此类型尚无日志。" : EMPTY_TEXT[channel]}
        </p>
      ) : (
        <div className="overflow-x-auto rounded-xl bg-card">
          <table className="w-full text-sm">
            <thead className="border-b border-border bg-muted/40 text-left text-xs text-muted-foreground">
              <tr>
                <th className="px-3 py-2 font-medium">时间</th>
                {/*
                  操作日志多一列「操作者」。这一列是操作通道存在的理由 ——
                  「后台做过什么」里最要紧的一半是「谁做的」，而 system_logs 的
                  actorId 在此之前只写不显示。系统与 UI 两档无操作者（恒为 NULL），
                  所以那两档不渲染该列，免得整列都是破折号。

                  判据走列取舍函数（见 lib/logs/levels.ts）：表头与单元格共用同一判断，
                  两处不会各自漂移；探针按块比这两处的渲染，不数函数名出现几次。
                */}
                {showsActorColumn(channel) ? (
                  <th className="px-3 py-2 font-medium">操作者</th>
                ) : null}
                <th className="px-3 py-2 font-medium">事件</th>
                <th className="px-3 py-2 font-medium">性质</th>
                <th className="px-3 py-2 font-medium">详情</th>
              </tr>
            </thead>

            <tbody>
              {items.map((row) => (
                <tr
                  key={row.id}
                  className="border-b border-border last:border-0"
                >
                  <td className="px-3 py-2 align-top text-muted-foreground tabular-nums">
                    {formatDateTime(row.occurredAt, time)}
                  </td>

                  {showsActorColumn(channel) ? (
                    <td className="px-3 py-2 align-top text-xs text-muted-foreground">
                      {actorLabel(row.actorId)}
                    </td>
                  ) : null}

                  <td className="px-3 py-2 align-top">
                    {row.message}
                    {/*
                      标识另起一行小字：给人读的摘要在上面，筛选与聚合认的标识在
                      下面。两者都要，但权重不同。
                    */}
                    <span className="mt-0.5 block font-mono text-[11px] text-muted-foreground">
                      {row.event}
                    </span>
                  </td>

                  {/*
                    空心胶囊：描边加文字色，底色透明。颜色档位取自
                    `lib/logs/levels.ts`，与筛选条是同一份定义。
                  */}
                  <td className="px-3 py-2 align-top">
                    <span
                      className={cn(
                        "inline-flex items-center rounded-full border px-2 py-0.5 text-xs whitespace-nowrap",
                        levelClassOf(row.level),
                      )}
                    >
                      {levelLabelOf(row.level)}
                    </span>
                  </td>

                  <td className="px-3 py-2 align-top">
                    <EventMetadataCell metadata={row.detail} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <IdentityPager
        basePath={BASE_PATH}
        query={query}
        page={page}
        pageSize={LOG_PAGE_SIZE}
        total={total}
      />
    </>
  );
}
