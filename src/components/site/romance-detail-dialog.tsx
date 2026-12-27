"use client";

import { ExternalLinkIcon, StarIcon } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import * as React from "react";

import { Button, buttonVariants } from "@/components/ui/button";
import { SoftModal, SoftModalMedia } from "@/components/ui/soft-modal";
import { fetchRomanceEntry } from "@/lib/actions/romance";
import { EASE } from "@/lib/motion";
import { romanceStatusLabel } from "@/lib/settings/romance-status";
import type { RomanceEntryView } from "@/lib/services/romance";
import { cn } from "@/lib/utils";

import { RomanceMediaIcon } from "./romance-media-icon";
import { WorldFlipModal } from "./romance-world-modal";
import {
  isExternalWorkUrl,
  knownPlatforms,
  knownVideoSpecs,
  ROMANCE_KIND_LABELS,
  ROMANCE_PLATFORM_LABELS,
  ROMANCE_RECOMMENDATION_LABELS,
  ROMANCE_RECOMMENDATION_STYLES,
  ROMANCE_VIDEO_SPEC_LABELS,
  romanceMetaLine,
  romancePlatformIconSrc,
  romanceRatingLabel,
  romanceVideoSpecIconSrc,
  type RomanceCard,
  type RomanceShelfDisplay,
  type RomanceThemeId,
} from "./romance-model";

/**
 * 浪漫绮绘详情弹窗。
 *
 * 现代与异次元主题用通用 SoftModal 的媒体多态；世界主题用同一弹层框架的工业风
 * 多态，并在内容层编排按压、3D 翻面、胶带、标题条展开与正文上浮等动作。所有
 * 动作在减弱动效下退化为直接显示。
 */

type DetailState =
  | { status: "loading" }
  | { status: "ready"; detail: RomanceEntryView }
  | { status: "error" };

function RomanceMediaDescription({ entryId }: { entryId: string }) {
  const [state, setState] = React.useState<DetailState>({ status: "loading" });

  React.useEffect(() => {
    let alive = true;

    void fetchRomanceEntry({ for: entryId, in: "site" }).then((result) => {
      if (!alive) return;
      setState(
        result.ok ? { status: "ready", detail: result.data } : { status: "error" },
      );
    });

    return () => {
      alive = false;
    };
  }, [entryId]);

  if (state.status === "loading") {
    return (
      <div className="mt-5 space-y-2">
        <div className="h-4 w-24 animate-pulse rounded bg-muted" />
        <div className="h-3 w-full animate-pulse rounded bg-muted" />
        <div className="h-3 w-4/5 animate-pulse rounded bg-muted" />
      </div>
    );
  }

  if (state.status === "error") {
    return (
      <p className="mt-5 text-sm text-muted-foreground">
        详情读取失败，稍后可重试。
      </p>
    );
  }

  return (
    <>
      {state.detail.description ? (
        <section className="mt-5">
          <h3 className="text-sm font-medium">简介</h3>
          <p className="mt-2 text-sm leading-relaxed text-muted-foreground whitespace-pre-line">
            {state.detail.description}
          </p>
        </section>
      ) : null}

      {state.detail.review ? (
        <section className="mt-5">
          <h3 className="text-sm font-medium">短评</h3>
          <p className="mt-2 text-sm leading-relaxed text-muted-foreground whitespace-pre-line">
            {state.detail.review}
          </p>
        </section>
      ) : null}
    </>
  );
}

export function RomanceDetailDialog({
  card,
  display,
  theme,
  onClose,
}: {
  card: RomanceCard | null;
  display: RomanceShelfDisplay;
  theme: RomanceThemeId;
  onClose: () => void;
}) {
  if (theme === "world") {
    return <WorldDetailDialog card={card} display={display} onClose={onClose} />;
  }

  return <DefaultDetailDialog card={card} display={display} onClose={onClose} />;
}

function DefaultDetailDialog({
  card,
  display,
  onClose,
}: {
  card: RomanceCard | null;
  display: RomanceShelfDisplay;
  onClose: () => void;
}) {
  const externalUrl =
    card !== null && isExternalWorkUrl(card.externalUrl)
      ? card.externalUrl
      : null;
  const meta = card === null ? "" : romanceMetaLine(card);

  return (
    <SoftModal
      open={card !== null}
      onClose={onClose}
      variant="media"
      width={560}
      label={card?.title ?? "浪漫绮绘详情"}
    >
      {card === null ? null : (
        <SoftModalMedia
          image={
            card.backdropEnabled && card.backdropUrl !== null
              ? card.backdropUrl
              : (card.cover ?? card.portraitCover)
          }
          alt={`${card.title} 封面`}
          kicker={`Collection · ${ROMANCE_KIND_LABELS[card.kind]}`}
          title={card.title}
          year={meta === "" ? null : meta}
          height={240}
          variant="banner"
          footer={
            <div className="flex items-center justify-end gap-2">
              <Button type="button" variant="ghost" size="sm" onClick={onClose}>
                关闭
              </Button>
              {externalUrl === null ? null : (
                <a
                  href={externalUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={buttonVariants({ variant: "outline", size: "sm" })}
                >
                  <ExternalLinkIcon
                    aria-hidden
                    className="size-3.5"
                    data-icon="inline-start"
                  />
                  作品页面
                </a>
              )}
            </div>
          }
        >
          <RomanceMediaBadges card={card} display={display} />
          <RomanceMediaAttributes card={card} />
          <RomanceMediaTags card={card} display={display} />
          <RomanceMediaDescription key={card.id} entryId={card.id} />
        </SoftModalMedia>
      )}
    </SoftModal>
  );
}

function RomanceMediaBadges({
  card,
  display,
}: {
  card: RomanceCard;
  display: RomanceShelfDisplay;
}) {
  const rating = display.showRating ? romanceRatingLabel(card.rating) : null;
  const status = display.showProgress ? romanceStatusLabel(card.status) : null;

  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="rounded-md bg-muted px-2 py-1 text-xs text-muted-foreground">
        {ROMANCE_KIND_LABELS[card.kind]}
      </span>
      {card.recommendation === null ? null : (
        <span
          className={cn(
            "rounded-md px-2 py-1 text-xs font-medium",
            ROMANCE_RECOMMENDATION_STYLES[card.recommendation],
          )}
        >
          {ROMANCE_RECOMMENDATION_LABELS[card.recommendation]}
        </span>
      )}
      {status ? (
        <span className="rounded-md bg-muted px-2 py-1 text-xs text-muted-foreground">
          {status}
        </span>
      ) : null}
      {display.showProgress && card.progress ? (
        <span className="rounded-md bg-muted px-2 py-1 text-xs tabular-nums text-muted-foreground">
          {card.progress}
        </span>
      ) : null}
      {display.showProgress &&
      card.progress === null &&
      card.seriesTotal !== null ? (
        <span className="rounded-md bg-muted px-2 py-1 text-xs tabular-nums text-muted-foreground">
          {card.seriesWatched === null
            ? `共 ${card.seriesTotal} 集`
            : `${card.seriesWatched} / ${card.seriesTotal} 集`}
        </span>
      ) : null}
      {rating === null ? null : (
        <span className="inline-flex items-center gap-1 rounded-md bg-muted px-2 py-1 text-xs text-muted-foreground">
          <StarIcon aria-hidden className="size-3 fill-current text-warning" />
          {rating}
        </span>
      )}
    </div>
  );
}

function RomanceMediaAttributes({ card }: { card: RomanceCard }) {
  const platformIds =
    card.kind === "game" ? knownPlatforms(card.platforms) : [];
  const attributeKeys = Object.entries(card.attributes)
    .filter(([, enabled]) => enabled)
    .map(([key]) => key);
  const specIds = [
    ...knownVideoSpecs(card.videoSpecs),
    ...attributeKeys.filter((key) => romanceVideoSpecIconSrc(key) !== null),
  ].filter((id, index, list) => list.indexOf(id) === index);

  if (
    platformIds.length === 0 &&
    specIds.length === 0 &&
    card.production.length === 0
  ) {
    return null;
  }

  return (
    <div className="mt-3 flex flex-wrap items-center gap-2">
      {card.production.map((name) => (
        <span
          key={name}
          className="inline-flex items-center gap-1.5 rounded-md bg-muted px-2 py-1 text-xs text-muted-foreground"
        >
          制作方 {name}
        </span>
      ))}
      {platformIds.map((id) => {
        const src = romancePlatformIconSrc(id);
        return src === null ? null : (
          <span
            key={id}
            className="inline-flex items-center gap-1.5 rounded-md bg-muted px-2 py-1 text-xs text-muted-foreground"
          >
            <RomanceMediaIcon src={src} className="size-3.5" />
            {ROMANCE_PLATFORM_LABELS[id]}
          </span>
        );
      })}
      {specIds.map((id) => {
        const src = romanceVideoSpecIconSrc(id);
        return src === null ? null : (
          <span
            key={id}
            className="inline-flex items-center gap-1.5 rounded-md bg-muted px-2 py-1 text-xs text-muted-foreground"
          >
            <RomanceMediaIcon src={src} className="size-3.5" />
            {ROMANCE_VIDEO_SPEC_LABELS[
              id as keyof typeof ROMANCE_VIDEO_SPEC_LABELS
            ] ?? id}
          </span>
        );
      })}
    </div>
  );
}

function RomanceMediaTags({
  card,
  display,
}: {
  card: RomanceCard;
  display: RomanceShelfDisplay;
}) {
  if (!display.showTags || card.genres.length === 0) return null;

  return (
    <div className="mt-3 flex flex-wrap gap-1.5">
      {card.genres.map((genre) => (
        <span
          key={genre}
          className="rounded-full bg-muted px-2.5 py-0.5 text-xs text-muted-foreground"
        >
          {genre}
        </span>
      ))}
    </div>
  );
}

/* 世界主题的弹窗                                                              */

/** 字符串种子：FNV-1a，同一条记录每次得到同一组胶带位置与角度。 */
function hashSeed(text: string): number {
  let hash = 2166136261;

  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }

  return hash >>> 0;
}

/** 推进一次线性同余，返回零到一之间的数。 */
function nextUnit(state: number): [number, number] {
  const next = (Math.imul(state, 1664525) + 1013904223) >>> 0;

  return [next, next / 4294967296];
}

type TapeSpec = {
  left?: string;
  right?: string;
  top?: string;
  bottom?: string;
  width: string;
  rotate: number;
  delay: number;
};

const TAPE_EDGES = ["top", "right", "bottom", "left"] as const;

/**
 * 胶带的落点、宽度与倾角。
 *
 * 每条胶带随机选一条海报边贴着，跨过边缘、一头落在海报外；短边倾斜不超过五度。
 * 位置与倾斜由记录 id 作种子，同一条记录每次打开一致。
 */
function buildTapes(seed: number): TapeSpec[] {
  let state = seed;
  const tapes: TapeSpec[] = [];

  for (let index = 0; index < 3; index += 1) {
    let edgeUnit = 0;
    let offsetUnit = 0;
    let tiltUnit = 0;
    [state, edgeUnit] = nextUnit(state);
    [state, offsetUnit] = nextUnit(state);
    [state, tiltUnit] = nextUnit(state);

    const edge = TAPE_EDGES[Math.floor(edgeUnit * TAPE_EDGES.length) % TAPE_EDGES.length];
    const offset = 12 + Math.round(offsetUnit * 64);
    const rotate = Math.round((tiltUnit * 10 - 5) * 10) / 10;
    const width = index === 0 ? "5rem" : "4.25rem";
    const overhang = index === 0 ? "-0.7rem" : "-0.55rem";

    if (edge === "top" || edge === "bottom") {
      tapes.push({
        left: `${offset}%`,
        [edge]: overhang,
        width,
        rotate,
        delay: 0.9 + index * 0.16,
      });
    } else {
      tapes.push({
        [edge]: overhang,
        top: `${offset}%`,
        width,
        rotate,
        delay: 0.9 + index * 0.16,
      });
    }
  }

  return tapes;
}

function WorldTapes({
  seed,
  reduceMotion,
}: {
  seed: number;
  reduceMotion: boolean;
}) {
  return (
    <>
      {buildTapes(seed).map((tape, index) => (
        <motion.span
          key={index}
          aria-hidden
          className="absolute z-10 block h-5 bg-(--rw-tape)"
          style={{
            left: tape.left,
            right: tape.right,
            top: tape.top,
            bottom: tape.bottom,
            width: tape.width,
          }}
          initial={
            reduceMotion
              ? false
              : { opacity: 0, y: -14, rotate: tape.rotate - 7 }
          }
          animate={{ opacity: 1, y: 0, rotate: tape.rotate }}
          transition={
            reduceMotion
              ? { duration: 0 }
              : { delay: tape.delay, duration: 0.32, ease: EASE.entrance }
          }
        />
      ))}
    </>
  );
}

function WorldRibbon({
  icon,
  label,
  index,
  reduceMotion,
}: {
  icon: string | null;
  label: string;
  index: number;
  reduceMotion: boolean;
}) {
  const delay = 1.15 + index * 0.18;

  return (
    <motion.span
      className="romance-world-ribbon"
      initial={reduceMotion ? false : { opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={reduceMotion ? { duration: 0 } : { delay, duration: 0.1 }}
    >
      {reduceMotion ? null : (
        <>
          <motion.span
            aria-hidden
            className="romance-world-ribbon-sweep bg-(--rw-accent)"
            initial={{ scaleX: 0 }}
            animate={{ scaleX: 1 }}
            transition={{ delay, duration: 0.26, ease: EASE.entrance }}
          />
          <motion.span
            aria-hidden
            className="romance-world-ribbon-sweep bg-(--rw-ink)"
            initial={{ scaleX: 0 }}
            animate={{ scaleX: 1 }}
            transition={{ delay: delay + 0.1, duration: 0.22, ease: EASE.entrance }}
          />
        </>
      )}

      <motion.span
        className="romance-world-ribbon-content overflow-hidden"
        initial={reduceMotion ? false : { x: 34, opacity: 0 }}
        animate={{ x: 0, opacity: 1 }}
        transition={
          reduceMotion
            ? { duration: 0 }
            : { delay: delay + 0.06, duration: 0.3, ease: EASE.entrance }
        }
      >
        {icon === null ? null : (
          <RomanceMediaIcon src={icon} className="size-3.5" />
        )}
        <span>{label}</span>
      </motion.span>
    </motion.span>
  );
}

function WorldDetailDialog({
  card,
  display,
  onClose,
}: {
  card: RomanceCard | null;
  display: RomanceShelfDisplay;
  onClose: () => void;
}) {
  const reduceMotion = useReducedMotion() ?? false;

  /*
    关闭时父层立刻把 card 置空，但反向翻转还需持续约七百毫秒。记住最后一张卡片，
    翻转全程都能看到封面，而不是退回空黑块。
  */
  const [shownCard, setShownCard] = React.useState<RomanceCard | null>(card);

  React.useEffect(() => {
    if (card === null) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- 关闭动画期间需要沿用上一张卡片，登记后供渲染继续使用
    setShownCard(card);
  }, [card]);

  const externalUrl =
    shownCard !== null && isExternalWorkUrl(shownCard.externalUrl)
      ? shownCard.externalUrl
      : null;
  const rating = display.showRating
    ? romanceRatingLabel(shownCard?.rating ?? null)
    : null;
  const status = display.showProgress ? romanceStatusLabel(shownCard?.status) : null;
  const platformIds =
    shownCard !== null && shownCard.kind === "game"
      ? knownPlatforms(shownCard.platforms)
      : [];
  const specIds =
    shownCard !== null && shownCard.kind === "movie"
      ? knownVideoSpecs(shownCard.videoSpecs)
      : [];
  const seed = hashSeed(shownCard?.id ?? "romance");

  const ribbons = [
    ...platformIds.map((id) => ({
      key: `platform-${id}`,
      label: ROMANCE_PLATFORM_LABELS[id],
      icon: romancePlatformIconSrc(id),
    })),
    ...specIds.map((id) => ({
      key: `spec-${id}`,
      label: ROMANCE_VIDEO_SPEC_LABELS[id],
      icon: romanceVideoSpecIconSrc(id),
    })),
  ];

  return (
    <WorldFlipModal
      open={card !== null}
      onClose={onClose}
      label={shownCard?.title ?? "浪漫绮绘详情"}
    >
      {shownCard === null ? null : (
        <div className="flex min-h-0 flex-1 flex-col bg-(--rw-surface)">
          <div aria-hidden className="romance-world-band h-2 w-full shrink-0" />

          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
            <div className="px-5 pt-5">
              <div className="relative">
                <motion.div
                  className="romance-world-paper romance-world-age relative overflow-hidden"
                  initial={
                    reduceMotion
                      ? false
                      : {
                          opacity: 0,
                          scale: 1.16,
                          rotate: -3.2,
                          filter:
                            "drop-shadow(0 0 56px rgba(26, 22, 10, 0.42))",
                        }
                  }
                  animate={{
                    opacity: 1,
                    scale: 1,
                    rotate: 0,
                    filter: "drop-shadow(0 2px 6px rgba(26, 22, 10, 0.18))",
                  }}
                  transition={
                    reduceMotion
                      ? { duration: 0 }
                      : { delay: 0.28, duration: 0.68, ease: EASE.entrance }
                  }
                >
                  {shownCard.cover === null ? (
                    <div className="flex h-[236px] flex-col justify-end gap-3 bg-(--rw-surface) p-5">
                      <span
                        aria-hidden
                        className="romance-world-band-quiet h-2 w-24"
                      />
                      <p className="text-2xl font-black leading-tight">
                        {shownCard.title}
                      </p>
                    </div>
                  ) : (
                    // eslint-disable-next-line @next/next/no-img-element -- 封面地址由站主填写
                    <img
                      src={shownCard.cover}
                      alt={`${shownCard.title} 封面`}
                      className="h-[260px] w-full object-cover"
                      style={{
                        filter: "sepia(0.24) saturate(0.8) contrast(1.06)",
                      }}
                    />
                  )}
                </motion.div>
                <WorldTapes seed={seed} reduceMotion={reduceMotion} />
              </div>
            </div>

            <motion.div
              initial={reduceMotion ? false : { width: "0%" }}
              animate={{ width: "100%" }}
              transition={
                reduceMotion
                  ? { duration: 0 }
                  : { delay: 0.62, duration: 0.5, ease: EASE.entrance }
              }
              className="mt-5 overflow-hidden bg-(--rw-ink)"
            >
              <motion.div
                initial={reduceMotion ? false : { x: 56, opacity: 0 }}
                animate={{ x: 0, opacity: 1 }}
                transition={
                  reduceMotion
                    ? { duration: 0 }
                    : { delay: 0.9, duration: 0.36, ease: EASE.entrance }
                }
                className="flex items-center gap-3 px-5 py-3"
              >
                <h3 className="min-w-0 flex-1 truncate text-lg font-black tracking-tight text-(--rw-accent)">
                  {shownCard.title}
                </h3>
                <span className="shrink-0 text-[10px] uppercase tracking-[0.16em] text-(--rw-on-ink)">
                  {ROMANCE_KIND_LABELS[shownCard.kind]}
                </span>
                {status === null ? null : (
                  <span className="shrink-0 text-[10px] uppercase tracking-[0.16em] text-(--rw-on-ink)">
                    {status}
                  </span>
                )}
              </motion.div>
            </motion.div>

            <motion.div
              initial={reduceMotion ? false : { y: 32, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              transition={
                reduceMotion
                  ? { duration: 0 }
                  : { delay: 1, duration: 0.4, ease: EASE.entrance }
              }
              className="space-y-4 px-5 py-5"
            >
              <dl className="grid grid-cols-2 gap-x-4 gap-y-3">
                <div>
                  <dt className="text-[10px] uppercase tracking-[0.18em] text-(--rw-muted)">
                    创作者
                  </dt>
                  <dd className="mt-0.5 text-sm">{shownCard.creator ?? "未标注"}</dd>
                </div>
                <div>
                  <dt className="text-[10px] uppercase tracking-[0.18em] text-(--rw-muted)">
                    年份
                  </dt>
                  <dd className="mt-0.5 text-sm tabular-nums">
                    {shownCard.year ?? "未标注"}
                  </dd>
                </div>
                {display.showProgress && shownCard.progress ? (
                  <div>
                    <dt className="text-[10px] uppercase tracking-[0.18em] text-(--rw-muted)">
                      进度
                    </dt>
                    <dd className="mt-0.5 text-sm tabular-nums">
                      {shownCard.progress}
                    </dd>
                  </div>
                ) : null}
                {rating === null ? null : (
                  <div>
                    <dt className="text-[10px] uppercase tracking-[0.18em] text-(--rw-muted)">
                      评分
                    </dt>
                    <dd className="mt-0.5 inline-flex items-center gap-1 text-sm tabular-nums">
                      <StarIcon
                        aria-hidden
                        className="size-3 fill-current text-(--rw-accent)"
                      />
                      {rating}
                    </dd>
                  </div>
                )}
              </dl>

              {ribbons.length === 0 ? null : (
                <div className="flex flex-wrap gap-1.5">
                  {ribbons.map((ribbon, index) => (
                    <WorldRibbon
                      key={ribbon.key}
                      icon={ribbon.icon}
                      label={ribbon.label}
                      index={index}
                      reduceMotion={reduceMotion}
                    />
                  ))}
                </div>
              )}

              {display.showTags && shownCard.genres.length > 0 ? (
                <div className="flex flex-wrap gap-1.5">
                  {shownCard.genres.map((genre) => (
                    <span
                      key={genre}
                      className="bg-(--rw-surface-raised) px-2 py-1 text-xs"
                    >
                      {genre}
                    </span>
                  ))}
                </div>
              ) : null}

              <div className="border-t border-(--rw-line-soft) pt-4">
                <p className="text-[10px] uppercase tracking-[0.24em] text-(--rw-muted)">
                  {shownCard.recommendation === null
                    ? `${ROMANCE_KIND_LABELS[shownCard.kind]} / ${shownCard.year ?? "—"}`
                    : `${ROMANCE_RECOMMENDATION_LABELS[shownCard.recommendation]} · ${
                        ROMANCE_KIND_LABELS[shownCard.kind]
                      } / ${shownCard.year ?? "—"}`}
                </p>
                <RomanceMediaDescription key={shownCard.id} entryId={shownCard.id} />
              </div>
            </motion.div>
          </div>

          <div className="romance-world-actions flex shrink-0 flex-nowrap items-center justify-end gap-2 px-5 py-4">
            <div className="flex flex-nowrap items-center gap-2">
              {externalUrl === null ? null : (
                <a
                  href={externalUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="romance-world-secondary inline-flex h-11 items-center px-5 text-sm"
                >
                  <ExternalLinkIcon
                    aria-hidden
                    className="mr-1.5 size-3.5"
                    data-icon="inline-start"
                  />
                  作品页面
                </a>
              )}
              <button
                type="button"
                onClick={onClose}
                className="romance-world-primary inline-flex h-11 items-center px-6 text-sm"
              >
                关闭
              </button>
            </div>
          </div>
        </div>
      )}
    </WorldFlipModal>
  );
}
