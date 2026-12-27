import type { Metadata } from "next";
import Link from "next/link";

import { EventMetadataCell } from "@/components/dashboard/event-metadata-cell";
import { FilterTab } from "@/components/dashboard/filter-tab";
import { IdentityPager } from "@/components/dashboard/identity-pager";
import { Button } from "@/components/ui/button";
import { redirectToLogin, requireEditor } from "@/lib/auth/guard";
import { IDENTITY_NAME } from "@/lib/brand";
import {
  isIdentityEventType,
  listIdentityEvents,
} from "@/lib/identity/console/audit";
import { EVENT_TYPES } from "@/lib/security/event-types";
import { getTimeContext } from "@/lib/site-settings";
import { formatDateTime } from "@/lib/time";

export const metadata: Metadata = { title: `审计日志 · ${IDENTITY_NAME}` };

const PAGE_SIZE = 50;

/** 这一页只显示 `identity.*` —— 全量的行为日志是另一件事（见 `console/audit.ts`）。 */
const IDENTITY_TYPES = EVENT_TYPES.filter((type) =>
  type.id.startsWith("identity."),
);

/**
 * 审计日志 —— 身份中心发生过的事。
 *
 * 本页与「设置 - 隐私与安全性 - 系统日志」的分工：
 * 两张页面看的是同一张表 `security_events`，取数也走同一条路
 * （`services/security-events.ts`）。区别只在范围与读者：
 *
 *   这一页    固定只有 `identity.` 那些事件 —— 读者是在排查「统一身份中心做了什么」。
 *   那一页    全表 —— 人机验证、风险评分、评论防护那些也在里面，读者在处理
 *             「有人在刷评论 / 被验证码挡住 / 分数掉了」。
 *
 * ⚠️ **不是「一页是全的、另一页是它的子集」。** 这一页的筛选条按事件类型摊开
 * （十几种，扫得过来），那一页按性质筛（五十多种类型摊开会比不筛还慢）。合并的话，
 * 那个筛选条得同时服务两种扫法。
 *
 * 📌 2026-09-15 之前，这里写着「评论与验证码那些行为日志仍然没有界面」—— 那一页
 * 做出来之后那句话不再成立，页头的说明已改成指向它。
 *
 * ── 事件类型清单从注册表来，不是手抄的 ──────────────────────────────────
 * 筛选条上每一项都是 `EVENT_TYPES` 里登记过的类型。手抄一份的话，`event-types.ts`
 * 里加了新事件而这里没跟上，症状是「那条日志怎么都筛不出来」—— 而它看起来像查询坏了。
 *
 * ⚠️ 反过来说：**没登记的类型的日志根本不会存在**（`recordEvent` 认不出就拒绝写入）。
 * 所以「筛不出来」与「没发生过」在这张表上是同一件事，这与别处不一样。
 */
export default async function IdentityAuditPage(
  props: PageProps<"/dashboard/identity/security/audit">,
) {
  const auth = await requireEditor();
  if (!auth.ok) redirectToLogin();

  const params = await props.searchParams;

  const requestedType =
    typeof params.type === "string" ? params.type : undefined;
  // 只接受登记过的类型。地址栏上写一个别的，退回「全部」而不是查出一个空列表 ——
  // 空列表看起来像「这段时间什么都没发生」，而实际上只是筛错了。
  const type =
    requestedType && isIdentityEventType(requestedType)
      ? requestedType
      : undefined;

  const requestedPage = typeof params.page === "string" ? Number(params.page) : 1;
  const page =
    Number.isFinite(requestedPage) && requestedPage >= 1
      ? Math.trunc(requestedPage)
      : 1;

  const [{ items, total }, time] = await Promise.all([
    listIdentityEvents({ page, pageSize: PAGE_SIZE, type }),
    getTimeContext(),
  ]);

  // 翻页与导出都要带上当前的筛选，否则翻到第二页会突然看到全部类型。
  const query: Record<string, string> = type ? { type } : {};

  return (
    <div className="w-full max-w-5xl space-y-6">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">审计日志</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {IDENTITY_NAME}产生的事件，仅含{" "}
            <code className="font-mono text-xs">identity.*</code>{" "}
            类型。人机验证、风险评分与评论防护事件见：
            <Link
              href="/dashboard/settings/security/log"
              className="ml-1 underline underline-offset-2"
            >
              设置 → 隐私与安全性 → 行为日志
            </Link>
            。
          </p>
        </div>

        <Button
          size="sm"
          variant="outline"
          nativeButton={false}
          render={
            // 真链接而不是按钮：这是一次下载，浏览器该自己处理它 ——
            // 走 fetch 再拼 Blob 的话，文件名与「另存为」都得在 JS 里再造一遍。
            <a href={`/dashboard/identity/security/audit/export${type ? `?type=${encodeURIComponent(type)}` : ""}`}>
              导出 JSON
            </a>
          }
        />
      </header>

      <nav className="flex flex-wrap gap-1" aria-label="按事件类型筛选">
        <FilterTab
          href="/dashboard/identity/security/audit"
          active={type === undefined}
          label="全部"
        />
        {IDENTITY_TYPES.map((entry) => (
          <FilterTab
            key={entry.id}
            href={`/dashboard/identity/security/audit?type=${encodeURIComponent(entry.id)}`}
            active={type === entry.id}
            label={entry.label}
          />
        ))}
      </nav>

      {items.length === 0 ? (
        <p className="rounded-xl border border-dashed border-border/70 bg-card p-6 text-sm text-muted-foreground">
          {type
            ? "此类型尚无事件。"
            : `还没有任何身份事件。${IDENTITY_NAME}开始使用后，此处将出现记录。`}
        </p>
      ) : (
        <div className="bg-card overflow-x-auto rounded-xl border border-border/70">
          <table className="w-full text-sm">
            <thead className="border-b border-border/60 bg-muted/40 text-left text-xs text-muted-foreground">
              <tr>
                <th className="px-3 py-2 font-medium">时间</th>
                <th className="px-3 py-2 font-medium">事件</th>
                <th className="px-3 py-2 font-medium">用户</th>
                <th className="px-3 py-2 font-medium">网段</th>
                <th className="px-3 py-2 font-medium">详情</th>
              </tr>
            </thead>

            <tbody>
              {items.map((event) => (
                <tr
                  key={event.id}
                  className="border-b border-border/40 last:border-0"
                >
                  <td className="px-3 py-2 align-top text-muted-foreground tabular-nums">
                    {formatDateTime(event.occurredAt, time)}
                  </td>

                  <td className="px-3 py-2 align-top">
                    {event.label}
                    <span className="mt-0.5 block font-mono text-[11px] text-muted-foreground">
                      {event.type}
                    </span>
                  </td>

                  {/*
                    这里显示的是 uuid 的前 8 位，而不是名字。
                    `IdentityEvent` 刻意不带 userLabel —— 一页五十条事件去目录里逐个
                    取人，是五十次查询，而这个列表的用途是**追时间线**，不是认人。
                    要认人，uuid 前 8 位够把它与「会话与设备」那一页对上。
                  */}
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
        basePath="/dashboard/identity/security/audit"
        query={query}
        page={page}
        pageSize={PAGE_SIZE}
        total={total}
      />
    </div>
  );
}

/*
  `FilterTab` 与 `EventMetadataCell` 原先是这个文件里的两个局部组件，2026-09-15 挪到了
  `components/dashboard/` —— 「设置 - 隐私与安全性」那一页也要用，而两页各写一份的话，
  改了一处另一处不会跟着变（分页组件那段注释说的就是这件事）。
*/
