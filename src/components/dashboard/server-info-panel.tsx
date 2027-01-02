import { ChevronRightIcon, HardDriveIcon } from "lucide-react";
import Link from "next/link";
import { connection } from "next/server";

import {
  InfoGroup,
  InfoRow,
  StatusDot,
} from "@/components/dashboard/info-list";
import { formatBytes, formatDuration } from "@/lib/format";
import { getServerInfo, type DatabaseInfo } from "@/lib/services/server-info";
import { getSiteConfig, getTimeContext } from "@/lib/site-settings";
import { formatDateTime } from "@/lib/time";

/**
 * 「通用 → 关于此服务器」。
 *
 * 一页只读的观测值：这台机器现在跑的是什么。没有任何输入框，也不连保存按钮 —— 它
 * 回答的不是「站主希望它是什么样」，而是「它现在是什么样」，所以这里没有设置项。
 *
 * `connection()` 让这棵子树退出静态生成，查询因此按请求执行。这与 `db-status.tsx`
 * 是同一个理由：`next build` 的构建机没有数据库，也不该需要一个 —— 一旦这个面板
 * 被预渲染，构建就会变成必须以数据库可达为前提。
 *
 * 服务端组件，没有 `"use client"`：整页都是渲染一次就完的静态文本，交给客户端是
 * 白白多一份需要用 `useEffect` 再取一遍的数据。
 */
export async function ServerInfoPanel() {
  await connection();

  const [info, config, time] = await Promise.all([
    getServerInfo(),
    getSiteConfig(),
    getTimeContext(),
  ]);

  return (
    <div className="space-y-6">
      <Link
        href="/dashboard/settings/general/about/storage"
        className="group flex items-center justify-between gap-4 rounded-xl border border-border bg-card p-4 shadow-[0_1px_2px_oklch(0_0_0/3%)] transition-colors hover:border-foreground/20 hover:bg-muted/30 dark:shadow-none"
      >
        <div className="flex min-w-0 items-center gap-3">
          <span
            aria-hidden
            className="grid size-9 shrink-0 place-items-center rounded-lg bg-muted text-foreground"
          >
            <HardDriveIcon className="size-4" />
          </span>
          <div className="min-w-0">
            <p className="text-sm font-medium text-foreground">存储空间</p>
            <p className="mt-0.5 text-xs text-muted-foreground">
              查看服务器总空间、Omini Space 系统、本地静态文件、数据库与系统数据占用分布。
            </p>
          </div>
        </div>
        <ChevronRightIcon
          aria-hidden
          className="size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5"
        />
      </Link>

      <InfoGroup title="运行时">
        <InfoRow label="应用版本">
          {info.runtime.app}
        </InfoRow>
        <InfoRow label="Node.js">
          {info.runtime.node}
        </InfoRow>
        <InfoRow label="Next.js">
          {info.runtime.next}
        </InfoRow>
        <InfoRow label="React">
          {info.runtime.react}
        </InfoRow>
        <InfoRow label="进程启动于">
          {formatDateTime(info.runtime.startedAt, time)}
        </InfoRow>
        <InfoRow label="已运行">{formatDuration(info.runtime.uptimeSeconds)}</InfoRow>
        <InfoRow label="内存占用">
          {formatBytes(info.runtime.memory.rss)} 常驻 ·{" "}
          {formatBytes(info.runtime.memory.heapUsed)} /{" "}
          {formatBytes(info.runtime.memory.heapTotal)} 堆
        </InfoRow>
      </InfoGroup>

      <InfoGroup title="操作系统与硬件">
        <InfoRow label="发行版">{info.system.distro}</InfoRow>
        <InfoRow label="平台">
          {info.system.platform}
        </InfoRow>
        <InfoRow label="内核">
          {info.system.kernel}
        </InfoRow>
        <InfoRow label="CPU">{info.system.cpuModel}</InfoRow>
        <InfoRow label="核心数">{info.system.cpuCount} 个逻辑核心</InfoRow>
        <InfoRow label="总内存">{formatBytes(info.system.totalMemory)}</InfoRow>
      </InfoGroup>

      <InfoGroup title="数据库">
        <InfoRow label="状态">
          <DatabaseStatus database={info.database} />
        </InfoRow>

        {info.database.kind === "connected" ? (
          <>
            <InfoRow label="版本">
              {info.database.version}
            </InfoRow>
            <InfoRow label="数据库大小">
              {formatBytes(info.database.sizeBytes)}
            </InfoRow>
            <InfoRow label="迁移记录">
              {info.database.migrations
                ? `${info.database.migrations.count} 条，最近一次 ${
                    info.database.migrations.lastAt
                      ? formatDateTime(info.database.migrations.lastAt, time)
                      : "时间未知"
                  }`
                : "尚未执行过迁移。"}
            </InfoRow>
          </>
        ) : null}
      </InfoGroup>

      <InfoGroup title="构建与时区">
        <InfoRow label="站点地址">
          {config.url}
        </InfoRow>
        <InfoRow label="时区">
          {info.time.timezone}
        </InfoRow>
        <InfoRow label="服务器时间">
          {formatDateTime(info.time.now, time)}
        </InfoRow>
      </InfoGroup>

      {/*
        两处需要说明的口径。不加这两句的话，读者会按字面理解一个并不成立的数字 ——
        例如把宿主机的内存当成容器配额。
      */}
      <div className="space-y-2 text-xs leading-relaxed text-muted-foreground">
        <p>注：容器化部署时，核心数与总内存为宿主机数值，非容器配额。</p>
        <p>注：「已运行」为应用进程的存活时长。</p>
      </div>
    </div>
  );
}

/**
 * 数据库状态那一行。
 *
 * 离线时把错误原文放在旁边，而不是只说一句「连接失败」—— 这个面板是排障时打开的，
 * 「connection refused」「password authentication failed」指向的是完全不同的处理。
 */
function DatabaseStatus({ database }: { database: DatabaseInfo }) {
  if (database.kind === "offline") {
    return (
      <span className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
        <span className="inline-flex items-center gap-1.5">
          <StatusDot tone="off" />
          无法连接
        </span>
        <span className="font-mono text-xs text-muted-foreground">
          {database.message}
        </span>
      </span>
    );
  }

  return (
    <span className="inline-flex items-center gap-1.5">
      <StatusDot tone={database.migrations ? "ok" : "warn"} />
      {database.migrations ? "已连接" : "已连接，但尚未建表"}
    </span>
  );
}
