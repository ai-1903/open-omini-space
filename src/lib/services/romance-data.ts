import "server-only";

import { asc, eq } from "drizzle-orm";

import { db } from "@/lib/db";
import { romanceEntries, type RomanceEntry } from "@/lib/db/schema";
import { fail, ok, type ActionResult } from "@/lib/errors";
import {
  ROMANCE_KINDS,
  createRomanceEntry,
  type RomanceKind,
} from "@/lib/services/romance";

/**
 * 文娱志的数据 App：与 betaDevuki `media-log/*.json` 一致形状的导入/导出。
 *
 * 导出按类型产出与参考仓库相同的「对象键 = 标题」结构；导入默认写入草稿
 * （`published: false`），由站主在控制台逐条发布。
 */

/** betaDevuki 的一条记录（字段按类型可选）。 */
export type BetaDevukiEntry = {
  status?: string;
  isMovie?: boolean;
  allSeries?: number;
  watched?: number;
  years?: number;
  production?: string[];
  aniTag?: string[];
  img?: string;
  bg?: { isOn: boolean; url: string };
  Des?: string;
  Attribute?: Record<string, boolean>;
  url?: string;
};

export const ROMANCE_IMPORT_MAX_ENTRIES = 2000;

function stringArray(value: unknown, max: number, maxItems: number): string[] {
  if (!Array.isArray(value)) return [];

  return [
    ...new Set(
      value
        .map((item) => (typeof item === "string" ? item.trim() : ""))
        .filter((item) => item !== "" && item.length <= max)
        .slice(0, maxItems),
    ),
  ];
}

function integerOrNull(value: unknown, min: number, max: number): number | null {
  if (typeof value !== "number" || !Number.isInteger(value)) return null;
  return value >= min && value <= max ? value : null;
}

function booleanMap(value: unknown): Record<string, boolean> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return {};
  }

  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, item]) => typeof item === "boolean")
    .slice(0, 40);

  return Object.fromEntries(entries) as Record<string, boolean>;
}

function mediaOrNull(value: unknown): string | null {
  if (typeof value !== "string") return null;

  const trimmed = value.trim();

  if (trimmed === "") return null;
  if (trimmed.length > 1000) return null;
  if (!trimmed.startsWith("/") && !/^https?:\/\//i.test(trimmed)) return null;

  return trimmed;
}

function externalOrNull(value: unknown): string | null {
  if (typeof value !== "string") return null;

  const trimmed = value.trim();

  if (trimmed === "" || trimmed.length > 1000) return null;
  if (!/^https?:\/\//i.test(trimmed)) return null;

  return trimmed;
}

/** 一种类型导出的记录形状（与参考仓库的字段存在性一致）。 */
function toBetaEntry(kind: RomanceKind, row: RomanceEntry): BetaDevukiEntry {
  const entry: BetaDevukiEntry = {
    status: row.status ?? "",
    years: row.year ?? undefined,
    production: row.production,
    aniTag: row.genres,
    img: row.portraitCover ?? "",
    Des: row.description ?? "",
    url: row.externalUrl ?? "",
  };

  if (kind === "movie") {
    entry.isMovie = true;
    entry.allSeries = row.seriesTotal ?? 1;
    entry.watched = row.seriesWatched ?? 1;
    entry.Attribute = row.attributes;
  }

  if (kind === "anime") {
    entry.allSeries = row.seriesTotal ?? 0;
    entry.watched = row.seriesWatched ?? 0;
    entry.Attribute = row.attributes;
  }

  if (kind === "novel") {
    entry.allSeries = row.seriesTotal ?? 1;
    entry.watched = row.seriesWatched ?? 1;
  }

  if (kind === "game") {
    entry.Attribute = row.attributes;
  }

  const horizontalCover = row.backdropUrl ?? row.cover;

  if (horizontalCover !== null) {
    entry.bg = { isOn: row.backdropEnabled, url: horizontalCover };
  }

  return entry;
}

/** 导出一种类型（未给 kind 时导出四种）。 */
export async function exportRomanceData(input?: {
  kind?: RomanceKind;
}): Promise<ActionResult<Partial<Record<RomanceKind, Record<string, BetaDevukiEntry>>>>> {
  const kinds = input?.kind === undefined ? ROMANCE_KINDS : [input.kind];
  const files: Partial<Record<RomanceKind, Record<string, BetaDevukiEntry>>> = {};

  for (const kind of kinds) {
    const rows = await db
      .select()
      .from(romanceEntries)
      .where(eq(romanceEntries.kind, kind))
      .orderBy(asc(romanceEntries.sortOrder), asc(romanceEntries.id));

    const file: Record<string, BetaDevukiEntry> = {};

    for (const row of rows) {
      file[row.title] = toBetaEntry(kind, row);
    }

    files[kind] = file;
  }

  return ok(files);
}

/** 单类型导出（给动作层直接返回的可序列化结构）。 */
export async function getRomanceExportPayload(input: {
  kind: RomanceKind;
}): Promise<Record<string, BetaDevukiEntry>> {
  const result = await exportRomanceData({ kind: input.kind });

  if (!result.ok) return {};

  return result.data[input.kind] ?? {};
}

export type RomanceImportError = {
  index: number;
  title?: string;
  field?: string;
  message: string;
};

export type RomanceImportResult = {
  imported: number;
  skipped: number;
  errors: RomanceImportError[];
};

/** 把一条 betaDevuki 记录映射成草稿；不合法时返回一句原因。 */
function toDraft(
  kind: RomanceKind,
  title: string,
  raw: unknown,
): { ok: true; draft: Parameters<typeof createRomanceEntry>[0] } | { ok: false; field?: string; message: string } {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return { ok: false, message: "记录不是对象。" };
  }

  const record = raw as Record<string, unknown>;
  const trimmedTitle = title.trim();

  if (trimmedTitle === "" || trimmedTitle.length > 200) {
    return { ok: false, field: "title", message: "标题为空或过长。" };
  }

  const status =
    typeof record.status === "string" && record.status.trim() !== ""
      ? record.status.trim().slice(0, 40)
      : null;
  const year = integerOrNull(record.years, 1000, 3000);
  const production = stringArray(record.production, 120, 20);
  const genres = stringArray(record.aniTag, 20, 20);
  const portraitCover = mediaOrNull(record.img);
  const description =
    typeof record.Des === "string" && record.Des.trim() !== ""
      ? record.Des.trim().slice(0, 2000)
      : null;
  const externalUrl = externalOrNull(record.url);
  const attributes = booleanMap(record.Attribute);

  const bg =
    typeof record.bg === "object" && record.bg !== null && !Array.isArray(record.bg)
      ? (record.bg as Record<string, unknown>)
      : null;
  const backdropUrl = bg ? mediaOrNull(bg.url) : null;
  const backdropEnabled = bg ? bg.isOn === true : false;

  return {
    ok: true,
    draft: {
      kind,
      title: trimmedTitle,
      creator: null,
      year,
      cover: backdropUrl,
      portraitCover,
      backdropUrl,
      backdropEnabled,
      status,
      recommendation: null,
      progress: null,
      seriesTotal: integerOrNull(record.allSeries, 0, 10_000),
      seriesWatched: integerOrNull(record.watched, 0, 10_000),
      production,
      attributes,
      genres,
      description,
      review: null,
      rating: null,
      externalUrl,
      sortOrder: 0,
      published: false,
    },
  };
}

/**
 * 导入一种类型的 betaDevuki 记录。
 *
 * 逐条校验并写入草稿；不合法的条目不写入，错误明细带序号与（可能的）标题。
 * 载荷形状完全不对时整体返回 VALIDATION。
 */
export async function importRomanceData(input: {
  kind: RomanceKind;
  payload: unknown;
}): Promise<ActionResult<RomanceImportResult>> {
  if (!(ROMANCE_KINDS as readonly string[]).includes(input.kind)) {
    return fail("VALIDATION", "未知的内容类型。");
  }

  let record: Record<string, unknown>;

  if (typeof input.payload === "string") {
    try {
      const parsed: unknown = JSON.parse(input.payload);
      if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
        return fail("VALIDATION", "导入内容需要是「标题到记录」的对象。");
      }
      record = parsed as Record<string, unknown>;
    } catch {
      return fail("VALIDATION", "导入内容不是合法 JSON。");
    }
  } else if (
    typeof input.payload === "object" &&
    input.payload !== null &&
    !Array.isArray(input.payload)
  ) {
    record = input.payload as Record<string, unknown>;
  } else {
    return fail("VALIDATION", "导入内容需要是「标题到记录」的对象。");
  }

  const entries = Object.entries(record);

  if (entries.length === 0) {
    return fail("VALIDATION", "导入内容为空。");
  }

  if (entries.length > ROMANCE_IMPORT_MAX_ENTRIES) {
    return fail(
      "VALIDATION",
      `一次最多导入 ${ROMANCE_IMPORT_MAX_ENTRIES} 条记录。`,
    );
  }

  const errors: RomanceImportError[] = [];
  let imported = 0;

  for (const [index, [title, raw]] of entries.entries()) {
    const mapped = toDraft(input.kind, title, raw);

    if (!mapped.ok) {
      errors.push({ index, title, field: mapped.field, message: mapped.message });
      continue;
    }

    const created = await createRomanceEntry(mapped.draft);

    if (!created.ok) {
      const field = created.fieldErrors
        ? Object.keys(created.fieldErrors)[0]
        : undefined;

      errors.push({
        index,
        title,
        field,
        message: created.message,
      });
      continue;
    }

    imported += 1;
  }

  return ok({
    imported,
    skipped: entries.length - imported,
    errors,
  });
}
