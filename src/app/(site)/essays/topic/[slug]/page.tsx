import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";

import { ArrowLeftIcon } from "lucide-react";

import { Markdown } from "@/components/markdown";
import { Reveal } from "@/components/reveal";
import { EssayMeta } from "@/components/site/essay-meta";
import { EssayPaginationLink } from "@/components/site/essay-pagination-link";
import { get, list } from "@/lib/data";
import { ESSAY_SUMMARY, ESSAY_TOPIC } from "@/lib/data/collections";
import { essayPageQuery } from "@/lib/data/essay-pagination";
import { getSiteConfig, getTimeContext } from "@/lib/site-settings";

/*
  ⚠️ `generateMetadata` 与页面体各调一次 `get`，但外面包了 React 的 `cache()` ——
  一次渲染里只会查一次库。与随笔详情页、文章详情页同一条。
*/
export async function generateMetadata(
  props: PageProps<"/essays/topic/[slug]">,
): Promise<Metadata> {
  const { slug } = await props.params;
  const topic = await get(ESSAY_TOPIC, slug);

  if (!topic) return { title: "未找到" };

  return {
    title: topic.name,
    description: topic.description === "" ? undefined : topic.description,
  };
}

/**
 * 专题的聚合页。
 *
 * 回归普通页面底色；简介放在安静色块面板里，列表与主列表统一为
 * 「标题在前、元信息在后、hairline 分隔」，游标分页与四项显示设置透传保持。
 */
export default async function EssayTopicPage(
  props: PageProps<"/essays/topic/[slug]">,
) {
  /*
    这一页的内容来自数据库。没有这句的话，构建时会把当时库里的那些行烤进一个静态
    页面，此后无论写多少篇新的都不会变 —— 而页面看起来一切正常。
  */
  await connection();

  const { slug } = await props.params;

  const topic = await get(ESSAY_TOPIC, slug);

  /*
    不存在的专题与「存在但没有随笔的专题」是两件事：前者 404，后者是一个正常的
    空页面。混成一个会让站主建完一个专题、还没往里放东西时，自己都打不开它。
  */
  if (!topic) notFound();

  const [config, time, params] = await Promise.all([
    getSiteConfig(),
    getTimeContext(),
    props.searchParams,
  ]);
  const { query } = essayPageQuery(params.cursor, config.essayPerPage, false);
  const { items: essays, nextCursor } = await list(ESSAY_SUMMARY, {
    ...query,
    where: [{ field: "topic", op: "eq", value: topic.slug }],
  });

  // 一次请求取一个「现在」，理由见 `(site)/posts/page.tsx`。
  const now = new Date();

  return (
    <main className="mx-auto w-full max-w-3xl px-4 pb-16 sm:px-6">
      <section className="pt-14 pb-10 sm:pt-20">
        <Reveal>
          <p className="text-[11px] uppercase tracking-[0.14em] text-muted-foreground">
            专题
          </p>

          <h1 className="mt-2 text-3xl font-semibold tracking-tight text-balance sm:text-4xl">
            {/* 图标与名称之间不留空格，避免读成一个孤立的字加一个标题。 */}
            {topic.icon ? <span className="mr-1.5">{topic.icon}</span> : null}
            {topic.name}
          </h1>

          {topic.description === "" ? null : (
            <p className="mt-3 max-w-lg text-pretty text-sm leading-relaxed text-muted-foreground">
              {topic.description}
            </p>
          )}
        </Reveal>
      </section>

      {/* 详细介绍与随笔正文使用同一个 Markdown 渲染器。 */}
      {topic.introduce ? (
        <Reveal>
          <div className="essay-topic-panel">
            <Markdown content={topic.introduce} />
          </div>
        </Reveal>
      ) : null}

      {essays.length === 0 ? (
        query.cursor ? (
          <Reveal>
            <div className="rounded-2xl border border-dashed border-border px-6 py-12 text-center">
              <p className="text-sm text-muted-foreground">已至专题末尾</p>
              <div className="mt-4 flex justify-center">
                <EssayPaginationLink href={`/essays/topic/${topic.slug}`}>
                  返回专题首页
                </EssayPaginationLink>
              </div>
            </div>
          </Reveal>
        ) : (
          <Reveal>
            <div className="rounded-2xl border border-dashed border-border px-6 py-12 text-center">
              <p className="text-sm text-muted-foreground">该专题下暂无随笔</p>
            </div>
          </Reveal>
        )
      ) : (
        <ul className="essay-topic-list">
          {essays.map((essay) => (
            <li key={essay.id} className="essay-topic-row">
              <h2 className="essay-topic-title">
                <Link href={`/essays/${essay.slug}`}>{essay.title}</Link>
              </h2>

              <EssayMeta
                className="mt-1.5"
                essay={essay}
                time={time}
                now={now}
                showTopic={config.essayShowTopics}
                showWeather={config.essayShowWeather}
                showMood={config.essayShowMood}
                showBookmark={config.essayShowBookmark}
              />
            </li>
          ))}
        </ul>
      )}

      {essays.length > 0 && (query.cursor || nextCursor) ? (
        <div className="mt-10 flex flex-wrap items-center justify-center gap-3">
          {query.cursor ? (
            <EssayPaginationLink href={`/essays/topic/${topic.slug}`}>
              返回专题首页
            </EssayPaginationLink>
          ) : null}
          {nextCursor ? (
            <EssayPaginationLink
              href={{
                pathname: `/essays/topic/${topic.slug}`,
                query: { cursor: nextCursor },
              }}
            >
              下一页
            </EssayPaginationLink>
          ) : null}
        </div>
      ) : null}

      <footer className="mt-12">
        <Link href="/essays" className="essay-footer-link">
          <ArrowLeftIcon className="size-3.5" aria-hidden />
          全部随笔
        </Link>
      </footer>
    </main>
  );
}
