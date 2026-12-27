import "server-only";

import { APP_NAMES } from "@/lib/apps";
import {
  GALLERY_PHOTO,
  LINKER_LINK,
  LIVE_TEXT,
  MUSIC_TRACK,
  ROMANCE_ENTRY,
  TRAVEL_RECORD,
} from "@/lib/data/collections";
import {
  linkerPageHref,
  listLinksForAdmin,
} from "@/lib/linker/service";
import { listLiveTextsForAdmin } from "@/lib/live-text/service";
import { getAppPublicPaths } from "@/lib/services/public-paths";
import { getMusicDisplayConfig, listMusicTracks } from "@/lib/services/music";
import {
  getRomanceDisplayConfig,
  listRomanceEntries,
} from "@/lib/services/romance";
import { getCommittedSettingValue } from "@/lib/services/settings";
import { getTravelDisplayConfig, listTravelRecords } from "@/lib/services/travel";
import { PATH_SLOTS } from "@/lib/site-paths";

import type { SearchDocument } from "./document";
import type { SearchFeature } from "./features";
import { fetchAll } from "./fetch";
import { deriveTitle, toBody } from "./text";

/**
 * App 数据的索引来源。
 *
 * 公开部分全部经过数据契约取数：发布状态、启用状态与审核状态在契约或领域服务
 * 层已经落实。编辑部分走各域的后台读函数，未发布、未启用与未过审记录只出现在
 * 编辑索引中。
 *
 * App 页级词条与数据词条分两类：页级词条对应公开入口页，受各自「在搜索中显示
 * App」开关控制；数据词条受「在搜索中显示内容」开关控制。Linker 与其余 App 一样
 * 有启用开关（`apps.linker.enabled`）：关闭后不入公开索引，编辑索引仍保留。
 */

/** App 自身的搜索开关与公开路径。 */
type AppSettings = {
  travel: { enabled: boolean; app: boolean; content: boolean; path: string };
  romance: { enabled: boolean; app: boolean; content: boolean; path: string };
  music: { enabled: boolean; app: boolean; content: boolean; sitePlayer: boolean };
  liveText: { enabled: boolean; app: boolean; content: boolean; path: string };
  linkerEnabled: boolean;
  linkerPath: string;
};

/**
 * 读取一个地址槽位的当前值。
 *
 * 空值与缺省值回退到槽位默认地址；缺少前导斜杠时补齐，保证结果可以直接作为
 * 站内地址使用。
 */
async function slotPath(slotId: string): Promise<string> {
  const slot = PATH_SLOTS.find((candidate) => candidate.id === slotId);
  if (slot === undefined) return "/";

  const stored = await getCommittedSettingValue<string>(
    slot.settingKey,
    slot.defaultPath,
  );
  const trimmed = stored.trim();
  if (trimmed === "") return slot.defaultPath;

  return trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
}

/**
 * 读取各 App 的启用与搜索开关，以及公开路径。设置读取口径为已发布版本。
 *
 * Linker 的落点按模板 `linker.index` 查已发布页面（0.40 起地址随页面记录，不再走
 * 地址槽位）。查不到时用站点根地址兜底，避免索引文档带一个空地址。
 */
async function readAppSettings(): Promise<AppSettings> {
  const [
    travel,
    romance,
    music,
    liveTextEnabled,
    liveTextApp,
    liveTextContent,
    liveTextPath,
    linkerEnabled,
    linkerPath,
    paths,
  ] = await Promise.all([
    getTravelDisplayConfig(),
    getRomanceDisplayConfig(),
    getMusicDisplayConfig(),
    getCommittedSettingValue<boolean>("apps.liveText.enabled", false),
    getCommittedSettingValue<boolean>("apps.liveText.searchApp", true),
    getCommittedSettingValue<boolean>("apps.liveText.searchContent", true),
    slotPath("liveText.index"),
    getCommittedSettingValue<boolean>("apps.linker.enabled", true),
    linkerPageHref("linker.index"),
    getAppPublicPaths(),
  ]);

  return {
    travel: {
      enabled: travel.enabled,
      app: travel.searchApp,
      content: travel.searchContent,
      path: paths.travel,
    },
    romance: {
      enabled: romance.enabled,
      app: romance.searchApp,
      content: romance.searchContent,
      path: paths.romance,
    },
    music: {
      enabled: music.enabled,
      app: music.searchApp,
      content: music.searchContent,
      sitePlayer: music.sitePlayer,
    },
    liveText: {
      enabled: liveTextEnabled,
      app: liveTextApp,
      content: liveTextContent,
      path: liveTextPath,
    },
    linkerEnabled,
    linkerPath: linkerPath ?? "/",
  };
}

/** 把若干字段拼成索引正文，空值忽略。 */
function textOf(
  parts: ReadonlyArray<string | number | null | undefined>,
): string {
  return toBody(
    parts
      .filter(
        (part): part is string | number =>
          part !== null && part !== undefined && part !== "",
      )
      .join(" "),
  );
}

/* 字段形状：公开契约与后台视图都满足，因此映射函数只写一份。 */

type TravelFields = {
  id: string;
  title: string;
  region: string | null;
  country: string | null;
  cover: string | null;
  tag: string | null;
  carrier: string | null;
  code: string | null;
  departure: string | null;
  arrival: string | null;
  summary: string | null;
  content: string | null;
};

type RomanceFields = {
  id: string;
  kind: string;
  title: string;
  creator: string | null;
  year: number | null;
  cover: string | null;
  status: string | null;
  progress: string | null;
  genres: string[];
  platforms: string[];
  videoSpecs: string[];
  description: string | null;
  review: string | null;
  production: string[];
};

type MusicFields = {
  id: string;
  title: string;
  artist: string | null;
  album: string | null;
  cover: string | null;
  lyrics: string;
};

type LiveTextFields = {
  id: string;
  content: string;
  source: string | null;
  author: string | null;
};

type LinkerFields = {
  id: string;
  name: string;
  url: string;
  description: string;
  iconUrl: string | null;
  reachability: string;
};

type PhotoFields = {
  id: string;
  title: string;
  description: string;
  tags: string[];
  url: string;
  mediumUrl: string;
  takenAt: string | null;
  createdAt: string;
  locationName: string;
  cameraMake: string | null;
  cameraModel: string | null;
  lensModel: string | null;
};

function travelDocument(
  row: TravelFields,
  path: string,
  scope: "public" | "editor",
  publishedAt: string,
): SearchDocument {
  return {
    id: `travel:${row.id}`,
    kind: "travel",
    title: row.title,
    body: textOf([
      row.region,
      row.country,
      row.tag,
      row.summary,
      row.content,
      row.carrier,
      row.code,
      row.departure,
      row.arrival,
    ]),
    url: `${path}/${row.id}`,
    cover: row.cover,
    locked: false,
    scope,
    entry: false,
    publishedAt,
  };
}

function romanceDocument(
  row: RomanceFields,
  path: string,
  scope: "public" | "editor",
  publishedAt: string,
): SearchDocument {
  return {
    id: `romance:${row.id}`,
    kind: "romance",
    title: row.title,
    body: textOf([
      row.kind,
      row.creator,
      row.year,
      row.status,
      row.progress,
      row.genres.join(" "),
      row.platforms.join(" "),
      row.videoSpecs.join(" "),
      row.production.join(" "),
      row.description,
      row.review,
    ]),
    url: path,
    cover: row.cover,
    locked: false,
    scope,
    entry: false,
    publishedAt,
  };
}

function musicDocument(
  row: MusicFields,
  scope: "public" | "editor",
  publishedAt: string,
): SearchDocument {
  return {
    id: `music:${row.id}`,
    kind: "music",
    title: row.title,
    body: textOf([row.artist, row.album, row.lyrics]),
    url: "/",
    cover: row.cover,
    locked: false,
    scope,
    entry: false,
    publishedAt,
  };
}

function liveTextDocument(
  row: LiveTextFields,
  path: string,
  scope: "public" | "editor",
  publishedAt: string,
): SearchDocument {
  return {
    id: `liveText:${row.id}`,
    kind: "liveText",
    title: deriveTitle(row.content),
    body: textOf([row.content, row.source, row.author]),
    url: path,
    cover: null,
    locked: false,
    scope,
    entry: false,
    publishedAt,
  };
}

function linkerDocument(
  row: LinkerFields,
  path: string,
  scope: "public" | "editor",
  publishedAt: string,
): SearchDocument {
  return {
    id: `linker:${row.id}`,
    kind: "linker",
    title: row.name,
    body: textOf([row.description, row.url, row.reachability]),
    url: path,
    cover: row.iconUrl,
    locked: false,
    scope,
    entry: false,
    publishedAt,
  };
}

function photoDocument(row: PhotoFields): SearchDocument {
  const title =
    row.title !== ""
      ? row.title
      : row.description !== ""
        ? deriveTitle(row.description)
        : "照片";

  return {
    id: `photo:${row.id}`,
    kind: "photo",
    title,
    body: textOf([
      row.description,
      row.tags.join(" "),
      row.locationName,
      row.cameraMake,
      row.cameraModel,
      row.lensModel,
    ]),
    url: "/gallery",
    cover: row.mediumUrl !== "" ? row.mediumUrl : row.url,
    locked: false,
    scope: "public",
    entry: false,
    publishedAt: row.takenAt ?? row.createdAt,
  };
}

/* 公开数据 */

async function publicTravelDocuments(path: string): Promise<SearchDocument[]> {
  const rows = await fetchAll(TRAVEL_RECORD);
  return rows.map((row) => travelDocument(row, path, "public", row.updatedAt));
}

async function publicRomanceDocuments(path: string): Promise<SearchDocument[]> {
  const rows = await fetchAll(ROMANCE_ENTRY);
  return rows.map((row) =>
    romanceDocument(row, path, "public", row.updatedAt),
  );
}

async function publicMusicDocuments(): Promise<SearchDocument[]> {
  const rows = await fetchAll(MUSIC_TRACK);
  return rows.map((row) => musicDocument(row, "public", row.updatedAt));
}

async function publicLiveTextDocuments(path: string): Promise<SearchDocument[]> {
  const rows = await fetchAll(LIVE_TEXT);
  return rows.map((row) =>
    liveTextDocument(row, path, "public", row.publishedAt ?? ""),
  );
}

async function publicLinkerDocuments(path: string): Promise<SearchDocument[]> {
  const rows = await fetchAll(LINKER_LINK);
  return rows.map((row) => linkerDocument(row, path, "public", row.updatedAt));
}

async function publicPhotoDocuments(): Promise<SearchDocument[]> {
  const rows = await fetchAll(GALLERY_PHOTO);
  return rows.map((row) => photoDocument(row));
}

/* 后台列表：按游标取完全部记录 */

async function fetchViewPages<T>(
  load: (
    cursor: string | null,
  ) => Promise<{ items: T[]; nextCursor: string | null }>,
): Promise<T[]> {
  const all: T[] = [];
  let cursor: string | null = null;

  for (let page = 0; page < 50; page += 1) {
    const result = await load(cursor);
    all.push(...result.items);

    if (result.nextCursor === null) return all;
    cursor = result.nextCursor;
  }

  console.warn(
    "[search] 后台列表达到 50 页上限，编辑索引可能不完整。",
  );
  return all;
}

/**
 * 编辑专属的 App 数据：未发布的旅迹与书架条目、禁用曲目、草稿一言、未过审或
 * 隐藏的友链。公开索引不含上述记录。
 */
export async function collectEditorAppDocuments(): Promise<SearchDocument[]> {
  const settings = await readAppSettings();

  const [travelRows, romanceRows, musicRows, liveTextRows, linkerRows] =
    await Promise.all([
      fetchViewPages((cursor) => listTravelRecords({ limit: 100, cursor })),
      fetchViewPages((cursor) => listRomanceEntries({ limit: 100, cursor })),
      listMusicTracks(),
      listLiveTextsForAdmin(),
      listLinksForAdmin(),
    ]);

  const documents: SearchDocument[] = [];

  for (const row of travelRows) {
    if (row.published) continue;
    documents.push(
      travelDocument(row, settings.travel.path, "editor", row.updatedAt.toISOString()),
    );
  }

  for (const row of romanceRows) {
    if (row.published) continue;
    documents.push(
      romanceDocument(
        row,
        settings.romance.path,
        "editor",
        row.updatedAt.toISOString(),
      ),
    );
  }

  for (const row of musicRows) {
    if (row.enabled) continue;
    documents.push(musicDocument(row, "editor", row.updatedAt.toISOString()));
  }

  for (const row of liveTextRows) {
    if (row.status === "published") continue;
    documents.push(
      liveTextDocument(
        row,
        settings.liveText.path,
        "editor",
        row.publishedAt?.toISOString() ?? row.updatedAt.toISOString(),
      ),
    );
  }

  for (const row of linkerRows) {
    const visible = row.isVisible && row.reviewStatus === "approved";
    if (visible) continue;
    documents.push(
      linkerDocument(
        row,
        settings.linkerPath,
        "editor",
        row.updatedAt.toISOString(),
      ),
    );
  }

  return documents;
}

/**
 * App 页级词条：公开入口页各一条。
 *
 * 旅迹、书架、音乐与一言受「在搜索中显示 App」开关控制；音乐同时要求全站播放器
 * 已开启（公开地址为站点首页）。Linker 受启用开关控制，关闭后入口不入公开索引。
 */
export async function collectAppPageEntries(): Promise<SearchFeature[]> {
  const settings = await readAppSettings();
  const entries: SearchFeature[] = [];

  if (settings.travel.enabled && settings.travel.app) {
    entries.push({
      id: "app:travel",
      title: APP_NAMES.travel,
      keywords: "travel 旅迹 旅行 旅闻纪行 足迹 地图",
      url: settings.travel.path,
      scope: "public",
    });
  }

  if (settings.romance.enabled && settings.romance.app) {
    entries.push({
      id: "app:romance",
      title: APP_NAMES.romance,
      keywords: "romance 书架 浪漫绮绘 收藏 影视 小说 动漫 游戏",
      url: settings.romance.path,
      scope: "public",
    });
  }

  if (settings.music.enabled && settings.music.app && settings.music.sitePlayer) {
    entries.push({
      id: "app:music",
      title: APP_NAMES.music,
      keywords: "music 音乐 音乐舱 播放器 歌单",
      url: "/",
      scope: "public",
    });
  }

  if (settings.liveText.enabled && settings.liveText.app) {
    entries.push({
      id: "app:liveText",
      title: "一言",
      keywords: "live text 一言 语录 句子 says",
      url: settings.liveText.path,
      scope: "public",
    });
  }

  if (settings.linkerEnabled) {
    entries.push({
      id: "app:linker",
      title: "友情链接",
      keywords: "links 友链 友情链接 朋友 收藏",
      url: settings.linkerPath,
      scope: "public",
    });
  }

  return entries;
}

/** 公开 App 数据：照片恒定公开，其余按各自启用与搜索开关收集。 */
export async function collectPublicAppDocuments(): Promise<SearchDocument[]> {
  const settings = await readAppSettings();
  const groups: Array<Promise<SearchDocument[]>> = [publicPhotoDocuments()];

  if (settings.travel.enabled && settings.travel.content) {
    groups.push(publicTravelDocuments(settings.travel.path));
  }

  if (settings.romance.enabled && settings.romance.content) {
    groups.push(publicRomanceDocuments(settings.romance.path));
  }

  if (settings.music.enabled && settings.music.content) {
    groups.push(publicMusicDocuments());
  }

  if (settings.liveText.enabled && settings.liveText.content) {
    groups.push(publicLiveTextDocuments(settings.liveText.path));
  }

  if (settings.linkerEnabled) {
    groups.push(publicLinkerDocuments(settings.linkerPath));
  }

  const collected = await Promise.all(groups);
  return collected.flat();
}
