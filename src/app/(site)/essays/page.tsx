import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";

import { ArrowRightIcon, LockIcon } from "lucide-react";

import { Markdown } from "@/components/markdown";
import { Reveal } from "@/components/reveal";
import { EssayMeta } from "@/components/site/essay-meta";
import { EssayPaginationLink } from "@/components/site/essay-pagination-link";
import { EssayTimeline } from "@/components/site/essay-timeline";
import { canEdit } from "@/lib/auth/guard";
import { get, list } from "@/lib/data";
import { ESSAY, ESSAY_SUMMARY } from "@/lib/data/collections";
import { essayPageQuery } from "@/lib/data/essay-pagination";
import { essayCoverFromContent } from "@/lib/essay-cover";
import { getSiteConfig, getTimeContext } from "@/lib/site-settings";

export async function generateMetadata(): Promise<Metadata> {
  const config = await getSiteConfig();

  return {
    title: config.essayTitle,
    description: config.essayDescription || `${config.title} 的${config.essayTitle}。`,
  };
}

/**
 * 随笔的列表。
 *
 * 最新一篇是电子手记抽屉（有正文首图时用首图作封面，否则走无封面色块头）；
 * 更早的随笔按年分组，年份是低对比小标签加 hairline，行内标题在前、元信息在后。
 */
export default async function EssaysPage(props: PageProps<"/essays">) {
  /*
    这一页的内容来自数据库。没有这句的话，构建时会把当时库里的那些行烤进一个静态
    页面，此后无论写多少篇新的都不会变 —— 而页面看起来一切正常。
  */
  await connection();

  const config = await getSiteConfig();
  const time = await getTimeContext();

  // 首封只在第一页单列。后续页的每一条都进入时间线。
  const { query, includeLatest } = essayPageQuery(
    (await props.searchParams).cursor,
    config.essayPerPage,
    true,
  );
  const { items: listed, nextCursor } = await list(ESSAY_SUMMARY, query);
  const latest = includeLatest ? listed[0] ?? null : null;
  const visible = includeLatest ? listed.slice(1) : listed;

  const latestEssay =
    latest && !latest.isPrivate ? await get(ESSAY, latest.slug) : null;

  /*
    封面优先取正文第一张图（契约不含独立 cover 列）；无图或无权限时不预载正文。
  */
  const cover =
    latestEssay && latestEssay.content
      ? essayCoverFromContent(latestEssay.content, latestEssay.contentFormat)
      : null;

  const editor = listed.length === 0 && !query.cursor ? await canEdit("site") : false;

  /*
    一次请求取一个「现在」。

    每一行各调一次 `new Date()` 的话，两篇恰好卡在三日阈值两侧的随笔会显示成一种
    自相矛盾的样子（一篇「2 天前」、一篇日期，而它们只差几毫秒）。与 `/posts`、
    `/trice` 同一条。
  */
  const now = new Date();

  return (
    <main className="mx-auto w-full max-w-3xl px-4 pb-16 sm:px-6">
      <section className="pt-14 pb-10 sm:pt-20">
        <Reveal>
          {/* 眉标默认是空串，那时整段不渲染 —— 与「文章和作品 → 列表」同一条。 */}
          {config.essayEyebrow ? (
            <p className="text-[11px] uppercase tracking-[0.14em] text-muted-foreground">
              {config.essayEyebrow}
            </p>
          ) : null}
          <h1 className="mt-2 text-3xl font-semibold tracking-tight sm:text-4xl">
            {config.essayTitle}
          </h1>
          {config.essayDescription ? (
            <p className="mt-3 max-w-lg text-pretty text-sm leading-relaxed text-muted-foreground">
              {config.essayDescription}
            </p>
          ) : null}
        </Reveal>
      </section>

      {listed.length === 0 ? (
        query.cursor ? (
          <Reveal>
            <div className="rounded-2xl border border-dashed border-border px-6 py-12 text-center">
              <p className="text-sm text-muted-foreground">已至末尾</p>
              <div className="mt-4 flex justify-center">
                <EssayPaginationLink href="/essays">返回首页</EssayPaginationLink>
              </div>
            </div>
          </Reveal>
        ) : (
          <Reveal>
            <div className="rounded-2xl border border-dashed border-border px-6 py-12 text-center">
              <p className="text-sm text-muted-foreground">
                {config.essayEmptyText || "暂无随笔"}
              </p>
              {editor ? (
                <Link
                  href="/dashboard/essays/new"
                  className="mt-2 inline-block text-sm underline underline-offset-4 hover:text-foreground"
                >
                  写一篇随笔
                </Link>
              ) : null}
            </div>
          </Reveal>
        )
      ) : latest ? (
        <Reveal>
          {latest.isPrivate ? (
            <article className="essay-latest-card" aria-labelledby="latest-title">
              <div className="essay-latest-plain">
                <span className="essay-latest-chip">最新</span>
                <EssayMeta
                  className="mt-2.5"
                  essay={latest}
                  time={time}
                  now={now}
                  showTopic={config.essayShowTopics}
                  showWeather={config.essayShowWeather}
                  showMood={config.essayShowMood}
                  showBookmark={config.essayShowBookmark}
                />
                <h2 className="essay-latest-plain-title" id="latest-title">
                  <Link href={`/essays/${latest.slug}`}>{latest.title}</Link>
                </h2>
              </div>

              <div className="essay-latest-locked">
                <p>
                  <LockIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
                  此随笔已加密，验证密码后可阅读。
                </p>
                <Link
                  href={`/essays/${latest.slug}`}
                  className="essay-latest-more"
                >
                  前往验证
                  <ArrowRightIcon className="size-3.5" aria-hidden />
                </Link>
              </div>
            </article>
          ) : (
            <article className="essay-latest-card" aria-labelledby="latest-title">
              {cover ? (
                <div className="essay-latest-cover">
                  {/* eslint-disable-next-line @next/next/no-img-element -- 封面可能来自正文里的站内路径或任意外链，next/image 无法预知域名配置 */}
                  <img src={cover} alt="" decoding="async" />
                  <div className="essay-latest-cover-content">
                    <span className="essay-latest-chip">最新</span>
                    <EssayMeta
                      className="mt-2.5"
                      essay={latest}
                      time={time}
                      now={now}
                      showTopic={config.essayShowTopics}
                      showWeather={config.essayShowWeather}
                      showMood={config.essayShowMood}
                      showBookmark={config.essayShowBookmark}
                    />
                    <h2 className="essay-latest-cover-title" id="latest-title">
                      <Link href={`/essays/${latest.slug}`}>
                        {latest.title}
                      </Link>
                    </h2>
                  </div>
                </div>
              ) : (
                <div className="essay-latest-plain">
                  <span className="essay-latest-chip">最新</span>
                  <EssayMeta
                    className="mt-2.5"
                    essay={latest}
                    time={time}
                    now={now}
                    showTopic={config.essayShowTopics}
                    showWeather={config.essayShowWeather}
                    showMood={config.essayShowMood}
                    showBookmark={config.essayShowBookmark}
                  />
                  <h2 className="essay-latest-plain-title" id="latest-title">
                    <Link href={`/essays/${latest.slug}`}>{latest.title}</Link>
                  </h2>
                </div>
              )}

              {latestEssay !== null ? (
                <div className="essay-latest-body">
                  <div className="essay-latest-excerpt">
                    {latestEssay.contentFormat === "lexical" ? (
                      latestEssay.plainText ? (
                        <p className="text-pretty whitespace-pre-line">
                          {latestEssay.plainText}
                        </p>
                      ) : null
                    ) : (
                      <Markdown content={latestEssay.content} />
                    )}
                  </div>
                </div>
              ) : null}

              <div className="essay-latest-footer">
                <Link
                  href={`/essays/${latest.slug}`}
                  className="essay-latest-more"
                >
                  阅读全文
                  <ArrowRightIcon className="size-3.5" aria-hidden />
                </Link>
              </div>
            </article>
          )}
        </Reveal>
      ) : null}

      {visible.length > 0 ? (
        <div className="mt-10">
          {/*
            四个元数据开关都要传，避免列表页与详情页对同一设置读出不同结果。
          */}
          <EssayTimeline
            essays={visible}
            time={time}
            now={now}
            showTopic={config.essayShowTopics}
            showWeather={config.essayShowWeather}
            showMood={config.essayShowMood}
            showBookmark={config.essayShowBookmark}
          />
        </div>
      ) : null}

      {listed.length > 0 && (query.cursor || nextCursor) ? (
        <div className="mt-10 flex flex-wrap items-center justify-center gap-3">
          {query.cursor ? (
            <EssayPaginationLink href="/essays">返回首页</EssayPaginationLink>
          ) : null}
          {nextCursor ? (
            <EssayPaginationLink
              href={{ pathname: "/essays", query: { cursor: nextCursor } }}
            >
              下一页
            </EssayPaginationLink>
          ) : null}
        </div>
      ) : null}
    </main>
  );
}
