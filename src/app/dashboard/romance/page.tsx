import {
  BookOpenIcon,
  FilmIcon,
  Gamepad2Icon,
  SettingsIcon,
  TvIcon,
  type LucideIcon,
} from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";

import { buttonVariants } from "@/components/ui/button";
import {
  ROMANCE_KIND_LABELS,
  ROMANCE_KIND_ORDER,
  type RomanceKind,
} from "@/components/site/romance-model";
import {
  fetchRomanceEntries,
  fetchRomanceStats,
} from "@/lib/actions/romance";
import { APP_NAMES } from "@/lib/apps";
import { listSettings } from "@/lib/services/settings";

export const metadata: Metadata = { title: APP_NAMES.romance };

const KIND_ICONS: Record<RomanceKind, LucideIcon> = {
  movie: FilmIcon,
  novel: BookOpenIcon,
  anime: TvIcon,
  game: Gamepad2Icon,
};

/**
 * 浪漫绮绘的控制台总览。
 *
 * 统计来自后台动作（各类型数量、推荐数、题材分布），列表只取一页用于「已发布与
 * 草稿」的分布；条数超过一页时该分布标注取数范围，避免把小样本说成全量。
 *
 * 页头给出几条去路：收录管理（增删改与发布）、页面设计与本 App 的设置。
 */
export default async function RomanceOverviewPage() {
  const [statsResult, listResult, settings] = await Promise.all([
    fetchRomanceStats({ in: "dashboard" }),
    fetchRomanceEntries({ in: "dashboard", limit: 100 }),
    listSettings(),
  ]);

  const enabled =
    settings.find((setting) => setting.key === "apps.romance.enabled")?.value ===
    true;

  const stats = statsResult.ok ? statsResult.data : null;
  const entries = listResult.ok ? listResult.data.items : [];
  const published = entries.filter((entry) => entry.published).length;
  const drafts = entries.length - published;
  const complete = stats !== null && entries.length >= stats.total;
  const maxGenreCount =
    stats === null ? 0 : Math.max(1, ...stats.genres.map((genre) => genre.count));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-semibold tracking-tight">
              {APP_NAMES.romance}
            </h1>
            <span className="rounded-md bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">
              {enabled ? "已启用" : "未启用"}
            </span>
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            影视、小说、动漫与游戏的收藏记录。公开地址为 /romance。
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Link
            href="/dashboard/romance/collection"
            className={buttonVariants({ variant: "outline", size: "sm" })}
          >
            收录管理
          </Link>
          <Link
            href="/dashboard/romance/settings"
            className={buttonVariants({ variant: "ghost", size: "sm" })}
          >
            <SettingsIcon aria-hidden className="size-3.5" data-icon="inline-start" />
            设置
          </Link>
        </div>
      </div>

      {enabled ? null : (
        <div className="rounded-xl bg-muted/40 p-3 text-xs leading-relaxed text-muted-foreground">
          浪漫绮绘当前未启用，前台不显示入口与书架。收录内容可先行维护，
          启用后生效。启用开关在
          <Link
            href="/dashboard/romance/settings"
            className="ml-1 font-medium text-foreground underline-offset-4 hover:underline"
          >
            浪漫绮绘设置
          </Link>
          中。
        </div>
      )}

      {stats === null ? (
        <p className="text-sm text-destructive" role="alert">
          统计读取失败：{statsResult.ok ? "未知原因" : statsResult.message}
        </p>
      ) : (
        <>
          <section aria-label="各类型收录数量">
            <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              {ROMANCE_KIND_ORDER.map((kind) => {
                const Icon = KIND_ICONS[kind];
                const count = stats.byKind[kind];
                const percentage =
                  stats.total === 0
                    ? 0
                    : Math.round((count / stats.total) * 100);

                return (
                  <div key={kind} className="rounded-xl border border-border bg-card p-4">
                    <div className="flex items-center justify-between gap-2">
                      <dt className="flex items-center gap-2 text-sm text-muted-foreground">
                        <Icon aria-hidden className="size-4" />
                        {ROMANCE_KIND_LABELS[kind]}
                      </dt>
                      <span className="text-xs tabular-nums text-muted-foreground">
                        {percentage}%
                      </span>
                    </div>
                    <dd className="mt-2 text-2xl font-semibold tabular-nums">
                      {count}
                    </dd>
                  </div>
                );
              })}
            </dl>
          </section>

          <section
            aria-label="收录概览"
            className="rounded-xl bg-card px-4 py-3"
          >
            <dl className="flex flex-wrap items-baseline gap-x-8 gap-y-2 text-sm">
              <div className="flex items-baseline gap-2">
                <dt className="text-muted-foreground">收录总数</dt>
                <dd className="text-base font-semibold tabular-nums">
                  {stats.total}
                </dd>
              </div>
              <div className="flex items-baseline gap-2">
                <dt className="text-muted-foreground">推荐</dt>
                <dd className="text-base font-semibold tabular-nums">
                  {stats.recommended}
                </dd>
              </div>
              <div className="flex items-baseline gap-2">
                <dt className="text-muted-foreground">题材</dt>
                <dd className="text-base font-semibold tabular-nums">
                  {stats.totalGenres}
                </dd>
              </div>
              {complete ? (
                <>
                  <div className="flex items-baseline gap-2">
                    <dt className="text-muted-foreground">已发布</dt>
                    <dd className="text-base font-semibold tabular-nums">
                      {published}
                    </dd>
                  </div>
                  <div className="flex items-baseline gap-2">
                    <dt className="text-muted-foreground">草稿</dt>
                    <dd className="text-base font-semibold tabular-nums">
                      {drafts}
                    </dd>
                  </div>
                </>
              ) : (
                <p className="text-xs text-muted-foreground">
                  发布状态按前 {entries.length} 条统计，未覆盖全部收录。
                </p>
              )}
            </dl>
          </section>

          {stats.genres.length === 0 ? null : (
            <section aria-label="题材分布" className="rounded-xl border border-border bg-card p-4">
              <h2 className="text-sm font-medium">题材分布</h2>
              <ul className="mt-3 space-y-2.5">
                {stats.genres.slice(0, 10).map((genre) => (
                  <li key={genre.name} className="flex items-center gap-3">
                    <span className="w-24 shrink-0 truncate text-xs text-muted-foreground">
                      {genre.name}
                    </span>
                    <span
                      aria-hidden
                      className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted"
                    >
                      <span
                        className="block h-full rounded-full bg-primary"
                        style={{ width: `${(genre.count / maxGenreCount) * 100}%` }}
                      />
                    </span>
                    <span className="w-8 shrink-0 text-right text-xs tabular-nums text-muted-foreground">
                      {genre.count}
                    </span>
                  </li>
                ))}
              </ul>
              {stats.genres.length > 10 ? (
                <p className="mt-3 text-xs text-muted-foreground">
                  另有 {stats.genres.length - 10} 个题材未列出。
                </p>
              ) : null}
            </section>
          )}

          {stats.total === 0 ? (
            <div className="rounded-xl bg-card px-6 py-12 text-center">
              <p className="text-sm text-muted-foreground">尚未收录内容。</p>
              <Link
                href="/dashboard/romance/collection"
                className={buttonVariants({
                  variant: "outline",
                  size: "sm",
                  className: "mt-4",
                })}
              >
                新增第一条记录
              </Link>
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}
