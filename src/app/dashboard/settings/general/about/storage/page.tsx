import {
  ArrowLeftIcon,
  BoxIcon,
  CpuIcon,
  DatabaseIcon,
  FolderOpenIcon,
  HardDriveIcon,
} from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";

import { Card, CardContent } from "@/components/ui/card";
import { redirectToLogin, requireEditor } from "@/lib/auth/guard";
import { formatBytes } from "@/lib/format";
import { getServerStorageBreakdown } from "@/lib/services/server-storage";

export const metadata: Metadata = {
  title: "存储空间 — 关于此服务器",
};

function pct(part: number, total: number): number {
  if (total <= 0 || part <= 0) return 0;
  return Math.min(100, (part / total) * 100);
}

export default async function ServerStoragePage() {
  await connection();
  const auth = await requireEditor();
  if (!auth.ok) redirectToLogin();

  const data = await getServerStorageBreakdown();

  const segments = [
    {
      id: "omini",
      label: "Omini Space 系统",
      description: "应用代码、构建产物与运行依赖。",
      bytes: data.ominiSystemBytes,
      barClass: "bg-primary",
      dotClass: "bg-primary",
      icon: BoxIcon,
    },
    {
      id: "uploads",
      label: "本地静态文件",
      description: `本地媒体与上传目录（${data.uploadsPath}）。`,
      bytes: data.localUploadsBytes,
      barClass: "bg-amber-500",
      dotClass: "bg-amber-500",
      icon: FolderOpenIcon,
    },
    {
      id: "database",
      label: "数据库",
      description: "PostgreSQL 当前实例数据、索引与日志占用。",
      bytes: data.databaseBytes,
      barClass: "bg-emerald-500",
      dotClass: "bg-emerald-500",
      icon: DatabaseIcon,
    },
    {
      id: "system",
      label: "系统数据",
      description: "宿主机操作系统、容器镜像、缓存与其他进程占用。",
      bytes: data.systemDataBytes,
      barClass: "bg-muted-foreground/45",
      dotClass: "bg-muted-foreground/45",
      icon: CpuIcon,
    },
  ] as const;

  return (
    <div className="mx-auto w-full max-w-3xl space-y-6">
      <div>
        <Link
          href="/dashboard/settings/general/about"
          className="group inline-flex items-center gap-1.5 text-xs text-muted-foreground transition-colors hover:text-foreground"
        >
          <ArrowLeftIcon
            className="size-3.5 transition-transform group-hover:-translate-x-0.5"
            aria-hidden
          />
          返回关于此服务器
        </Link>

        <h1 className="mt-3 text-2xl font-semibold tracking-tight">存储空间</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          服务器磁盘总容量与 Omini Space 各模块占用分布。
        </p>
      </div>

      {/* macOS 风格分段容量总览条 */}
      <Card>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <div className="flex items-center gap-2">
              <HardDriveIcon className="size-4 text-muted-foreground" aria-hidden />
              <span className="text-sm font-medium text-foreground">服务器磁盘</span>
            </div>
            <span className="text-xs tabular-nums text-muted-foreground">
              已使用 {formatBytes(data.usedBytes)} / {formatBytes(data.totalBytes)}
              （可用 {formatBytes(data.freeBytes)}）
            </span>
          </div>

          <div
            className="flex h-4 w-full overflow-hidden rounded-md bg-muted"
            role="img"
            aria-label={`服务器磁盘已使用 ${formatBytes(data.usedBytes)}，总计 ${formatBytes(data.totalBytes)}`}
          >
            {segments.map((seg) => {
              const width = pct(seg.bytes, data.totalBytes);
              if (width <= 0) return null;
              return (
                <div
                  key={seg.id}
                  title={`${seg.label}：${formatBytes(seg.bytes)}`}
                  style={{ width: `${Math.max(width, 0.6)}%` }}
                  className={`h-full border-r border-card/70 last:border-r-0 ${seg.barClass}`}
                />
              );
            })}
          </div>

          <ul className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-muted-foreground">
            {segments.map((seg) => (
              <li key={seg.id} className="inline-flex items-center gap-1.5">
                <span className={`size-2 rounded-full ${seg.dotClass}`} aria-hidden />
                <span>{seg.label}</span>
              </li>
            ))}
            <li className="inline-flex items-center gap-1.5">
              <span className="size-2 rounded-full bg-muted" aria-hidden />
              <span>可用空间</span>
            </li>
          </ul>
        </CardContent>
      </Card>

      {/* 分类明细列表 */}
      <Card>
        <CardContent className="p-0">
          <ul className="divide-y divide-border">
            {segments.map((seg) => {
              const Icon = seg.icon;
              const ratio = pct(seg.bytes, data.totalBytes);
              return (
                <li
                  key={seg.id}
                  className="flex items-center justify-between gap-4 px-5 py-3.5"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <span
                      aria-hidden
                      className="grid size-8 shrink-0 place-items-center rounded-lg bg-muted text-foreground"
                    >
                      <Icon className="size-4" />
                    </span>
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-foreground">
                        {seg.label}
                      </p>
                      <p className="mt-0.5 truncate text-xs text-muted-foreground">
                        {seg.description}
                      </p>
                    </div>
                  </div>
                  <div className="shrink-0 text-right tabular-nums">
                    <p className="text-sm font-medium text-foreground">
                      {formatBytes(seg.bytes)}
                    </p>
                    <p className="text-[11px] text-muted-foreground">
                      {ratio.toFixed(1)}%
                    </p>
                  </div>
                </li>
              );
            })}
          </ul>
        </CardContent>
      </Card>

      <p className="text-xs leading-relaxed text-muted-foreground">
        注：「系统数据」为磁盘总已用空间扣除 Omini Space 系统、本地静态文件与数据库后的差值；容器化部署时总容量反映挂载卷所在分区的实际容量。
      </p>
    </div>
  );
}
