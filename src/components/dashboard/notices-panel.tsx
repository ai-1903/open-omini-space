"use client";

import { BellIcon, RefreshCwIcon } from "lucide-react";
import * as React from "react";

import { CloudHtmlFrame } from "@/components/dashboard/cloud-html-frame";
import { CompactMarkdown } from "@/components/dashboard/compact-markdown";
import { NoticeAttachments, NoticeMoreLink } from "@/components/dashboard/notice-extras";
import { useModal } from "@/components/feedback/modal";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { refreshNoticesAction } from "@/lib/actions/notices";
import type { CommunityCloudHtmlItem, CommunityNotice } from "@/lib/notices/feed";

/**
 * 后台概览上的「公告和动态」。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  列表只显示标题，详情在弹窗里
 * ══════════════════════════════════════════════════════════════════════════
 * 这一块是概览页上的一格，不是一页。正文长度不可控（可能几百字），铺开会把整页
 * 顶下去；而它们又**要被读**，所以点开用项目里那个统一的弹窗，而不是折叠。
 *
 * ⚠️ 附件只是**链接**，由发布者托管在别处（任意域名）。所以点开是 `target="_blank"`
 * 加 `rel="noreferrer"`，并且不假定它能被本站的画布渲染。
 */

/**
 * 四类各给一个说法。更新日志在取数层就分走了，到不了此处 —— 分法与回退见
 * `lib/notices/feed.ts`。认不出的分类由该层归到 `system`，此处不会漏。
 */
const CATEGORY_LABELS: Record<string, string> = {
  system: "系统",
  marketing: "营销",
  announcement: "公告",
  event: "活动",
};

/**
 * 每一类那枚空心药丸的语义色。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么用语义色而不是四种色相
 * ══════════════════════════════════════════════════════════════════════════
 * 项目里那四个语义色（`--note` / `--success` / `--warning` 与次要那一档）是为
 * **它表达什么**而定义的，深浅两套主题各有一份取值。随手挑一个 `text-blue-600`
 * 的话，深色主题下它会与别处的蓝撞车，而改主题时也没有任何东西会提醒要改它。
 *
 * 四类的分法照管理员这一轮定的：
 *
 *   系统    次要  它不是通知，是后台自己的一条状态
 *   营销    SUCCESS  正向的、可选的动作
 *   公告    NOTE   信息性的，要读但不紧急
 *   活动    WARNING  有期限，错过了就没有
 *
 * 颜色只是**辅助**：那枚药丸里写着中文名，只靠颜色区分的话色觉障碍的读者拿不到
 * 任何信息 —— 与更新日志那一页三类各一个色相是同一条判据。
 */
const CATEGORY_STYLE: Record<string, string> = {
  system: "border-border text-muted-foreground",
  marketing: "border-success/40 text-success",
  announcement: "border-note/40 text-note",
  event: "border-warning/40 text-warning",
};

/**
 * 一条公告的概览：正文压成一行。
 *
 * ⚠️ 只压成一行，不做真正的摘要 —— 那一行是给「要不要点开」这个判断用的，不是
 * 正文的替代。多行的话这一格会长高，而它是概览页上的一格，不是一页。
 *
 * `whitespace` 全部换成空格：正文里的换行留着的话，`truncate` 只裁掉第一行，
 * 后面几行照旧铺出来。
 */
function overviewOf(body: string): string {
  return body.replace(/\s+/g, " ").trim();
}

export function NoticesPanel({
  initial,
  initialItems = [],
}: {
  /** 首屏那一份。由服务端取好 —— 与凭据那几块同一个做法。 */
  initial: CommunityNotice[];
  /**
   * 列表上方的云控 HTML 条目；无内容时为空数组。
   *
   * 位置在列表之前：公告里的几条「大标题式通知」按预期先被看到；排到列表下面就成了
   * 「翻到最后才发现的补充说明」。
   *
   * 与列表同源（同一份签名载荷），但显示方式不同：列表是 Markdown 过白名单，该几条
   * 是一整段 HTML，因此逐条进 sandbox iframe（见 `cloud-html-frame`）。
   *
   * 哪几条该给由服务端判（version / platform / edition），此处按收到的顺序画。
   */
  initialItems?: CommunityCloudHtmlItem[];
}) {
  const modal = useModal();

  const [notices, setNotices] = React.useState<CommunityNotice[]>(initial);
  const [htmlItems, setHtmlItems] = React.useState<CommunityCloudHtmlItem[]>(initialItems);
  const [busy, setBusy] = React.useState(false);
  const [message, setMessage] = React.useState<string | null>(null);

  async function refresh(): Promise<void> {
    setBusy(true);
    setMessage(null);

    const result = await refreshNoticesAction();

    setBusy(false);

    if (!result.ok) {
      setMessage(result.message);
      return;
    }

    setNotices(result.notices);
    setHtmlItems(result.noticeHtmlItems);
  }

  async function open(notice: CommunityNotice): Promise<void> {
    await modal.open({
      size: "xl",
      variant: "info",
      title: notice.title,
      content: (
        <div className="space-y-4">
          {/*
            正文按 Markdown 渲染，白名单与站内其余 Markdown 相同，notice 档在 comment
            清单之上放行二级至五级标题。

            弹窗本身是 `max-w-5xl`，而行长过宽会让长段落难读，所以正文单独收在
            一行字符数上限之内。附件栅格不受这个上限约束，在大宽度下排更多列。
          */}
          <div className="max-w-[70ch]">
            <CompactMarkdown
              content={notice.body}
              profile="notice"
              className="text-foreground/90"
            />
          </div>

          <NoticeAttachments attachments={notice.attachments} />

          {/*
            「了解更多」固定在该条信息的底部，不随正文长短浮动。
            地址由服务端给出，可能是站外，也可能是站内，按协议区分打开方式。
            渲染与内测动态详情共用一处，见 notice-extras。
          */}
          <NoticeMoreLink href={notice.link} />
        </div>
      ),
      primaryLabel: "知道了",
    });
  }

  return (
    <section className="space-y-3">
      <div className="flex items-center justify-between gap-3">
        <h2 className="flex items-center gap-2 text-sm font-medium">
          <BellIcon aria-hidden className="size-4" />
          公告和动态
        </h2>

        <Button
          size="sm"
          variant="ghost"
          disabled={busy}
          onClick={() => void refresh()}
        >
          <RefreshCwIcon
            aria-hidden
            className={busy ? "size-3.5 animate-spin" : "size-3.5"}
          />
          刷新
        </Button>
      </div>

      {/*
        顶部的 HTML 条目排在列表之前，块与列表之间留出与列表自身相同的间距。
        无条目时该块不出现 —— 空内容不该占一个空框。

        标题由本站排（标题只是文字），正文进 sandbox iframe。标题为空时不画标题行：
        旧单数字段折出来的条目本就无标题，凭空补一句会多出无人写过的文字。
      */}
      {htmlItems.map((item) => (
        <section key={item.id} className="space-y-2">
          {item.title === "" ? null : (
            <h3 className="text-sm font-medium">{item.title}</h3>
          )}
          <CloudHtmlFrame
            html={item.html}
            title={item.title === "" ? "公告" : item.title}
          />
        </section>
      ))}

      {notices.length === 0 ? (
        <p className="rounded-lg border border-dashed border-border/70 bg-card p-4 text-xs leading-relaxed text-muted-foreground">
          暂无新的动态。
        </p>
      ) : (
        /*
          ⚠️ 一整块，中间用分割线，不是一叠各自带边框的小卡片。

          分开的话每一条看起来都是一个独立的物件，而它们是**同一份列表**里的几行 ——
          列表本身就是「这里有几条要读」这个信息的一部分。一叠卡片读起来像几件互不
          相干的事。
        */
        <div className="overflow-hidden rounded-lg border border-border/70 bg-card">
          <ul className="divide-y divide-border/60">
            {notices.map((notice) => {
              const overview = overviewOf(notice.body);

              return (
                <li key={notice.id}>
                  <button
                    type="button"
                    onClick={() => void open(notice)}
                    className="flex w-full gap-3 px-3 py-2.5 text-left transition-colors hover:bg-muted/40"
                  >
                    <Badge
                      variant="outline"
                      className={cn(
                        "mt-0.5 shrink-0",
                        CATEGORY_STYLE[notice.category] ?? CATEGORY_STYLE.system,
                      )}
                    >
                      {CATEGORY_LABELS[notice.category] ?? "系统"}
                    </Badge>

                    {/*
                      标题与概览各占一行，日期单独一列。

                      日期独立成列而不是挤在标题那一行里：加了概览之后，标题那一行
                      右侧若还挂着日期，两条长短不一的文字会把日期挤成一个锯齿状的
                      右边界。独立成列之后它对齐着，也把「什么时候发的」这件事与
                      「说了什么」分开。
                    */}
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm">
                        {notice.title}
                      </span>
                      {overview === "" ? null : (
                        <span className="mt-0.5 block truncate text-xs text-muted-foreground">
                          {overview}
                        </span>
                      )}
                    </span>

                    <span className="shrink-0 pt-0.5 text-xs text-muted-foreground tabular-nums">
                      {notice.publishedAt.slice(0, 10)}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {message !== null ? (
        <p className="text-xs leading-relaxed text-muted-foreground">{message}</p>
      ) : null}
    </section>
  );
}
