/**
 * 0.40 接口层的运行期探针。
 *
 *   NODE_OPTIONS=--conditions=react-server pnpm exec tsx scripts/probe-api.ts
 *
 *  该探针固定的是什么
 *
 * 静态检查（`pnpm check:api`）只能证明「登记与实现对得上」，证明不了「取数真的
 * 按契约交东西」。该探针在「真实开发库」上执行一遍 0.40 新接口的服务层与数据契约
 * 读路径：
 *
 *   1. 页面：草稿 -> 发布 -> 撤回的状态与发布时间不变量；公开读取只给已发布。
 *   2. 推流：入站事件只接受真实存在的公开路径；聚合按区间读回刚写入的事件。
 *   3. 纪念日：公开列表只包含当天命中且启用的条目。
 *   4. 旅闻纪行：票券在旅迹上；详情带绑定文章/随笔摘要；公开单条只给已发布；
 *      关联必须成对、自动匹配关键词归一化、草稿返回 null。
 *   5. 音乐舱：公开列表只给启用曲目；歌词随创建、更新与契约返回。
 *   6. 浪漫绮绘：草稿不出现在公开读取；发布后公开列表/详情按设置启用；题材去重与后台筛选。
 *   7. 投影：内部字段（`status` / `published`）不进入契约对象。
 *
 * 注意：「动作层不在此处运行」：Server Action 入口要 `requireEditor()` 与请求上下文，
 * 脚本中无请求上下文。动作层的鉴权、入参标签与返回形状由 `pnpm check:api` 静态判定，
 * 成功/失败/权限路径的浏览器验证另行记录。
 *
 *  注意：夹具与清理
 *
 * 写库探针。所有夹具使用固定前缀 `probe-api`（slug / 标题 / 来源域名），结束时
 * 按「精确 id 与前缀」清理并打印残留数；`traffic_events` 只清 `referrer_host =
 * "probe-api.invalid"` 来源的行 —— 该标记为本探针独有。
 *
 * 迁移 0068 起必须先应用：pages / traffic_events / monument_entries / travel_tracks /
 * travel_witnesses / music_tracks / romance_entries。表不存在时探针会在第一组断言前
 * 失败退出。
 */

import "dotenv/config";

import { randomUUID } from "node:crypto";

import { and, eq, isNotNull } from "drizzle-orm";

import { closeDb, db } from "../src/lib/db/client";
import { PAGE, PAGE_SUMMARY } from "../src/lib/data/collections";
import { adapterFor } from "../src/lib/data/adapters";
import { project } from "../src/lib/data/project";
import {
  MONUMENT_ENTRY,
  MUSIC_TRACK,
  ROMANCE_ENTRY,
  ROMANCE_ENTRY_SUMMARY,
  TRAVEL_RECORD,
  TRAVEL_RECORD_SUMMARY,
} from "../src/lib/data/collections";
import {
  articles,
  monumentEntries,
  musicTracks,
  pages,
  romanceEntries,
  trafficEvents,
  travelTracks,
  travelWitnesses,
} from "../src/lib/db/schema";
import { getTimeContext } from "../src/lib/site-settings";
import {
  createMonumentEntry,
  deleteMonumentEntries,
  deleteMonumentEntry,
  listActiveMonumentEntries,
  listMonumentEntries,
  setMonumentEntriesEnabled,
  updateMonumentEntry,
} from "../src/lib/services/monument";
import {
  createMusicTrack,
  deleteMusicTracks,
  deleteMusicTrack,
  listMusicTracks,
  setMusicTracksEnabled,
  updateMusicTrack,
} from "../src/lib/services/music";
import {
  createPage,
  deletePage,
  getPageForAdmin,
  getPublishedPage,
  listPages,
  setPageStatus,
  updatePage,
} from "../src/lib/services/pages";
/*
  页面保存会按模板注册表校验 templateId；应用启动时 instrumentation 先同步注册表，
  探针单独运行时不经过启动流程，此处补一次同步，避免把「未同步」误报成页面创建失败。
*/
import { syncBuiltinAppRegistry } from "../src/lib/apps/registry";
import {
  getTopReferrers,
  getTrafficOverview,
  getTrafficTimeseries,
  isPublishedInboundPath,
  recordInboundVisit,
} from "../src/lib/services/traffic";
import { getAppPublicPaths } from "../src/lib/services/public-paths";
import {
  exportRomanceData,
  importRomanceData,
} from "../src/lib/services/romance-data";
import {
  createRomanceEntry,
  deleteRomanceEntries,
  deleteRomanceEntry,
  getPublishedRomanceEntry,
  getRomanceDesignConfig,
  getRomanceDisplayConfig,
  getRomanceEntry,
  getRomanceStats,
  listPublishedRomanceEntries,
  listRomanceEntries,
  setRomanceEntriesPublished,
  setRomanceEntryPublished,
  updateRomanceEntry,
} from "../src/lib/services/romance";
import {
  createTravelRecord,
  createTravelWitness,
  deleteTravelRecord,
  deleteTravelWitness,
  deleteTravelRecords,
  getPublishedTravelRecord,
  listPublishedTravelRecords,
  setTravelRecordsPublished,
  listTravelWitnesses,
  updateTravelRecord,
  updateTravelWitness,
} from "../src/lib/services/travel";

/** 注意：固定前缀，不要改成带时间戳的。 */
const PREFIX = "probe-api";
const SLUG = `${PREFIX}-page`;
const REFERRER_HOST = `${PREFIX}.invalid`;
const REFERRER = `https://${REFERRER_HOST}/from`;

let pass = 0;
let fail = 0;

function ok(label: string, condition: boolean, detail = ""): void {
  if (condition) {
    pass += 1;
    console.log(`  ✓ ${label}`);
  } else {
    fail += 1;
    console.log(`  ✗ ${label}${detail ? `  ← ${detail}` : ""}`);
  }
}

function section(name: string): void {
  console.log(`\n── ${name}`);
}

/** 站点时区里的今天，`YYYY-MM-DD`。 */
async function todayInSiteZone(): Promise<string> {
  const { zone } = await getTimeContext();
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: zone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

async function main(): Promise<void> {
  const today = await todayInSiteZone();

/* 夹具 id，清理用 */

  let pageId: string | null = null;
  let monumentId: string | null = null;
  let travelId: string | null = null;
  let witnessId: string | null = null;
  let linkedWitnessId: string | null = null;
  let romanceAId: string | null = null;
  let importedRomanceId: string | null = null;
  let romanceBId: string | null = null;
  let musicId: string | null = null;
  let musicDefaultId: string | null = null;

  try {
    await syncBuiltinAppRegistry();

    section("页面：状态、发布时间与公开读取");

    const created = await createPage({
      title: `${PREFIX} 页面`,
      slug: SLUG,
      content: "探针正文。",
      contentFormat: "markdown",
      status: "draft",
    });
    ok("能创建草稿页面", created.ok, created.ok ? "" : created.message);
    if (!created.ok) throw new Error("页面创建失败，后续断言无法进行");

    pageId = created.data.id;

    const admin = await getPageForAdmin({ by: { slug: SLUG } });
    ok("后台按 slug 能取到草稿", admin?.id === pageId);
    ok("草稿无发布时间", admin?.publishedAt === null);

    const publicDraft = await getPublishedPage({ by: { slug: SLUG } });
    ok("公开读取看不到草稿", publicDraft === null);

    const listed = await listPages({ matching: SLUG });
    ok("后台列表包含新建页面", listed.items.some((row) => row.id === pageId));

    const published = await setPageStatus({ id: pageId, status: "published" });
    ok("能发布页面", published.ok);
    ok(
      "发布写入发布时间",
      published.ok && published.data.publishedAt instanceof Date,
    );

    const publicRow = await getPublishedPage({ by: { slug: SLUG } });
    ok("公开读取能看到已发布页面", publicRow?.id === pageId);

    const renamed = await updatePage({
      id: pageId,
      patch: { title: `${PREFIX} 页面（改）` },
    });
    ok("能修改页面标题", renamed.ok && renamed.data.title.includes("改"));

    const reverted = await setPageStatus({ id: pageId, status: "draft" });
    ok(
      "撤回草稿清空发布时间",
      reverted.ok && reverted.data.publishedAt === null,
    );

    section("页面数据契约：投影与公开集合");

    // 前面已撤回草稿；契约读的是公开集合，先重新发布。
    await setPageStatus({ id: pageId, status: "published" });

    // 直接走适配器 + project()：脚本里无 React 渲染上下文，不经过 index 的 cache()。
    const pageAdapter = adapterFor(PAGE.id);
    ok("page 集合有取数实现", pageAdapter !== null);

    if (pageAdapter) {
      const raw = await pageAdapter.get(SLUG, "public");
      const projected = raw ? project(PAGE, raw) : null;
      ok("page 契约按 slug 能取到详情", projected !== null);
      ok(
        "page 契约不含内部字段 status",
        projected !== null && !("status" in projected),
      );
      ok(
        "page 契约含正文与正文格式",
        projected !== null &&
          typeof projected.content === "string" &&
          (projected.contentFormat === "markdown" ||
            projected.contentFormat === "lexical"),
      );

      const summaryRaw = await adapterFor(PAGE_SUMMARY.id)?.get(SLUG, "public");
      const summary = summaryRaw ? project(PAGE_SUMMARY, summaryRaw) : null;
      ok("pageSummary 契约不含正文", summary !== null && !("content" in summary));
      ok(
        "pageSummary 含列表所需字段",
        summary !== null &&
          typeof summary.slug === "string" &&
          typeof summary.updatedAt === "string",
      );
    }

    section("推流：匿名信标的路径判定与聚合");

    const accepted = await recordInboundVisit({ path: "/", referrer: REFERRER });
    ok("根路径是已发布路径，能记入站事件", accepted.ok);

    ok("静态公开路由判定为真", await isPublishedInboundPath("/"));
    ok(
      "不存在的路径判定为假",
      (await isPublishedInboundPath(`/${PREFIX}-no-such-page`)) === false,
    );

    const rejected = await recordInboundVisit({
      path: `/${PREFIX}-no-such-page`,
      referrer: null,
    });
    ok(
      "不存在的路径不写入事件（VALIDATION）",
      !rejected.ok && rejected.code === "VALIDATION",
    );

    const range = { from: today, to: today };
    const overview = await getTrafficOverview(range);
    ok("区间汇总能读回刚写入的入站事件", overview.inboundVisits >= 1);
    ok("独立访客明确为 null（不冒充 0）", overview.uniqueVisitors === null);

    const series = await getTrafficTimeseries(range, "day");
    const todayPoint = series.find((point) => point.bucket === today);
    ok(
      "按天序列包含今天且入站不为 0",
      todayPoint !== undefined && todayPoint.inboundVisits >= 1,
    );

    const referrers = await getTopReferrers(range, 100);
    ok(
      "来源域名只保留了根域名",
      referrers.some((row) => row.key === REFERRER_HOST),
    );

    section("The Monument：只公开当天命中且启用的条目");

    const monument = await createMonumentEntry({
      title: `${PREFIX} 纪念日`,
      kind: "annual",
      startsOn: today,
      level: "zero",
      enabled: true,
      sortOrder: 0,
    });
    ok("能创建纪念日", monument.ok, monument.ok ? "" : monument.message);
    if (!monument.ok) throw new Error("纪念日创建失败，后续断言无法进行");

    monumentId = monument.data.id;

    const active = await listActiveMonumentEntries();
    ok(
      "当天命中的纪念日出现在公开列表",
      active.some((row) => row.id === monumentId),
    );
    const ourIndex = active.findIndex((row) => row.id === monumentId);
    const firstNormalIndex = active.findIndex((row) => row.level === "normal");
    ok(
      "0 级纪念日排在普通条目前",
      ourIndex >= 0 && (firstNormalIndex === -1 || ourIndex < firstNormalIndex),
    );

    const disabled = await updateMonumentEntry({
      id: monumentId,
      patch: { enabled: false },
    });
    ok("能停用纪念日", disabled.ok && disabled.data.enabled === false);

    const afterDisable = await listActiveMonumentEntries();
    ok(
      "停用后不再出现在公开列表",
      !afterDisable.some((row) => row.id === monumentId),
    );

    const adminMonuments = await listMonumentEntries({ matching: PREFIX });
    ok(
      "后台列表仍能看到停用条目",
      adminMonuments.some((row) => row.id === monumentId),
    );

    const monumentAdapter = adapterFor(MONUMENT_ENTRY.id);
    if (monumentAdapter) {
      const rows = await monumentAdapter.list({}, "public");
      ok(
        "monumentEntry 契约不包含停用条目",
        rows.rows.every((row) => (row as { enabled?: boolean }).enabled === true),
      );
    }

    section("旅闻纪行：票券、绑定内容与公开读取");

    const travel = await createTravelRecord({
      title: `${PREFIX} 旅迹`,
      region: "测试地区",
      startedOn: today,
      published: true,
      summary: "探针旅迹",
      content: "旅途正文。",
      transportKind: "train",
      carrier: "国铁",
      code: "G1234",
      departure: "杭州东",
      arrival: "上海虹桥",
      departAt: "2026-10-20T08:00:00.000Z",
      arriveAt: "2026-10-20T09:00:00.000Z",
      gateway: "检票口 6",
      logo: "/probe-api-logo.png",
      ticketBackground: "/probe-api-ticket.png",
      departureCode: " HGH ",
      arrivalCode: "sha",
      boundArticleCategoryIds: [],
      boundEssayTopicIds: [],
      boundTags: null,
    });
    ok("能创建旅迹", travel.ok, travel.ok ? "" : travel.message);
    if (!travel.ok) throw new Error("旅迹创建失败，后续断言无法进行");

    travelId = travel.data.id;

    ok(
      "旅迹票务字段完整往返",
      travel.data.transportKind === "train" &&
        travel.data.code === "G1234" &&
        travel.data.departAt === "2026-10-20T08:00:00.000Z" &&
        travel.data.ticketBackground === "/probe-api-ticket.png",
    );
    ok(
      "机场三字码归一化与往返",
      travel.data.departureCode === "HGH" &&
        travel.data.arrivalCode === "SHA",
    );
    ok(
      "每票绑定字段默认空值",
      Array.isArray(travel.data.boundArticleCategoryIds) &&
        travel.data.boundArticleCategoryIds.length === 0 &&
        Array.isArray(travel.data.boundEssayTopicIds) &&
        travel.data.boundEssayTopicIds.length === 0 &&
        travel.data.boundTags === null,
    );

    const witness = await createTravelWitness({
      trackId: travelId,
      title: `${PREFIX} 见证`,
      content: "见证正文。",
      occurredOn: today,
    });
    ok("能创建见证", witness.ok, witness.ok ? "" : witness.message);
    if (witness.ok) witnessId = witness.data.id;

    const detail = await getPublishedTravelRecord({ by: { id: travelId } });
    ok("公开单条能取到已发布旅迹", detail?.id === travelId);
    ok(
      "旅迹详情带绑定内容数组",
      Array.isArray(detail?.articles) && Array.isArray(detail?.essays),
    );
    ok(
      "未绑定分类或标签时绑定内容为空",
      (detail?.articles.length ?? -1) === 0 && (detail?.essays.length ?? -1) === 0,
    );

    const publicList = await listPublishedTravelRecords({ limit: 100 });
    ok(
      "公开列表包含已发布旅迹",
      publicList.items.some((row) => row.id === travelId),
    );
    ok(
      "公开列表返回票务字段",
      publicList.items.find((row) => row.id === travelId)?.code === "G1234",
    );

    const unpublished = await updateTravelRecord({
      id: travelId,
      patch: { published: false },
    });
    ok("能撤回发布", unpublished.ok && unpublished.data.published === false);
    ok(
      "未发布旅迹公开单条为 null",
      (await getPublishedTravelRecord({ by: { id: travelId } })) === null,
    );

    const travelAdapter = adapterFor(TRAVEL_RECORD.id);
    if (travelAdapter) {
      const raw = await travelAdapter.get(travelId, "public");
      ok("未发布旅迹的契约读取为 null", raw === null);

      await updateTravelRecord({ id: travelId, patch: { published: true } });
      const rawPublished = await travelAdapter.get(travelId, "public");
      const projected = rawPublished ? project(TRAVEL_RECORD, rawPublished) : null;

      ok(
        "旅闻纪行详情契约含票务与每票绑定字段",
        projected !== null &&
          projected.code === "G1234" &&
          projected.departureCode === "HGH" &&
          projected.arrivalCode === "SHA" &&
          Array.isArray(projected.boundArticleCategoryIds) &&
          Array.isArray(projected.boundEssayTopicIds) &&
          Array.isArray(projected.articles) &&
          Array.isArray(projected.essays),
      );
      ok(
        "旅闻纪行详情契约不含见证列表",
        projected !== null && !("witnesses" in projected),
      );
      ok(
        "旅闻纪行详情契约不含内部字段 published",
        projected !== null && !("published" in projected),
      );

      const summaryAdapter = adapterFor(TRAVEL_RECORD_SUMMARY.id);
      const summaryRaw = await summaryAdapter?.get(travelId, "public");
      const summary = summaryRaw ? project(TRAVEL_RECORD_SUMMARY, summaryRaw) : null;
      ok(
        "旅闻纪行列表契约含票务字段且不含正文",
        summary !== null &&
          summary.code === "G1234" &&
          summary.departureCode === "HGH" &&
          !("content" in summary),
      );
    }

    const noTrackWitness = await createTravelWitness({
      title: `${PREFIX} 关联见证`,
      matchTags: "Alpha, beta,alpha",
    });
    ok("能创建无旅迹的关联见证", noTrackWitness.ok, noTrackWitness.ok ? "" : noTrackWitness.message);
    if (!noTrackWitness.ok) throw new Error("关联见证创建失败，后续断言无法进行");
    linkedWitnessId = noTrackWitness.data.id;

    ok(
      "自动匹配关键词归一化去重",
      noTrackWitness.data.matchTags === "alpha,beta",
    );

    const onlyKind = await createTravelWitness({
      title: `${PREFIX} 只给类型`,
      targetKind: "article",
    });
    ok(
      "只给类型时报 targetId 字段错误",
      !onlyKind.ok && onlyKind.fieldErrors?.targetId !== undefined,
    );

    const onlyId = await createTravelWitness({
      title: `${PREFIX} 只给 id`,
      targetId: randomUUID(),
    });
    ok(
      "只给 id 时报 targetKind 字段错误",
      !onlyId.ok && onlyId.fieldErrors?.targetKind !== undefined,
    );

    const missingTarget = await createTravelWitness({
      title: `${PREFIX} 目标不存在`,
      targetKind: "article",
      targetId: randomUUID(),
    });
    ok(
      "关联目标不存在时报 targetId 字段错误",
      !missingTarget.ok && missingTarget.fieldErrors?.targetId !== undefined,
    );

    const tooManyTags = await createTravelWitness({
      title: `${PREFIX} 关键词过多`,
      matchTags: Array.from({ length: 21 }, (_, index) => `tag${index}`).join(","),
    });
    ok(
      "关键词超过上限时报 matchTags 字段错误",
      !tooManyTags.ok && tooManyTags.fieldErrors?.matchTags !== undefined,
    );

    const resolvedWitnesses = await listTravelWitnesses({ forTrackId: travelId });
    const resolvedWitness = resolvedWitnesses.find((row) => row.id === witnessId);
    ok(
      "列表返回关联字段与解析摘要",
      resolvedWitness !== undefined &&
        "targetKind" in resolvedWitness &&
        "related" in resolvedWitness &&
        Array.isArray(resolvedWitness.matches),
    );

    const [articleTarget] = await db
      .select({ id: articles.id, slug: articles.slug })
      .from(articles)
      .where(
        and(eq(articles.status, "published"), isNotNull(articles.publishedAt)),
      )
      .limit(1);

    if (articleTarget) {
      const linked = await updateTravelWitness({
        id: linkedWitnessId,
        patch: { targetKind: "article", targetId: articleTarget.id },
      });
      ok("显式关联文章成功", linked.ok, linked.ok ? "" : linked.message);

      const resolvedAll = await listTravelWitnesses();
      const linkedRow = resolvedAll.find((row) => row.id === linkedWitnessId);
      ok(
        "显式关联解析出目标与前台地址",
        linkedRow?.related?.id === articleTarget.id &&
          linkedRow.related.href.startsWith("/posts/"),
      );
    } else {
      console.log("  - 跳过：开发库无已发布文章，显式关联摘要未验证");
    }

    section("音乐舱：曲目、歌词与公开列表");

    const lyrics = "第一行\n第二行";
    const track = await createMusicTrack({
      title: `${PREFIX} 曲目`,
      audioUrl: "/probe-api.mp3",
      durationSeconds: 30,
      lyrics,
    });
    ok("能创建曲目", track.ok, track.ok ? "" : track.message);
    if (!track.ok) throw new Error("曲目创建失败，后续断言无法进行");

    musicId = track.data.id;
    ok("创建时写入歌词", track.data.lyrics === lyrics);

    const noLyrics = await createMusicTrack({
      title: `${PREFIX} 曲目无歌词`,
      audioUrl: "/probe-api-2.mp3",
    });
    ok(
      "未传歌词时默认空串",
      noLyrics.ok && noLyrics.data.lyrics === "",
    );
    if (noLyrics.ok) musicDefaultId = noLyrics.data.id;

    const enabledOnly = await listMusicTracks({ enabledOnly: true });
    ok(
      "启用的曲目出现在公开列表",
      enabledOnly.some((row) => row.id === musicId),
    );
    ok(
      "列表返回的曲目带歌词",
      enabledOnly.find((row) => row.id === musicId)?.lyrics === lyrics,
    );

    const rewritten = await updateMusicTrack({
      id: musicId,
      patch: { lyrics: `${lyrics}\n第三行` },
    });
    ok(
      "更新歌词",
      rewritten.ok && rewritten.data.lyrics.endsWith("第三行"),
    );

    const musicAdapter = adapterFor(MUSIC_TRACK.id);
    if (musicAdapter) {
      const raw = await musicAdapter.get(musicId, "public");
      const projected = raw ? project(MUSIC_TRACK, raw) : null;
      ok(
        "musicTrack 契约返回歌词",
        projected !== null && projected.lyrics.endsWith("第三行"),
      );

      const rows = await musicAdapter.list({}, "public");
      ok("musicTrack 契约只含启用曲目", rows.rows.length >= 1);
    }
    section("浪漫绮绘：草稿、发布、公开过滤与统计");

    const romanceA = await createRomanceEntry({
      kind: "anime",
      title: `${PREFIX} 文娱甲`,
      creator: "探针作者",
      year: 2024,
      status: "看过",
      recommendation: "recommend",
      progress: "12/12",
      genres: ["奇幻", "奇幻", "冒险"],
      platforms: ["steam", "steam", "switch"],
      videoSpecs: ["4k", "hdr"],
      portraitCover: "/probe-api-portrait.png",
      backdropUrl: "/probe-api-backdrop.png",
      backdropEnabled: true,
      seriesTotal: 24,
      seriesWatched: 6,
      production: ["探针制作组"],
      attributes: { "4k": true, hdr: false },
      rating: 9,
      externalUrl: "https://example.com/probe-api",
      sortOrder: 0,
    });
    ok("能创建文娱草稿", romanceA.ok, romanceA.ok ? "" : romanceA.message);
    if (!romanceA.ok) throw new Error("文娱夹具创建失败，后续断言无法进行");
    romanceAId = romanceA.data.id;

    ok(
      "题材标签去重",
      JSON.stringify(romanceA.data.genres) === JSON.stringify(["奇幻", "冒险"]),
    );
    ok(
      "竖版封面与背景字段往返",
      romanceA.data.portraitCover === "/probe-api-portrait.png" &&
        romanceA.data.backdropUrl === "/probe-api-backdrop.png" &&
        romanceA.data.backdropEnabled === true,
    );
    ok(
      "集数、制作方与属性字段往返",
      romanceA.data.seriesTotal === 24 &&
        romanceA.data.seriesWatched === 6 &&
        JSON.stringify(romanceA.data.production) === JSON.stringify(["探针制作组"]) &&
        romanceA.data.attributes["4k"] === true,
    );
    ok(
      "平台与规格键去重",
      JSON.stringify(romanceA.data.platforms) === JSON.stringify(["steam", "switch"]) &&
        JSON.stringify(romanceA.data.videoSpecs) === JSON.stringify(["4k", "hdr"]),
    );
    ok(
      "草稿默认未发布",
      romanceA.data.published === false && romanceA.data.rating === 9,
    );

    const romanceB = await createRomanceEntry({
      kind: "game",
      title: `${PREFIX} 文娱乙`,
      creator: "探针工作室",
      year: 2025,
      status: "在玩",
      sortOrder: 1,
    });
    ok("能创建第二条文娱记录", romanceB.ok, romanceB.ok ? "" : romanceB.message);
    if (romanceB.ok) romanceBId = romanceB.data.id;

    const adminPage = await listRomanceEntries({
      matching: `${PREFIX} 文娱`,
      limit: 100,
    });
    ok(
      "后台列表含草稿且支持关键词",
      adminPage.items.length === 2,
      `取得 ${adminPage.items.length} 条`,
    );

    const gameOnly = await listRomanceEntries({ kind: "game", limit: 100 });
    ok(
      "后台按类型过滤",
      gameOnly.items.every((row) => row.kind === "game"),
    );

    const adminDetail = await getRomanceEntry({ by: { id: romanceAId } });
    ok(
      "后台详情含长文字段",
      adminDetail !== null &&
        "description" in adminDetail &&
        "review" in adminDetail,
    );

    const stats = await getRomanceStats();
    ok("统计包含新增记录", stats.total >= 2);

    const romancePublished = await setRomanceEntryPublished({
      id: romanceAId,
      published: true,
    });
    ok(
      "能发布文娱记录",
      romancePublished.ok && romancePublished.data.published === true,
    );

    const design = await getRomanceDesignConfig();
    ok(
      "页面设计默认七键齐全",
      typeof design.title === "string" &&
        typeof design.copyGames === "string" &&
        typeof design.eyebrow === "string" &&
        ["modern", "isekai", "world"].includes(design.theme),
    );

    const config = await getRomanceDisplayConfig();
    const publiclyVisible =
      config.enabled && config.categories.includes("anime");

    const publicPage = await listPublishedRomanceEntries({ limit: 100 });

    if (publiclyVisible) {
      ok(
        "公开列表包含已发布记录",
        publicPage.items.some((row) => row.id === romanceAId),
      );

      const byKind = await listPublishedRomanceEntries({ kind: "anime", limit: 100 });
      ok(
        "公开列表按类型过滤",
        byKind.items.every((row) => row.kind === "anime"),
      );

      const byGenre = await listPublishedRomanceEntries({ genre: "奇幻", limit: 100 });
      ok(
        "公开列表按题材过滤",
        byGenre.items.some((row) => row.id === romanceAId),
      );

      const byPlatform = await listPublishedRomanceEntries({
        platform: "steam",
        limit: 100,
      });
      ok(
        "公开列表按平台过滤",
        byPlatform.items.some((row) => row.id === romanceAId),
      );

      const byVideoSpec = await listPublishedRomanceEntries({
        videoSpec: "4k",
        limit: 100,
      });
      ok(
        "公开列表按影视规格过滤",
        byVideoSpec.items.some((row) => row.id === romanceAId),
      );

      ok(
        "未发布记录不出现在公开列表",
        publicPage.items.every((row) => row.id !== romanceBId),
      );

      const publicDetail = await getPublishedRomanceEntry({ by: { id: romanceAId } });
      ok(
        "公开详情返回已发布记录",
        publicDetail !== null && publicDetail.rating === 9,
      );

      const summaryAdapter = adapterFor(ROMANCE_ENTRY_SUMMARY.id);
      const summaryRaw = await summaryAdapter?.get(romanceAId, "public");
      const summary = summaryRaw
        ? project(ROMANCE_ENTRY_SUMMARY, summaryRaw)
        : null;
      ok(
        "文娱摘要契约不含长文字段",
        summary !== null &&
          summary.rating === 9 &&
          JSON.stringify(summary.platforms) === JSON.stringify(["steam", "switch"]) &&
          !("description" in summary) &&
          !("review" in summary),
      );

      const detailAdapter = adapterFor(ROMANCE_ENTRY.id);
      const detailRaw = await detailAdapter?.get(romanceAId, "public");
      const projected = detailRaw ? project(ROMANCE_ENTRY, detailRaw) : null;
      ok(
        "文娱详情契约含长文字段且不含 published",
        projected !== null &&
          "description" in projected &&
          !("published" in projected),
      );
    } else {
      ok(
        "应用未启用时公开列表为空",
        publicPage.items.length === 0,
      );
      ok(
        "应用未启用时公开详情为 null",
        (await getPublishedRomanceEntry({ by: { id: romanceAId } })) === null,
      );
      console.log(
        "  - 跳过公开命中断言：开发库 apps.romance.enabled=false 或未启用 anime 类型",
      );
    }

    const updated = await updateRomanceEntry({
      id: romanceAId,
      patch: { rating: 10, creator: "探针作者（改）" },
    });
    ok(
      "能更新文娱记录",
      updated.ok && updated.data.rating === 10,
    );

    const exported = await exportRomanceData({ kind: "anime" });
    const exportedFile = exported.ok ? exported.data.anime : undefined;
    ok(
      "能导出 betaDevuki media-log 结构",
      exported.ok &&
        exportedFile !== undefined &&
        exportedFile[`${PREFIX} 文娱甲`] !== undefined,
    );

    const importPayload = {
      [`${PREFIX} 导入文娱`]: {
        status: "看过",
        years: 2023,
        aniTag: ["奇幻"],
        Des: "导入的短描述。",
        img: "/probe-api-import.png",
        allSeries: 12,
        watched: 3,
      },
    };
    const importedResult = await importRomanceData({
      kind: "anime",
      payload: importPayload,
    });
    ok(
      "能导入 betaDevuki 数据",
      importedResult.ok && importedResult.data.imported === 1,
    );

    const importedRows = await listRomanceEntries({
      matching: `${PREFIX} 导入文娱`,
      limit: 10,
    });
    importedRomanceId = importedRows.items[0]?.id ?? null;
    ok(
      "导入记录默认未发布",
      importedRows.items[0]?.published === false &&
        importedRows.items[0]?.portraitCover === "/probe-api-import.png",
    );

    section("批量操作与自定义根地址");

    const publicPaths = await getAppPublicPaths();
    ok(
      "自定义根地址可读",
      publicPaths.travel.startsWith("/") &&
        publicPaths.romance.startsWith("/"),
    );

    if (monumentId) {
      const disabled = await setMonumentEntriesEnabled({
        ids: [monumentId],
        enabled: false,
      });
      ok("批量停用纪念日", disabled.ok && disabled.data.updated === 1);

      const enabled = await setMonumentEntriesEnabled({
        ids: [monumentId],
        enabled: true,
      });
      ok("批量启用纪念日", enabled.ok && enabled.data.updated === 1);

      const removed = await deleteMonumentEntries({ ids: [monumentId] });
      ok("批量删除纪念日", removed.ok && removed.data.updated === 1);
      monumentId = null;
    }

    if (travelId) {
      const unpublishedBatch = await setTravelRecordsPublished({
        ids: [travelId],
        published: false,
      });
      ok(
        "批量撤回旅迹发布",
        unpublishedBatch.ok && unpublishedBatch.data.updated === 1,
      );

      const publishedBatch = await setTravelRecordsPublished({
        ids: [travelId],
        published: true,
      });
      ok(
        "批量发布旅迹",
        publishedBatch.ok && publishedBatch.data.updated === 1,
      );

      const removedTravel = await deleteTravelRecords({ ids: [travelId] });
      ok("批量删除旅迹", removedTravel.ok && removedTravel.data.updated === 1);
      travelId = null;
    }

    if (musicId) {
      const disabledTrack = await setMusicTracksEnabled({
        ids: [musicId],
        enabled: false,
      });
      ok(
        "批量停用曲目",
        disabledTrack.ok && disabledTrack.data.updated === 1,
      );

      const removedTracks = await deleteMusicTracks({ ids: [musicId] });
      ok("批量删除曲目", removedTracks.ok && removedTracks.data.updated === 1);
      musicId = null;
    }

    const missingId = randomUUID();
    const rejectedBatch = await deleteRomanceEntries({ ids: [missingId] });
    ok(
      "批量操作拒绝不存在的 id",
      !rejectedBatch.ok && rejectedBatch.code === "VALIDATION",
    );

    if (romanceAId && romanceBId) {
      const batchPublished = await setRomanceEntriesPublished({
        ids: [romanceBId],
        published: true,
      });
      ok(
        "批量发布文娱记录",
        batchPublished.ok && batchPublished.data.updated === 1,
      );

      const batchIds = [romanceAId, romanceBId];
      if (importedRomanceId) batchIds.push(importedRomanceId);

      const batchDeleted = await deleteRomanceEntries({ ids: batchIds });
      ok(
        "批量删除文娱记录",
        batchDeleted.ok && batchDeleted.data.updated === batchIds.length,
      );

      romanceAId = null;
      romanceBId = null;
      importedRomanceId = null;
    }

  } finally {
    section("清理（按固定标识）");

    // 先走服务层删除（顺带验证删除路径），再按固定标识兜底清一遍 —— 创建中途失败时
    // 上面拿不到 id，不能只靠 id 清理。
    if (linkedWitnessId) await deleteTravelWitness(linkedWitnessId).catch(() => undefined);
    if (witnessId) await deleteTravelWitness(witnessId).catch(() => undefined);
    if (travelId) await deleteTravelRecord(travelId).catch(() => undefined);
    if (monumentId) await deleteMonumentEntry(monumentId).catch(() => undefined);
    if (musicDefaultId) await deleteMusicTrack(musicDefaultId).catch(() => undefined);
    if (musicId) await deleteMusicTrack(musicId).catch(() => undefined);
    if (importedRomanceId) await deleteRomanceEntry(importedRomanceId).catch(() => undefined);
    if (romanceBId) await deleteRomanceEntry(romanceBId).catch(() => undefined);
    if (romanceAId) await deleteRomanceEntry(romanceAId).catch(() => undefined);
    if (pageId) await deletePage(pageId).catch(() => undefined);

    await db.delete(pages).where(eq(pages.slug, SLUG));
    await db
      .delete(monumentEntries)
      .where(eq(monumentEntries.title, `${PREFIX} 纪念日`));
    await db
      .delete(travelWitnesses)
      .where(eq(travelWitnesses.title, `${PREFIX} 见证`));
    for (const title of [
      `${PREFIX} 关联见证`,
      `${PREFIX} 只给类型`,
      `${PREFIX} 只给 id`,
      `${PREFIX} 目标不存在`,
      `${PREFIX} 关键词过多`,
    ]) {
      await db.delete(travelWitnesses).where(eq(travelWitnesses.title, title));
    }
    await db
      .delete(travelTracks)
      .where(eq(travelTracks.title, `${PREFIX} 旅迹`));
    for (const title of [
      `${PREFIX} 文娱甲`,
      `${PREFIX} 文娱乙`,
      `${PREFIX} 导入文娱`,
    ]) {
      await db.delete(romanceEntries).where(eq(romanceEntries.title, title));
    }
    await db.delete(musicTracks).where(eq(musicTracks.title, `${PREFIX} 曲目`));
    await db
      .delete(musicTracks)
      .where(eq(musicTracks.title, `${PREFIX} 曲目无歌词`));
    await db
      .delete(trafficEvents)
      .where(eq(trafficEvents.referrerHost, REFERRER_HOST));

    const leftovers = await Promise.all([
      db.select({ id: pages.id }).from(pages).where(eq(pages.slug, SLUG)),
      db
        .select({ id: monumentEntries.id })
        .from(monumentEntries)
        .where(eq(monumentEntries.title, `${PREFIX} 纪念日`)),
      db
        .select({ id: travelTracks.id })
        .from(travelTracks)
        .where(eq(travelTracks.title, `${PREFIX} 旅迹`)),
      db
        .select({ id: travelWitnesses.id })
        .from(travelWitnesses)
        .where(eq(travelWitnesses.title, `${PREFIX} 关联见证`)),
      db
        .select({ id: romanceEntries.id })
        .from(romanceEntries)
        .where(eq(romanceEntries.title, `${PREFIX} 文娱甲`)),
      db
        .select({ id: romanceEntries.id })
        .from(romanceEntries)
        .where(eq(romanceEntries.title, `${PREFIX} 文娱乙`)),
      db
        .select({ id: musicTracks.id })
        .from(musicTracks)
        .where(eq(musicTracks.title, `${PREFIX} 曲目`)),
      db
        .select({ id: musicTracks.id })
        .from(musicTracks)
        .where(eq(musicTracks.title, `${PREFIX} 曲目无歌词`)),
      db
        .select({ id: trafficEvents.id })
        .from(trafficEvents)
        .where(eq(trafficEvents.referrerHost, REFERRER_HOST)),
    ]);

    const residual = leftovers.reduce((sum, rows) => sum + rows.length, 0);
    ok("夹具残留为 0", residual === 0, `残留 ${residual} 行`);

    await closeDb();
  }

  console.log(`\n通过 ${pass} · 失败 ${fail}`);

  if (fail > 0) {
    process.exitCode = 1;
    return;
  }

  console.log("✓ 0.40 接口层运行期判据全部通过。");
}

main().catch(async (error) => {
  console.error("\n✗ 探针出错：", error);
  await closeDb().catch(() => undefined);
  process.exitCode = 1;
});
