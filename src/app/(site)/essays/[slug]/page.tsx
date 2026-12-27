import type { CSSProperties } from "react";

import type { Metadata } from "next";
import Link from "next/link";
import { notFound, unauthorized } from "next/navigation";

import { ArrowLeftIcon } from "lucide-react";

import { Markdown } from "@/components/markdown";
import { ContentBody } from "@/components/site/content-body";
import { currentViewer } from "@/components/site/comment-viewer";
import { EssayComments } from "@/components/site/essay-comments";
import { LinkIconScope } from "@/components/site/link-icon-scope";
import { EssayMeta } from "@/components/site/essay-meta";
import { LikeButton } from "@/components/site/like-button";
import { likedByViewer } from "@/components/site/like-viewer";
import { PostNav } from "@/components/site/post-nav";
import { ShareButton } from "@/components/site/share-button";
import { seoDescriptionOf, seoTitleOf } from "@/lib/seo";
import { get } from "@/lib/data";
import { ESSAY, ESSAY_SUMMARY } from "@/lib/data/collections";
import { countEssayComments } from "@/lib/services/comments";
import { SUBNAV_HEIGHT } from "@/lib/settings/nav-layout";
import { subNavEnabled } from "@/lib/settings/sub-nav";
import { getSiteConfig, getTimeContext } from "@/lib/site-settings";

export async function generateMetadata(
  props: PageProps<"/essays/[slug]">,
): Promise<Metadata> {
  const { slug } = await props.params;
  const [header, config] = await Promise.all([
    get(ESSAY_SUMMARY, slug),
    getSiteConfig(),
  ]);
  if (!header) return { title: "未找到" };
  if (header.isPrivate) return { title: header.title };

  const essay = await get(ESSAY, slug);
  if (!essay || essay.isPrivate) return { title: header.title };

  return {
    // 与文章页同一条：值已经是完整标题，要 absolute 才不会被模板再套一次。
    title: {
      absolute: seoTitleOf({
        seoTitle: essay.seoTitle,
        title: essay.title,
        siteTitle: config.title,
      }),
    },
    description: seoDescriptionOf({
      seoDescription: essay.seoDescription,
      excerpt: essay.excerpt,
      plainText: essay.plainText,
    }),
  };
}

export default async function EssayPage(props: PageProps<"/essays/[slug]">) {
  const { slug } = await props.params;

  /*
    评论读 `?comments=N`，其中 N 是当前加载了多少条顶层评论（一个窗口大小，不是页码）。
    参数名与文章页一致，理由也一致：将来正文自己分页时，两个 `page` 会打架。
    坏值一律落回默认段 —— 一个被手改过的地址不该让页面 500。
  */
  const requested = Number((await props.searchParams).comments);
  const commentLimit =
    Number.isFinite(requested) && requested >= 1 ? Math.floor(requested) : undefined;

  // 适配器先验权再取正文。只有公开可见的私密门头才能触发密码页。
  const essay = await get(ESSAY, slug);
  if (!essay) {
    const header = await get(ESSAY_SUMMARY, slug);
    if (header?.isPrivate) unauthorized();
    notFound();
  }

  const liked = await likedByViewer({ kind: "essay", id: essay.id });
  const config = await getSiteConfig();
  const time = await getTimeContext();

  /*
    一次请求取一个「现在」。每一行各调一次 `new Date()` 的话，两篇恰好卡在相对
    时间阈值两侧的随笔会显示成自相矛盾的样子。与列表页、`/posts` 同一条。
  */
  const now = new Date();

  /*
    评论数。二级导航右侧一项要用到。视角必须与评论区一致 —— 该数说的是
    「读者真的能看到多少条」。
  */
  const viewer = await currentViewer();
  const commentCount = await countEssayComments(essay.id, viewer);

  /* 二级导航栏的总开关。site-shell 已经问过一次，cache() 兜住了第二次查询。 */
  const subNav = await subNavEnabled();

  return (
    <div
      className="w-full"
      style={{ "--subnav-h": subNav ? SUBNAV_HEIGHT : "0px" } as CSSProperties}
    >
      {subNav ? (
        <PostNav
          title={essay.title}
          viewCount={essay.viewCount}
          like={{
            target: { kind: "essay", id: essay.id },
            initialLiked: liked,
            initialCount: essay.likeCount,
          }}
          commentCount={commentCount}
          containerClassName="max-w-3xl"
        />
      ) : null}

      <main className="mx-auto w-full max-w-3xl px-4 pb-16 pt-8 sm:px-6 sm:pt-10">
        <Link href="/essays" className="essay-back-link">
          <ArrowLeftIcon className="size-3.5" aria-hidden />
          全部随笔
        </Link>

        {/*
          电子信：整页回归普通页面底色，信头用安静色块分层；除标准评论表单外
          不铺纸张阴影、不加边框。
        */}
        <article className="calm-entry">
          <header className="essay-message-head">
            {essay.sender || essay.recipient ? (
              <div className="essay-message-from">
                {essay.sender ? <p>From {essay.sender}</p> : null}
                {essay.recipient ? <p>To {essay.recipient}</p> : null}
              </div>
            ) : null}

            <EssayMeta
              essay={essay}
              time={time}
              now={now}
              showTopic={config.essayShowTopics}
              showMood={config.essayShowMood}
              showWeather={config.essayShowWeather}
              showBookmark={config.essayShowBookmark}
            />

            <h1 className="mt-4 text-3xl font-semibold tracking-tight text-balance sm:text-4xl">
              {essay.title}
            </h1>

            <div className="mt-5 flex flex-wrap items-center gap-2">
              <LikeButton
                variant="pill"
                labels={{ idle: "喜欢", active: "已喜欢" }}
                target={{ kind: "essay", id: essay.id }}
                initialLiked={liked}
                initialCount={essay.likeCount}
              />
              <ShareButton
                variant="pill"
                labels={{ idle: "分享", active: "已复制链接" }}
                path={`/essays/${essay.slug}`}
                title={essay.title}
              />
            </div>
          </header>

          {/* `reading-font` 是二级导航字族选择的作用域，与文章页同一条：标题不跟着换。 */}
          <div className="essay-message-body reading-font">
            {/* 外链带图标。 */}
            <LinkIconScope>
              {/* 按 contentFormat 分岔：Markdown 与 Lexical 两条正文路径都保留。 */}
              {essay.contentFormat === "lexical" ? (
                <ContentBody document={essay.content} />
              ) : (
                <Markdown content={essay.content} />
              )}
            </LinkIconScope>
          </div>

          <footer className="essay-message-footer">
            <Link href="/essays" className="essay-footer-link">
              <ArrowLeftIcon className="size-3.5" aria-hidden />
              返回全部随笔
            </Link>

            <ShareButton
              variant="pill"
              labels={{ idle: "分享", active: "已复制链接" }}
              path={`/essays/${essay.slug}`}
              title={essay.title}
            />
          </footer>
        </article>

        {/* 评论区在普通页面背景上，使用站点标准 CommentsSection。 */}
        <div className="mt-16">
          <EssayComments
            essayId={essay.id}
            slug={essay.slug}
            limit={commentLimit}
          />
        </div>
      </main>
    </div>
  );
}
