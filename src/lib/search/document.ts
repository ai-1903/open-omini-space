import "server-only";

import { ARTICLE, ESSAY, MOMENT, PAGE } from "@/lib/data/collections";
import { db } from "@/lib/db";
import { searchPluginDocuments } from "@/lib/db/schema";
import { bodyToPlainText } from "@/lib/lexical/project";

import {
  collectAppPageEntries,
  collectEditorAppDocuments,
  collectPublicAppDocuments,
} from "./apps";
import {
  PUBLIC_FEATURES,
  editorFeatures,
  settingsBlockEntries,
  settingsEntries,
  type SearchFeature,
} from "./features";
import { fetchAll } from "./fetch";
import { deriveTitle, toBody } from "./text";

/**
 * 索引内的一条记录，属于内部形状；对外形状是 contract.ts 的 SearchHit。
 *
 * body 只参与建索引，不出现在结果中：结果给出从正文截取的 snippet。两个形状分开
 * 书写，索引新增字段时不会自动进入对外结果，与契约层禁用 Omit 的纪律相同。
 */
export type SearchDocument = {
  /**
   * 索引内唯一键，带来源前缀（article:<uuid>、essay:<uuid>、page:feature:<id>）。
   *
   * 索引是扁平结构，两条记录同 id 时 MiniSearch 视为同一条（后写入者覆盖先写入
   * 者），表现为部分内容无法搜到，与分词出错症状相同，难以分辨。来源前缀保证同
   * id 不会出现。前缀表示记录来源，不一定等于 kind：随笔命中为 article，而 id
   * 仍以 essay: 开头，原因为两者来自不同表。
   */
  id: string;
  kind: string;
  title: string;
  body: string;
  url: string;
  cover: string | null;
  /**
   * 内容允许被搜到，但不允许被读完。
   *
   * 目前仅随笔使用：私密随笔设密码后详情页需要验证，而搜索结果照常出现。契约层
   * 已经算好该值，索引侧不重复判断可见性。
   */
  locked: boolean;
  /**
   * 记录允许哪些读者看到。
   *
   * public 为公开内容与公开入口；editor 为后台入口与未发布内容。两类记录进入
   * 不同索引：公开索引不含任何 editor 记录。
   */
  scope: "public" | "editor";
  /**
   * 记录属于入口词条，body 存放搜索关键词而非正文。
   *
   * 结果不为入口词条提供摘要：body 只有关键词串，截取结果形如乱码。高亮照常
   * 提供，作用在标题上。独立页面与内容记录的 body 为正文，两类记录的 kind 均可
   * 为 page，无法按 kind 区分。
   */
  entry: boolean;
  /** ISO 字符串。最近优先排序使用该字段；入口词条为空串。 */
  publishedAt: string;
};

/* 内容：文章、随笔、瞬息与独立页面。全部经契约层取数。 */

async function fetchArticles(): Promise<SearchDocument[]> {
  const rows = await fetchAll(ARTICLE);

  return rows.map((row) => ({
    id: `article:${row.id}`,
    kind: "article",
    title: row.title,
    body: toBody(row.plainText),
    url: `/posts/${row.slug}`,
    cover: row.cover?.url ?? null,
    locked: row.requiresEntitlement,
    scope: "public",
    entry: false,
    publishedAt: row.publishedAt ?? row.updatedAt,
  }));
}

/**
 * 随笔命中并入「文章」：用户搜到的是一段文字，不关心后台分类为随笔或文章。旧
 * 地址 ?kind=essay 由 kinds.ts 的别名归一到 article。
 *
 * 私密随笔的正文不进入索引：正文参与匹配时，命中与否本身会泄露读不到的内容。
 * ESSAY 列表在 SQL 中隔离私密正文。公开行用契约的纯文本投影，锁定状态取自
 * isPrivate，索引侧不重复判断可见性。
 */
async function fetchEssays(): Promise<SearchDocument[]> {
  const rows = await fetchAll(ESSAY);

  return rows.map((row) => ({
    id: `essay:${row.id}`,
    kind: "article",
    title: row.title,
    body: row.isPrivate ? "" : toBody(row.plainText),
    url: `/essays/${row.slug}`,
    cover: null,
    locked: row.isPrivate,
    scope: "public",
    entry: false,
    publishedAt: row.publishedAt ?? row.updatedAt,
  }));
}

/** 瞬息无标题，从正文截一行作为标题。 */
async function fetchMoments(): Promise<SearchDocument[]> {
  const rows = await fetchAll(MOMENT);

  return rows.map((row) => ({
    id: `moment:${row.id}`,
    kind: "moment",
    title: deriveTitle(row.content),
    body: toBody(row.content),
    url: `/trice/${row.id}`,
    cover: null,
    locked: false,
    scope: "public",
    entry: false,
    publishedAt: row.publishedAt ?? row.updatedAt,
  }));
}

/**
 * 独立页面。正文按 contentFormat 投影为纯文本：lexical 格式复用与其它出口相同的
 * 投影函数，避免出现第二套解析路径。公开地址为根级 slug。
 */
async function fetchPages(): Promise<SearchDocument[]> {
  // PAGE 通过 listPublishedPages 取数，在 SQL 层排除首页。
  const rows = await fetchAll(PAGE);

  return rows.map((row) => ({
    id: `page:${row.slug}`,
    kind: "page",
    title: row.title,
    body: toBody(bodyToPlainText(row.content, row.contentFormat)),
    url: `/${row.slug}`,
    cover: null,
    locked: false,
    scope: "public",
    entry: false,
    publishedAt: row.publishedAt ?? row.updatedAt,
  }));
}

/* 入口词条：公开站功能、后台导航、设置分组与分节及页内分块、App 页级入口。 */

/**
 * 入口词条转索引记录。
 *
 * 入口的 body 存放关键词，entry 置真，查询层据此跳过摘要。公开索引只放公开入口，
 * 编辑索引另加后台入口；两类入口共用 kind: page。入口无发布时间，publishedAt
 * 给空串，在最近优先排序中落在内容之后。
 */
function toEntryDocument(feature: SearchFeature): SearchDocument {
  return {
    id: `page:${feature.id}`,
    kind: "page",
    title: feature.title,
    body: feature.keywords,
    url: feature.url,
    cover: null,
    locked: false,
    scope: feature.scope,
    entry: true,
    publishedAt: "",
  };
}

async function publicEntryDocuments(): Promise<SearchDocument[]> {
  const appEntries = await collectAppPageEntries();
  return [...PUBLIC_FEATURES, ...appEntries].map(toEntryDocument);
}

function editorEntryDocuments(): SearchDocument[] {
  return [
    ...editorFeatures(),
    ...settingsEntries(),
    ...settingsBlockEntries(),
  ].map(toEntryDocument);
}

/* 插件上报：站外内容由插件写入，按 scope 决定进公开还是编辑索引。 */

/**
 * 插件上报的记录。
 *
 * 正文来自插件，站点只做检索；locked 为真时索引层再清空一次正文。scope 不是 public
 * 的按 editor 处理：来源不可信时落在更小的一份索引里，方向偏保守。kind 缺失时归为
 * page，与入口词条同一类。
 *
 * id 带 plugin 前缀，避免与内容表的 id 冲突；source 与 externalId 一起保证唯一。
 */
export async function fetchPluginDocuments(): Promise<SearchDocument[]> {
  const rows = await db.select().from(searchPluginDocuments);

  return rows.map((row) => ({
    id: `plugin:${row.source}:${row.externalId}`,
    kind: row.kind ?? "page",
    title: row.title ?? "",
    body: row.locked ? "" : row.body,
    url: row.url,
    cover: row.cover,
    locked: row.locked,
    scope: row.scope === "public" ? "public" : "editor",
    entry: false,
    publishedAt: (row.publishedAt ?? row.updatedAt).toISOString(),
  }));
}

/* 索引组成 */

/**
 * 公开索引：只含公开可见记录。
 *
 * App 数据（照片、旅迹、书架、音乐、一言、友链）由 apps.ts 按各自开关收集；
 * 未发布、未启用与未过审内容只进入编辑索引。取数全部经过契约层或领域服务的
 * 公开读函数，索引侧不重新判断可见性。
 */
export async function collectPublicDocuments(): Promise<SearchDocument[]> {
  const [articles, essays, moments, pages, entries, appDocuments, pluginDocuments] =
    await Promise.all([
      fetchArticles(),
      fetchEssays(),
      fetchMoments(),
      fetchPages(),
      publicEntryDocuments(),
      collectPublicAppDocuments(),
      fetchPluginDocuments(),
    ]);

  return [
    ...articles,
    ...essays,
    ...moments,
    ...pages,
    ...entries,
    ...appDocuments,
    ...pluginDocuments.filter((doc) => doc.scope === "public"),
  ];
}

/**
 * 编辑专属记录：后台入口词条、未发布 App 数据与 scope 为 editor 的插件记录。
 * 公开索引不包含上述记录。
 */
export async function collectEditorOnlyDocuments(): Promise<SearchDocument[]> {
  const [appDocuments, pluginDocuments] = await Promise.all([
    collectEditorAppDocuments(),
    fetchPluginDocuments(),
  ]);

  return [
    ...editorEntryDocuments(),
    ...appDocuments,
    ...pluginDocuments.filter((doc) => doc.scope === "editor"),
  ];
}
