import { ArrowLeftIcon } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, permanentRedirect } from "next/navigation";

import { Markdown } from "@/components/markdown";
import { TravelBoundContentList } from "@/components/site/travel-bound-content";
import { TravelTicket } from "@/components/site/travel-ticket";
import { toTravelTicketView } from "@/components/site/travel-ticket-model";
import { get } from "@/lib/data";
import { TRAVEL_RECORD } from "@/lib/data/collections";
import { getTimeContext } from "@/lib/site-settings";
import { resolveAppPublicPath } from "@/lib/services/public-paths";

/** 旅迹地址使用数据库 uuid；形状不对时直接 404，不把非法值交给数据库。 */
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function generateMetadata(
  props: PageProps<"/travel/[id]">,
): Promise<Metadata> {
  const { id } = await props.params;
  if (!UUID_PATTERN.test(id)) return { title: "未找到" };

  const record = await get(TRAVEL_RECORD, id);

  if (!record) return { title: "未找到" };

  return {
    title: record.title,
    description: record.summary ?? undefined,
  };
}

/**
 * 旅迹详情。
 *
 * 与列表页共用同一张车票的呈现；正文之后是按设置绑定的文章与随笔（服务端已按设置
 * 里的分类与专辑过滤，页面只负责显示）。草稿与不存在的地址表现一致，均为 404。
 */
export async function TravelDetailContent({ id }: { id: string }) {
  if (!UUID_PATTERN.test(id)) notFound();

  const [record, time, publicPath] = await Promise.all([
    get(TRAVEL_RECORD, id),
    getTimeContext(),
    resolveAppPublicPath("travel"),
  ]);

  if (!record) notFound();

  const ticket = toTravelTicketView(record, time);

  const meta = [
    ticket.region,
    ticket.country,
    ticket.rangeLabel,
  ].filter((value): value is string => value !== null && value !== "");

  return (
    <main className="mx-auto w-full max-w-4xl px-4 py-10 sm:px-6 sm:py-16">
      <Link
        href={publicPath}
        className="mb-6 inline-flex items-center gap-1.5 text-sm text-muted-foreground transition-colors hover:text-foreground"
      >
        <ArrowLeftIcon className="size-4" aria-hidden="true" />
        返回旅闻纪行
      </Link>

      <article className="space-y-8">
        <header className="space-y-3">
          <h1 className="text-balance text-3xl font-semibold tracking-tight sm:text-4xl">
            {ticket.title}
          </h1>
          {meta.length === 0 ? null : (
            <p className="text-sm text-muted-foreground">{meta.join(" · ")}</p>
          )}
          {ticket.summary === null ? null : (
            <p className="text-sm leading-relaxed text-muted-foreground">
              {ticket.summary}
            </p>
          )}
        </header>

        <TravelTicket ticket={ticket} variant="detail" />

        {ticket.content === null ? null : (
          <div className="reading-font">
            <Markdown content={ticket.content} />
          </div>
        )}

        <TravelBoundContentList title="ARTICLES" items={ticket.articles} />
        <TravelBoundContentList title="ESSAYS" items={ticket.essays} />
      </article>
    </main>
  );
}

export default async function TravelDetailPage(
  props: PageProps<"/travel/[id]">,
) {
  const { id } = await props.params;
  const publicPath = await resolveAppPublicPath("travel");

  /* 旧规范根下的详情 308 到新根；自定义根由 [...path] 兜底渲染。 */
  if (publicPath !== "/travel") {
    permanentRedirect(`${publicPath}/${id}`);
  }

  return <TravelDetailContent id={id} />;
}
