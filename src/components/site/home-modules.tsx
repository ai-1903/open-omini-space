import Link from "next/link";
import { Suspense } from "react";

import { AgeMaskThumb } from "@/components/media/age-mask";
import { ThumbhashBackdrop } from "@/components/media/thumbhash-backdrop";
import { Lazy } from "@/components/perf/lazy";
import { Loading } from "@/components/perf/skeleton";
import { ArticleCoverThumb } from "@/components/site/article-cover-thumb";
import { CustomHtmlModule } from "@/components/site/home-modules/custom-html";
import { CustomIframeModule } from "@/components/site/home-modules/custom-iframe";
import { UpdateFrequencyModule } from "@/components/site/home-modules/update-frequency";
import { MomentCard } from "@/components/site/moment-card";
import { NewBadge } from "@/components/site/new-badge";
import { ShotOnBadgeFor } from "@/components/site/shot-on-badge";
import { Card, CardContent } from "@/components/ui/card";
import { list } from "@/lib/data";
import { ARTICLE_SUMMARY } from "@/lib/data/collections";
import type { HomeHeadingModule, HomeModule } from "@/lib/settings/home-modules";
import { listPhotos } from "@/lib/services/gallery";
import { listPublishedMomentsPage } from "@/lib/services/moments";
import { getCommittedSettingValue } from "@/lib/services/settings";
import { signPhotoImages } from "@/lib/services/signed-image";
import { getProfile, getSiteConfig, getTimeContext } from "@/lib/site-settings";
import { formatPostDate, isNewPost } from "@/lib/time";

/**
 * 首页多功能区：按后台保存的顺序渲染各模块。
 *
 * 与设置项 `appearance.homeModules` 对应（形状见 `lib/settings/home-modules`）。
 * 列表为空时不渲染任何块；某个模块内容为空时只跳过该块，不影响后续顺序。
 */

export function HomeModules({ modules }: { modules: readonly HomeModule[] }) {
  if (modules.length === 0) return null;

  return (
    <>
      {modules.map((module, index) => {
        const key = `${module.type}-${index}`;

        switch (module.type) {
          case "heading":
            return <HeadingSection key={key} module={module} />;
          case "posts":
            return (
              <section key={key} id="posts" className="mb-14 scroll-mt-20">
                <Suspense fallback={<LatestPostsSkeleton />}>
                  <LatestPosts limit={module.limit} />
                </Suspense>
              </section>
            );
          case "gallery":
            return (
              <section key={key} id="gallery" className="mb-14 scroll-mt-20">
                <Suspense fallback={<GallerySkeleton />}>
                  <HomeGallery limit={module.limit} />
                </Suspense>
              </section>
            );
          case "moments":
            return (
              <section key={key} className="mb-14">
                <Suspense fallback={null}>
                  <LatestMoments limit={module.limit} />
                </Suspense>
              </section>
            );
          case "updateFrequency":
            return (
              <section key={key} className="mb-14">
                <UpdateFrequencyModule />
              </section>
            );
          case "customHtml": {
            if (module.html.trim() === "") return null;

            return (
              <section key={key} className="mb-14">
                <CustomHtmlModule html={module.html} />
              </section>
            );
          }
          case "customIframe": {
            if (module.url.trim() === "") return null;

            return (
              <section key={key} className="mb-14">
                <CustomIframeModule
                  url={module.url}
                  title={module.title}
                  height={module.height}
                />
              </section>
            );
          }
        }
      })}
    </>
  );
}

/** 标题模块。三行均可留空，全部留空时不占位。 */
function HeadingSection({ module }: { module: HomeHeadingModule }) {
  const eyebrow = module.eyebrow.trim();
  const title = module.title.trim();
  const description = module.description.trim();

  if (eyebrow === "" && title === "" && description === "") return null;

  return (
    <section className="mb-8 scroll-mt-20">
      <div className="max-w-xl">
        {eyebrow ? (
          <p className="text-[11px] uppercase tracking-[0.14em] text-muted-foreground">
            {eyebrow}
          </p>
        ) : null}
        {title ? (
          <h2 className="mt-2 text-balance text-2xl font-semibold tracking-tight sm:text-3xl">
            {title}
          </h2>
        ) : null}
        {description ? (
          <p className="mt-3 text-pretty text-sm leading-relaxed text-muted-foreground">
            {description}
          </p>
        ) : null}
      </div>
    </section>
  );
}

/** 最新的几篇文章。 */
async function LatestPosts({ limit }: { limit: number }) {
  const [page, time, config] = await Promise.all([
    list(ARTICLE_SUMMARY, { limit }),
    getTimeContext(),
    getSiteConfig(),
  ]);

  const articles = page.items;
  const now = new Date();

  if (articles.length === 0) {
    return (
      <Card className="border-dashed bg-transparent">
        <CardContent className="py-8 text-center text-sm text-muted-foreground">
          Nothing published yet.{" "}
          <Link
            href="/dashboard/editor/new"
            prefetch={false}
            className="underline underline-offset-4 hover:text-foreground"
          >
            Write the first post
          </Link>
        </CardContent>
      </Card>
    );
  }

  return (
    <ul className="divide-y divide-border/60 overflow-hidden rounded-xl border border-border/70">
      {articles.map((article) => {
        const publishedAt = article.publishedAt
          ? new Date(article.publishedAt)
          : null;
        const showBadge =
          time.newBadge && publishedAt !== null && isNewPost(publishedAt, now);

        return (
          <li key={article.id}>
            <Link
              href={`/posts/${article.slug}`}
              className="group flex items-center gap-4 px-5 py-4 transition-colors hover:bg-muted/40"
            >
              <ArticleCoverThumb
                cover={article.cover}
                mode={config.coverPlaceholderMode}
                presets={config.coverPresets}
                articleId={article.id}
                className="w-16"
              />

              <span className="min-w-0 flex-1 truncate text-sm font-medium tracking-tight group-hover:underline group-hover:underline-offset-4">
                {article.title}
              </span>

              <span className="flex shrink-0 items-center gap-3">
                {article.excerpt ? (
                  <span className="hidden max-w-sm truncate text-xs text-muted-foreground sm:inline">
                    {article.excerpt}
                  </span>
                ) : null}

                {showBadge && !config.newBadgeTrailing ? <NewBadge /> : null}

                <time
                  dateTime={article.publishedAt ?? undefined}
                  className="text-[11px] text-muted-foreground"
                >
                  {publishedAt ? formatPostDate(publishedAt, time, now) : ""}
                </time>

                {showBadge && config.newBadgeTrailing ? <NewBadge /> : null}
              </span>
            </Link>
          </li>
        );
      })}

      <li>
        <Link
          href="/posts"
          className="block px-5 py-3 text-xs text-muted-foreground transition-colors hover:bg-muted/40 hover:text-foreground"
        >
          All posts →
        </Link>
      </li>
    </ul>
  );
}

function LatestPostsSkeleton() {
  return (
    <div className="space-y-px overflow-hidden rounded-xl border border-border/70">
      {[0, 1].map((index) => (
        <div key={index} className="flex items-center justify-between px-5 py-4">
          <span className="h-4 w-40 animate-pulse rounded bg-muted" />
          <span className="h-3 w-20 animate-pulse rounded bg-muted" />
        </div>
      ))}
    </div>
  );
}

/** 首页相册：最新的若干张，第一张通栏。 */
async function HomeGallery({ limit }: { limit: number }) {
  const [photos, showShotOn] = await Promise.all([
    listPhotos({ limit }),
    getCommittedSettingValue("appearance.showShotOn", true),
  ]);

  const signedPhotos = await signPhotoImages(photos);

  if (signedPhotos.length === 0) {
    return (
      <p className="rounded-xl border border-dashed border-border/70 px-4 py-12 text-center text-sm text-muted-foreground">
        相册还没有照片。
      </p>
    );
  }

  return (
    <Loading>
      <div className="grid auto-rows-[200px] grid-cols-1 gap-3 sm:auto-rows-[190px] sm:grid-cols-2 lg:auto-rows-[200px] lg:grid-cols-3">
        {signedPhotos.map((photo, index) => (
          <Lazy
            key={photo.id}
            delay={index * 40}
            className={index === 0 ? "h-full lg:col-span-3" : "h-full"}
            fallback={
              <ThumbhashBackdrop
                hash={photo.thumbhash}
                className="size-full rounded-xl"
              />
            }
          >
            <Link href="/gallery" className="block h-full">
              <figure className="group relative h-full overflow-hidden rounded-xl ring-1 ring-foreground/10">
                <AgeMaskThumb rating={photo.ageRating} className="size-full">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={photo.thumbUrl}
                    alt={photo.title || "相册里的照片"}
                    loading={index < 3 ? "eager" : "lazy"}
                    className="absolute inset-0 size-full object-cover transition-transform duration-(--duration-slower) ease-entrance group-hover:scale-[1.03] motion-reduce:transition-none motion-reduce:group-hover:scale-100"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-black/60 via-transparent to-transparent opacity-80 transition-opacity group-hover:opacity-100" />

                  <figcaption className="absolute inset-x-0 bottom-0 flex items-baseline justify-between gap-3 p-4">
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-medium text-white">
                        {photo.title}
                      </span>
                      <ShotOnBadgeFor
                        cameraModel={photo.cameraModel}
                        enabled={showShotOn}
                        className="mt-0.5 block"
                      />
                    </span>
                    <span className="shrink-0 text-[11px] text-white/70">
                      {photo.takenAt?.slice(0, 10) ?? ""}
                    </span>
                  </figcaption>
                </AgeMaskThumb>
              </figure>
            </Link>
          </Lazy>
        ))}
      </div>
    </Loading>
  );
}

function GallerySkeleton() {
  return (
    <div className="grid auto-rows-[200px] grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {[0, 1, 2].map((index) => (
        <div key={index} className="animate-pulse rounded-xl bg-muted" />
      ))}
    </div>
  );
}

/** 最新的几条动态，复用瞬息页的卡片。 */
async function LatestMoments({ limit }: { limit: number }) {
  const [page, profile, time] = await Promise.all([
    listPublishedMomentsPage(0, limit),
    getProfile(),
    getTimeContext(),
  ]);

  if (page.items.length === 0) {
    return (
      <p className="rounded-xl border border-dashed border-border/70 px-4 py-12 text-center text-sm text-muted-foreground">
        还没有发布动态。
      </p>
    );
  }

  const now = new Date();

  return (
    <div className="space-y-10">
      {page.items.map((moment) => (
        <MomentCard
          key={moment.id}
          moment={moment}
          profile={profile}
          time={time}
          now={now}
        />
      ))}
    </div>
  );
}
