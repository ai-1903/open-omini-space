import "server-only";

import Link from "next/link";
import { Suspense } from "react";

import { Hero } from "@/components/hero";
import { AgeMaskThumb } from "@/components/media/age-mask";
import { ThumbhashBackdrop } from "@/components/media/thumbhash-backdrop";
import { Lazy } from "@/components/perf/lazy";
import { Loading } from "@/components/perf/skeleton";
import { UpdateFrequencyModule } from "@/components/site/home-modules/update-frequency";
import { LiveTextWidget } from "@/components/site/live-text-widget";
import { MomentCard } from "@/components/site/moment-card";
import { ProfileCard } from "@/components/site/profile-card";
import { ShotOnBadgeFor } from "@/components/site/shot-on-badge";
import { listPublishedLiveTexts } from "@/lib/live-text/service";
import { listPhotos } from "@/lib/services/gallery";
import { listPublishedMomentsPage } from "@/lib/services/moments";
import { getCommittedSettingValue } from "@/lib/services/settings";
import { signPhotoImages } from "@/lib/services/signed-image";
import {
  getHero,
  getProfile,
  getSiteConfig,
  getSocial,
  getTimeContext,
} from "@/lib/site-settings";
import { cn } from "@/lib/utils";

import type {
  PageGalleryBlock,
  PageHeadingBlock,
  PageHeroBlock,
  PageLiveTextBlock,
  PageMomentsBlock,
  PageProfileBlock,
  PageUpdateFrequencyBlock,
} from "./contract";
import { HeroAdvancedView } from "./hero-advanced-view";
import { sanitizeHeroSvg } from "./svg-sanitize";

export async function HeroBlockView({ block }: { block: PageHeroBlock }) {
  const [config, siteHero, social, openDetail, liveTexts] = await Promise.all([
    getSiteConfig(),
    getHero(),
    getSocial(),
    getCommittedSettingValue<boolean>("apps.liveText.openDetail", true),
    block.showLiveText
      ? listPublishedLiveTexts({ limit: 6 })
      : Promise.resolve({ items: [] }),
  ]);

  const hero = block.source === "custom" && block.custom ? block.custom : siteHero;
  const effectiveSocial = block.showSocialLinks === false ? [] : social;
  const liveTextNode =
    block.showLiveText && liveTexts.items.length > 0 ? (
      <LiveTextWidget
        items={liveTexts.items}
        variant="capsule"
        openDetail={openDetail}
      />
    ) : null;

  const useAdvancedFullscreen =
    block.source === "custom" &&
    hero.form === "fullscreen" &&
    (block.surfaceMode === "adaptiveTitle" ||
      (block.backgroundKind !== undefined && block.backgroundKind !== "image") ||
      block.padding !== undefined);

  if (useAdvancedFullscreen) {
    const sanitizedSvg =
      block.backgroundKind === "svg" && block.svgCode
        ? sanitizeHeroSvg(block.svgCode)
        : null;
    const sanitizedSvgLayerUrls: Record<string, string | null> = Object.fromEntries(
      (block.backgroundKind === "layers" ? block.layers ?? [] : [])
        .filter((layer) => layer.kind === "svg")
        .map((layer) => {
          const svg = sanitizeHeroSvg(layer.svgCode ?? "");
          // 作为图像加载，让各层 SVG 的 id 和片段引用彼此隔离。
          const url = svg ? `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}` : null;
          return [layer.id, url] as const;
        }),
    );
    const isDarkBackdrop =
      hero.backdrop !== "none" ||
      block.backgroundKind === "video" ||
      block.backgroundKind === "layers" ||
      Boolean(hero.media.src);

    return (
      <HeroAdvancedView
        block={block}
        sanitizedSvg={sanitizedSvg}
        sanitizedSvgLayerUrls={sanitizedSvgLayerUrls}
        posterImageUrl={hero.media.src}
        isDarkBackdrop={isDarkBackdrop}
        fallbackPosterContent={
          block.surfaceMode !== "adaptiveTitle" ? (
            <Hero
              hero={hero}
              siteName={config.title}
              tagline={config.tagline}
              social={effectiveSocial}
              liveText={liveTextNode}
              showFullscreenMedia={!block.backgroundKind || block.backgroundKind === "image"}
            />
          ) : null
        }
      />
    );
  }

  return (
    <Hero
      hero={hero}
      siteName={config.title}
      tagline={config.tagline}
      social={effectiveSocial}
      liveText={liveTextNode}
    />
  );
}

export async function ProfileBlockView({ block }: { block: PageProfileBlock }) {
  const [siteProfile, social] = await Promise.all([getProfile(), getSocial()]);
  const profile =
    block.source === "custom" && block.custom ? block.custom : siteProfile;

  return <ProfileCard profile={profile} social={social} />;
}

export function HeadingBlockView({ block }: { block: PageHeadingBlock }) {
  const eyebrow = block.eyebrow.trim();
  const title = block.title.trim();
  const description = block.description.trim();

  if (eyebrow === "" && title === "" && description === "") return null;

  const centered = block.align === "center";
  const isSerif = block.fontStyle === "serif";

  return (
    <section className="scroll-mt-20">
      <div className={cn("max-w-xl", centered && "mx-auto text-center")}>
        {eyebrow ? (
          <p className="text-[11px] uppercase tracking-[0.14em] text-muted-foreground">
            {eyebrow}
          </p>
        ) : null}
        {title ? (
          <h2
            className={cn(
              "mt-2 text-balance text-2xl tracking-tight sm:text-3xl",
              isSerif ? "reading-serif-title font-normal" : "font-heading font-semibold",
            )}
          >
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

export async function LiveTextBlockView({
  block,
}: {
  block: PageLiveTextBlock;
}) {
  const [liveTexts, openDetail] = await Promise.all([
    listPublishedLiveTexts({ limit: block.limit }),
    getCommittedSettingValue<boolean>("apps.liveText.openDetail", true),
  ]);

  if (liveTexts.items.length === 0) return null;

  return (
    <LiveTextWidget
      items={liveTexts.items}
      variant={block.variant}
      openDetail={openDetail}
    />
  );
}

export async function GalleryBlockView({ block }: { block: PageGalleryBlock }) {
  const [photos, showShotOn] = await Promise.all([
    listPhotos({ limit: block.limit }),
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

export async function MomentsBlockView({ block }: { block: PageMomentsBlock }) {
  const [page, profile, time] = await Promise.all([
    listPublishedMomentsPage(0, block.limit),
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

export function UpdateFrequencyBlockView({
  block,
}: {
  block: PageUpdateFrequencyBlock;
}) {
  return (
    <Suspense fallback={null}>
      <UpdateFrequencyModule
        title={block.title.trim() || undefined}
        style={block.style ?? "bars"}
      />
    </Suspense>
  );
}
