import "server-only";

import { APP_ORIGIN_HEADER, CLOUD_APP_ID } from "@/lib/cloud/app-id";
import {
  CLOUD_MEDIA_DEFAULTS,
  CLOUD_SETTING_KEYS,
} from "@/lib/cloud/settings";
import {
  fetchCloudJson,
  joinUrl,
  type CloudFailureCode,
} from "@/lib/services/cloud/http";
import { getSettingValue } from "@/lib/services/settings";
import { getSiteConfig } from "@/lib/site-settings";

/**
 * TMDB 影视检索。
 *
 * 密钥只在服务端读取，以请求头或查询参数随请求发出，不进入返回值与日志。响应逐字段
 * 校验，认不出的条目跳过而不是让本次检索失败。
 *
 * 与气象、地图一致，本模块属于领域服务：动作层只做鉴权与参数校验，不直接出网。
 *
 * 两处用途共用同一份配置读取与请求拼装：通用检索（`searchMedia`，/search/multi）与
 * 浪漫绮绘的影视候选检索（`searchMovieCandidates`，只接 movie）。返回语言一律取站点
 * 声明语言（`getSiteConfig().language`，与 `<html lang>` 同源）。
 */

export type MediaSearchItem = {
  id: string;
  /** 作品类别，取 TMDB 的 media_type。 */
  mediaType: "movie" | "tv" | "person" | "unknown";
  title: string;
  originalTitle: string | null;
  /** 首映或首播日期，YYYY-MM-DD；未知为 `null`。 */
  date: string | null;
  overview: string | null;
  /** 海报相对路径；由调用方拼 TMDB 图片主机。 */
  posterPath: string | null;
};

/** 影视服务失败码。依赖失败的分类与 `CloudFetchResult` 一一对应。 */
export type MediaFailureCode =
  | "not-enabled"
  | "not-configured"
  | "invalid-config"
  | "upstream-rejected"
  | "upstream-unavailable"
  | "timeout"
  | "malformed-response"
  /** 上游限流（HTTP 429）。浪漫绮绘检索单独表达，通用检索保持原有分类。 */
  | "rate-limited";

/** 通用检索的失败码：不区分限流，维持既有 /api/cloud/media 的状态映射。 */
type SearchMediaFailureCode = Exclude<MediaFailureCode, "rate-limited">;

export type MediaSearchResult =
  | { ok: true; data: { items: MediaSearchItem[]; page: number } }
  | {
      ok: false;
      code: SearchMediaFailureCode;
      message: string;
    };

/**
 * 浪漫绮绘表单的影视候选。字段由 TMDB 详情与 credits 映射而来，语言跟随站点语言。
 */
export type RomanceMediaCandidate = {
  /** TMDB movie id，字符串。 */
  id: string;
  /** 影视类别。本轮只接 movie，固定值。 */
  mediaType: "movie";
  title: string;
  originalTitle: string | null;
  /** 四位年份，识别不出为 `null`。 */
  year: string | null;
  overview: string | null;
  /** w500 海报地址。 */
  posterUrl: string | null;
  /** w780 背景地址。 */
  backdropUrl: string | null;
  /** 0–10，保留一位小数；无评分为空串。 */
  rating: string;
  /** 题材名，跟随站点语言。 */
  genres: string[];
  /** 导演名，跟随站点语言。 */
  creators: string[];
  /** TMDB 网页地址。 */
  externalUrl: string;
};

export type RomanceMediaSearchResult =
  | { ok: true; data: { items: RomanceMediaCandidate[] } }
  | { ok: false; code: MediaFailureCode; message: string };

const MEDIA_ERROR_MESSAGES: Record<MediaFailureCode, string> = {
  "not-enabled": "集成影视尚未启用。",
  "not-configured": "尚未填写 TMDB 密钥。",
  "invalid-config": "影视服务配置无效，请检查服务地址。",
  "upstream-rejected": "影视服务拒绝了本次请求。",
  "upstream-unavailable": "影视服务暂时不可用。",
  timeout: "影视服务响应超时。",
  "malformed-response": "影视服务返回的数据无法识别。",
  "rate-limited": "影视服务请求过于频繁，请稍后再试。",
};

/** 详情最多取 8 条：表单只呈现一屏候选，逐条详情请求不宜放大。 */
const ROMANCE_MEDIA_DETAIL_LIMIT = 8;

const TMDB_IMAGE_BASE = "https://image.tmdb.org/t/p";
const TMDB_MOVIE_WEB_BASE = "https://www.themoviedb.org/movie";

export async function searchMedia(input: {
  query: string;
  page?: number;
}): Promise<MediaSearchResult> {
  const query = input.query.trim();
  if (query === "" || query.length > 120) {
    return failure("malformed-response");
  }

  const config = await resolveMediaConfig();
  if (!config.ok) return config;

  const page = Math.max(1, Math.min(20, input.page ?? 1));
  const request = tmdbRequest("search/multi", config.apiKey, {
    query,
    language: config.language,
    include_adult: "false",
    page: String(page),
  });

  const response = await fetchCloudJson(request);
  if (!response.ok) {
    /*
      通用检索维持既有分类：/api/cloud/media 的 429 仍按上游拒绝返回，
      不引入新的状态分支。限流表达只在浪漫绮绘检索里出现。
    */
    const code = mapCloudFailure(response);
    return failure(code === "rate-limited" ? "upstream-rejected" : code);
  }

  const parsed = parseSearch(response.data);
  if (parsed === null) return failure("malformed-response");

  return { ok: true, data: parsed };
}

/**
 * 浪漫绮绘的影视候选检索。
 *
 * 先按关键词取 movie 结果前 8 条，再逐条取详情（含 credits）拿题材与导演。单条详情
 * 失败跳过；全部详情失败按依赖失败返回，不把「上游不可用」显示成空列表。
 */
export async function searchMovieCandidates(input: {
  matching: string;
}): Promise<RomanceMediaSearchResult> {
  const config = await resolveMediaConfig();
  if (!config.ok) return config;

  const request = tmdbRequest("search/movie", config.apiKey, {
    query: input.matching,
    language: config.language,
    include_adult: "false",
  });

  const response = await fetchCloudJson(request);
  if (!response.ok) {
    return failure(mapCloudFailure(response, { recognizeRateLimit: true }));
  }

  const ids = parseMovieSearchIds(response.data);
  if (ids === null) return failure("malformed-response");

  const selected = ids.slice(0, ROMANCE_MEDIA_DETAIL_LIMIT);
  if (selected.length === 0) return { ok: true, data: { items: [] } };

  const settled = await Promise.all(
    selected.map((id) => fetchMovieCandidate(id, config.apiKey, config.language)),
  );

  const items = settled.flatMap((entry) =>
    entry.ok ? [entry.candidate] : [],
  );

  if (items.length === 0) {
    return failure(
      settled.some((entry) => !entry.ok && entry.code === "rate-limited")
        ? "rate-limited"
        : "upstream-unavailable",
    );
  }

  return { ok: true, data: { items } };
}

type MediaConfigFailureCode = "not-enabled" | "not-configured";

type ResolvedMediaConfig =
  | { ok: true; apiKey: string; language: string }
  | { ok: false; code: MediaConfigFailureCode; message: string };

/** 读取启用开关、密钥与站点语言。三处调用点共用同一条判定顺序。 */
async function resolveMediaConfig(): Promise<ResolvedMediaConfig> {
  const enabled = await getSettingValue<boolean>(
    CLOUD_SETTING_KEYS.media.enabled,
    false,
    (value) => (typeof value === "boolean" ? value : undefined),
  );

  if (!enabled) return failure("not-enabled");

  const [apiKey, site] = await Promise.all([
    readString(CLOUD_SETTING_KEYS.media.apiKey, ""),
    getSiteConfig(),
  ]);

  if (apiKey === null || apiKey === "") return failure("not-configured");

  return { ok: true, apiKey, language: site.language };
}

/**
 * 拼一次 TMDB 请求。
 *
 * TMDB v3 密钥走查询参数，v4 授权令牌走 Bearer。按长度区分：32 位为 v3 密钥，
 * 更长的按 v4 令牌处理。接口主机固定，不作为可配置项。
 */
function tmdbRequest(
  path: string,
  apiKey: string,
  params: Record<string, string>,
): { url: string; headers: Record<string, string> } {
  const url = new URL(joinUrl(CLOUD_MEDIA_DEFAULTS.baseUrl, path));

  for (const [name, value] of Object.entries(params)) {
    url.searchParams.set(name, value);
  }

  const headers: Record<string, string> = {
    [APP_ORIGIN_HEADER]: CLOUD_APP_ID,
  };

  if (apiKey.length > 40) {
    headers.authorization = `Bearer ${apiKey}`;
  } else {
    url.searchParams.set("api_key", apiKey);
  }

  return { url: url.toString(), headers };
}

/** 把外部 HTTP 的失败分类映射成影视失败码；可选把 429 单独识别成限流。 */
function mapCloudFailure(
  response: { code: CloudFailureCode; status?: number },
  options: { recognizeRateLimit?: boolean } = {},
): MediaFailureCode {
  if (options.recognizeRateLimit && response.status === 429) {
    return "rate-limited";
  }

  switch (response.code) {
    case "invalid-config":
      return "invalid-config";
    case "timeout":
      return "timeout";
    case "malformed-response":
      return "malformed-response";
    case "upstream-rejected":
      return "upstream-rejected";
    default:
      return "upstream-unavailable";
  }
}

type MovieCandidateResult =
  | { ok: true; candidate: RomanceMediaCandidate }
  | { ok: false; code: MediaFailureCode };

/** 取单条 movie 详情并映射候选字段。详情失败由调用方决定跳过。 */
async function fetchMovieCandidate(
  id: string,
  apiKey: string,
  language: string,
): Promise<MovieCandidateResult> {
  const request = tmdbRequest(`movie/${encodeURIComponent(id)}`, apiKey, {
    language,
    append_to_response: "credits",
  });

  const response = await fetchCloudJson(request);
  if (!response.ok) {
    return {
      ok: false,
      code: mapCloudFailure(response, { recognizeRateLimit: true }),
    };
  }

  const candidate = parseMovieCandidate(response.data, id);
  if (candidate === null) return { ok: false, code: "malformed-response" };

  return { ok: true, candidate };
}

/** 读字符串配置；库中缺行或为空时使用注册表默认值。 */
async function readString(key: string, fallback: string): Promise<string | null> {
  const value = await getSettingValue<string>(
    key,
    fallback,
    (candidate) => (typeof candidate === "string" ? candidate : undefined),
  );

  return value === "" ? null : value;
}

function failure<C extends MediaFailureCode>(
  code: C,
): { ok: false; code: C; message: string } {
  return { ok: false, code, message: MEDIA_ERROR_MESSAGES[code] };
}

function parseSearch(
  data: unknown,
): { items: MediaSearchItem[]; page: number } | null {
  if (typeof data !== "object" || data === null) return null;
  const record = data as Record<string, unknown>;

  if (!Array.isArray(record.results)) return null;

  const page = typeof record.page === "number" ? record.page : 1;

  const items = record.results.flatMap((entry): MediaSearchItem[] => {
    if (typeof entry !== "object" || entry === null) return [];
    const item = entry as Record<string, unknown>;

    const id = typeof item.id === "number" ? String(item.id) : item.id;
    if (typeof id !== "string" || id === "") return [];

    const mediaType = item.media_type;
    if (
      mediaType !== "movie" &&
      mediaType !== "tv" &&
      mediaType !== "person" &&
      mediaType !== "unknown"
    ) {
      return [];
    }

    const title =
      asString(item.title) ?? asString(item.name) ?? asString(item.original_name);
    if (title === null) return [];

    return [
      {
        id,
        mediaType,
        title,
        originalTitle:
          asString(item.original_title) ?? asString(item.original_name),
        date: asString(item.release_date) ?? asString(item.first_air_date),
        overview: asString(item.overview),
        posterPath: asString(item.poster_path),
      },
    ];
  });

  return { items, page };
}

/** 从 /search/movie 取有序 movie id；形状不对返回 null。 */
function parseMovieSearchIds(data: unknown): string[] | null {
  if (typeof data !== "object" || data === null) return null;
  const record = data as Record<string, unknown>;

  if (!Array.isArray(record.results)) return null;

  return record.results.flatMap((entry): string[] => {
    if (typeof entry !== "object" || entry === null) return [];
    const item = entry as Record<string, unknown>;

    const id = typeof item.id === "number" ? String(item.id) : item.id;
    return typeof id === "string" && id !== "" ? [id] : [];
  });
}

/** 把 /movie/{id} 的详情映射成候选；缺标题等关键字段返回 null。 */
function parseMovieCandidate(
  data: unknown,
  fallbackId: string,
): RomanceMediaCandidate | null {
  if (typeof data !== "object" || data === null) return null;
  const record = data as Record<string, unknown>;

  const title = asString(record.title) ?? asString(record.original_title);
  if (title === null) return null;

  const id =
    typeof record.id === "number"
      ? String(record.id)
      : (asString(record.id) ?? fallbackId);

  return {
    id,
    mediaType: "movie",
    title,
    originalTitle: asString(record.original_title),
    year: parseYear(asString(record.release_date)),
    overview: asString(record.overview),
    posterUrl: imageUrl(record.poster_path, "w500"),
    backdropUrl: imageUrl(record.backdrop_path, "w780"),
    rating: formatRating(record.vote_average),
    genres: namesOf(record.genres),
    creators: directorsOf(record.credits),
    externalUrl: `${TMDB_MOVIE_WEB_BASE}/${encodeURIComponent(id)}`,
  };
}

/** 从 release_date（YYYY-MM-DD）取四位年份。 */
function parseYear(date: string | null): string | null {
  if (date === null) return null;

  const match = /^(\d{4})/.exec(date);
  return match === null ? null : match[1];
}

/** 拼 TMDB 图片地址；路径必须以 / 开头，避免把外部站点拼进图片主机。 */
function imageUrl(value: unknown, size: "w500" | "w780"): string | null {
  if (typeof value !== "string" || !value.startsWith("/") || value.length > 200) {
    return null;
  }

  return `${TMDB_IMAGE_BASE}/${size}${value}`;
}

/** 0–10，保留一位小数；缺失或非数值返回空串。 */
function formatRating(value: unknown): string {
  if (typeof value !== "number" || !Number.isFinite(value)) return "";

  return Math.min(10, Math.max(0, value)).toFixed(1);
}

/** 取名称数组里的非空名称并去重（题材为 [{ id, name }]）。 */
function namesOf(value: unknown): string[] {
  if (!Array.isArray(value)) return [];

  const seen = new Set<string>();

  for (const entry of value) {
    if (typeof entry !== "object" || entry === null) continue;
    const name = asString((entry as Record<string, unknown>).name);
    if (name !== null) seen.add(name);
  }

  return [...seen];
}

/** 从 credits.crew 取 job 为 Director 的姓名并去重。 */
function directorsOf(value: unknown): string[] {
  if (typeof value !== "object" || value === null) return [];

  const crew = (value as Record<string, unknown>).crew;
  if (!Array.isArray(crew)) return [];

  const seen = new Set<string>();

  for (const entry of crew) {
    if (typeof entry !== "object" || entry === null) continue;
    const member = entry as Record<string, unknown>;
    if (member.job !== "Director") continue;

    const name = asString(member.name);
    if (name !== null) seen.add(name);
  }

  return [...seen];
}

function asString(value: unknown): string | null {
  return typeof value === "string" && value !== "" ? value : null;
}
