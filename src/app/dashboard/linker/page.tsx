import { ExternalLinkIcon } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { after } from "next/server";

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  getLinkerPageHrefs,
  listLinksForAdmin,
  runLinkerReachabilityIfDue,
} from "@/lib/linker/service";

export const metadata: Metadata = { title: "Linker" };

/**
 * Linker 的概览页 —— 这一片的家。
 *
 * ⚠️ **它读的是 `listLinksForAdmin()`，不是契约层。** 待审与失联的链接在契约层
 * 根本查不到（那两条集合带着公开可见性），而后台要看的就是全部 ——
 * 与随笔列表那一页同一条分工。
 *
 * ── 这一页回答的是什么 ──────────────────────────────────────────────────
 * 「现在有没有事情要我处理」。所以三块数字按那个顺序排：**待审**在最前
 * （那是唯一一件只有站主能做的事），然后是不可访问的，最后才是总数。
 */
export default async function LinkerOverviewPage() {
  /*
    ══════════════════════════════════════════════════════════════════════════
    ⚠️ 定期检测在**响应发出去之后**跑，不拖这一页
    ══════════════════════════════════════════════════════════════════════════
    调度器（`lib/scheduler.ts`）每五分钟会问一次，这一页也会问 —— 后者是**兜底**，
    保证调度器没起来时管理员开一次后台仍然能把它带起来（见 `lib/linker/schedule.ts`
    的文件头）。⚠️ **绝不能直接 await 它**：一轮检测要真的去连每一个过期的链接，
    即使有并发上限，几十条也意味着几十秒。

    `after()` 是 Next 给「响应发完之后还要做的事」的钩子：它在这次请求的生命周期内
    执行，所以不会被当成游离的异步任务掐掉，而**页面本身不必等它**。

    📌 没到点时它一次库都不多查（见 `linkerLinkTestIsDue`），所以这一次调用在
    绝大多数访问里是零代价的。
  */
  after(async () => {
    await runLinkerReachabilityIfDue();
  });

  const [links, paths] = await Promise.all([
    listLinksForAdmin(),
    getLinkerPageHrefs(),
  ]);

  const pending = links.filter((link) => link.reviewStatus === "pending");
  const offline = links.filter((link) => link.reachability === "offline");
  const visible = links.filter(
    (link) => link.isVisible && link.reviewStatus === "approved",
  );

  const cards = [
    {
      title: "待审核",
      value: pending.length,
      description: "前台提交、尚未处理的申请。",
      href: "/dashboard/linker/applications",
    },
    {
      title: "不可访问",
      value: offline.length,
      description: "最近一次探测未能连接的站点。",
      href: "/dashboard/linker/links",
    },
    {
      title: "前台可见",
      value: visible.length,
      description: "访客当前在友链页可见的条数。",
      href: "/dashboard/linker/links",
    },
  ];

  return (
    <div className="mx-auto w-full max-w-4xl space-y-8">
      <div>
        <h1 className="text-xl font-medium">Linker</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          在此配置 Linker 功能。
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        {cards.map((card) => (
          <Link key={card.title} href={card.href}>
            <Card className="h-full transition-colors hover:bg-muted/40">
              <CardHeader>
                <CardDescription>{card.title}</CardDescription>
                <CardTitle className="text-3xl tabular-nums">
                  {card.value}
                </CardTitle>
              </CardHeader>
              <CardContent>
                <p className="text-xs text-muted-foreground">
                  {card.description}
                </p>
              </CardContent>
            </Card>
          </Link>
        ))}
      </div>

      <Card>
        <CardHeader>
          <CardTitle>前台页面</CardTitle>
          <CardDescription>
            两页由「页面」中的页面记录承载，地址随页面设置。
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-2">
          {[
            { label: "友链页", path: paths.index },
            { label: "申请页", path: paths.apply },
          ].map((item) => (
            <div key={item.label} className="flex items-center gap-2 text-sm">
              <span className="w-20 shrink-0 text-muted-foreground">
                {item.label}
              </span>

              {item.path === null ? (
                <span className="text-xs text-muted-foreground">
                  尚未创建页面。
                </span>
              ) : (
                <>
                  <code className="rounded-md bg-muted px-2 py-0.5 text-xs">
                    {item.path}
                  </code>
                  <a
                    href={item.path}
                    target="_blank"
                    rel="noreferrer"
                    className="text-muted-foreground transition-colors hover:text-foreground"
                    aria-label={`在新标签页打开${item.label}`}
                  >
                    <ExternalLinkIcon className="size-3.5" />
                  </a>
                </>
              )}
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}
