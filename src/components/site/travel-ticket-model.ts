import { DEFAULT_TRAVEL_HERO, type TravelHeroSettings } from "@/lib/settings/travel-hero";
import {
  formatTime,
  instantToZonedParts,
  parseInstant,
  type TimeContext,
} from "@/lib/time";

/**
 * 旅闻纪行前台的视图模型。
 *
 * 本批把「见闻」从产品里取消了：一个旅迹就是一张车票，票务字段落在旅迹本身，前台
 * 不再有独立的见闻卡片。详情里展示正文与「按设置绑定的文章与随笔」，由服务端按
 * 设置里的分类与专辑过滤后随详情返回。
 *
 * 该层只做两件事：
 *
 * 一、在信任边界上归一化。契约里的字符串可能来自旧数据或手工改库，图片地址也可能是
 *    `javascript:` 之类的非图片协议；此类值会被直接放进 `src` 与文本节点，故先按形状
 *    收紧，再交给组件。
 *
 * 二、在服务端格式化时间。票面要显示「10:00」此类时刻，站点时区与访客浏览器时区
 *    不一定相同；同一个 ISO 字符串在两端各格式化一次即 hydration mismatch。格式化
 *    结果写进视图模型，客户端只负责摆放。
 */

/** 交通类型；顺序与数据库枚举及表单一致。 */
export const TRAVEL_TRANSPORT_KINDS = [
  "train",
  "flight",
  "ship",
  "driving",
] as const;

export type TravelTransportKind = (typeof TRAVEL_TRANSPORT_KINDS)[number];

/** 票面标签全部英文（用户明确要求；座位不再展示）。 */
export const TRAVEL_TRANSPORT_LABELS: Record<TravelTransportKind, string> = {
  train: "TRAIN",
  flight: "FLIGHT",
  ship: "SHIP",
  driving: "DRIVE",
};

/** 车票列表的默认标题，与设置 `apps.travel.ticketSectionTitle` 的默认值一致。 */
export const DEFAULT_TICKET_SECTION_TITLE = "大地纪行";

/** 票务字段：可空；自驾只使用路线与日期。 */
export type TravelTicketFields = {
  transportKind: TravelTransportKind | null;
  carrier: string | null;
  code: string | null;
  departure: string | null;
  arrival: string | null;
  /** 飞机票的机场三字码，例如 PEK / SHA；其他票种通常为空。 */
  departureCode: string | null;
  arrivalCode: string | null;
  departAt: string | null;
  arriveAt: string | null;
  gateway: string | null;
  logo: string | null;
  ticketBackground: string | null;
};

/** 详情里绑定文章与随笔的公开摘要。 */
export type TravelBoundContent = {
  kind: "article" | "essay";
  id: string;
  title: string;
  href: string;
  summary: string | null;
  cover: string | null;
  publishedAt: string | null;
  /** 发布时间的人类可读形状，服务端格式化。 */
  publishedLabel: string | null;
};

/**
 * 前台读取的旅迹对象。
 *
 * 字段声明为可选：列表摘要与详情记录来自两个契约，票务字段与绑定内容在两者中的
 * 出现时机不同。模型只依赖结构，不依赖某一层导出的类型名，因此契约升版时页面与
 * 组件不需要跟着改类型导入。
 */
export type TravelRecordSource = {
  id: string;
  title: string;
  region?: string | null;
  country?: string | null;
  cover?: string | null;
  tag?: string | null;
  startedOn?: string | null;
  endedOn?: string | null;
  summary?: string | null;
  content?: string | null;
  transportKind?: string | null;
  carrier?: string | null;
  code?: string | null;
  departure?: string | null;
  arrival?: string | null;
  departureCode?: string | null;
  arrivalCode?: string | null;
  departAt?: string | null;
  arriveAt?: string | null;
  gateway?: string | null;
  logo?: string | null;
  ticketBackground?: string | null;
  articles?: unknown;
  essays?: unknown;
};

/** 一张车票（即一个旅迹）的完整视图。 */
export type TravelTicketView = TravelTicketFields & {
  id: string;
  title: string;
  region: string | null;
  country: string | null;
  cover: string | null;
  tag: string | null;
  startedOn: string | null;
  endedOn: string | null;
  summary: string | null;
  content: string | null;
  /** 前台地址，已在服务端拼好。 */
  href: string;
  articles: TravelBoundContent[];
  essays: TravelBoundContent[];
  /** 路线起止：优先取票面的出发与到达，缺省回退到地区与国家。 */
  fromLabel: string | null;
  toLabel: string | null;
  /** 票面日期，已格式化；优先出发日期，其次行程开始日期。 */
  dateLabel: string | null;
  /** 行程日期区间，已格式化。 */
  rangeLabel: string | null;
  departTimeLabel: string | null;
  arriveTimeLabel: string | null;
  /** 交通类型标签；null 表示未填写。 */
  kindLabel: string | null;
  /** 是否有票面基础信息（承运方、编号、站台等）；自驾为 false。 */
  hasTicketInfo: boolean;
};

/** 顶部卡片的最终文案：占位符已经替换完，可以直接渲染。 */
export type TravelHero = {
  eyebrow: string;
  title: string;
  description: string;
  background: string | null;
  boardLabel: string;
  boardCaption: string;
  boardNote: string;
  statTicketsLabel: string;
  statRegionsLabel: string;
  statCountriesLabel: string;
  /** 「银轨铺设」标签与数值。 */
  trackLabel: string;
  trackValue: string;
  /** 「已解锁星球」标题与标签组；空数组表示不显示标签组。 */
  planetsLabel: string;
  planets: string[];
  showBoard: boolean;
  showProgress: boolean;
  showStats: boolean;
};

/** 年度进度：按站点时区计算，由页面传入。 */
export type TravelYearProgress = {
  year: number;
  daysPassed: number;
  daysLeft: number;
  percentage: number;
};

/** 统计看板上的全部数据。右侧「下一站」来自设置，不再取内容数据。 */
export type TravelBoard = TravelYearProgress & {
  tickets: number;
  regions: number;
  countries: number;
  regionNames: string[];
};

/** 旅闻列表页独立读取的展示设置（与 hero 分开）。 */
export type TravelDisplaySettings = {
  /** 车票列表标题，默认「大地纪行」。 */
  ticketSectionTitle: string;
  /** 看板右侧自定义图片；null 表示不显示。 */
  nextStopImage: string | null;
  /** 看板右侧「下一站」标签文案。 */
  nextStopLabel: string | null;
  /** 看板右侧「下一站」的取值文案（例如城市或日期）。 */
  nextStopValue: string | null;
  /** 第一张目的地卡片：标题留空时回退到 nextStopValue。 */
  nextStopPrimaryTitle: string | null;
  nextStopPrimaryCaption: string | null;
  /** 第二张目的地卡片。 */
  nextStopSecondaryTitle: string | null;
  nextStopSecondaryCaption: string | null;
};

const TEXT_LIMITS = {
  carrier: 120,
  code: 60,
  place: 120,
  gateway: 60,
  title: 200,
} as const;

function textOf(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (trimmed === "") return null;
  return trimmed.slice(0, max);
}

/**
 * 图片地址：只接受站内路径与 http(s)。
 *
 * 与 `services/travel.ts` 的媒体地址校验同一条口径；此处再收紧一次，是因为视图模型
 * 可能来自旧数据或直接改库，而该值会被放进 `<img src>`。
 */
function imageOf(value: unknown): string | null {
  const text = textOf(value, 1000);
  if (text === null) return null;
  return text.startsWith("/") || /^https?:\/\//i.test(text) ? text : null;
}

/** 站内或 http(s) 地址；用于绑定内容的链接。 */
function hrefOf(value: unknown): string | null {
  return imageOf(value);
}

/**
 * 机场三字码：去掉空白后统一大写，只保留 2 到 4 位字母或数字。
 *
 * 数据来自站主填写，形状可能带空格或大小写混写；票面按三字码的大写惯例展示。
 */
function airportCodeOf(value: unknown): string | null {
  const text = textOf(value, 8);
  if (text === null) return null;
  const upper = text.toUpperCase();
  return /^[A-Z0-9]{2,4}$/.test(upper) ? upper : null;
}

/** 时刻字符串：能被 `parseInstant` 解析才留下。 */
function instantOf(value: unknown): string | null {
  const text = textOf(value, 40);
  if (text === null) return null;
  return parseInstant(text) === null ? null : text;
}

/** `2026.01.10`：票面排版用的紧凑日期，数字与标点逐字节确定。 */
function numericDateLabel(date: Date, ctx: TimeContext): string {
  const at = instantToZonedParts(date, ctx.zone);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${at.year}.${pad(at.month)}.${pad(at.day)}`;
}

/** `YYYY-MM-DD` 形状的日历日期，转成票面日期。 */
function calendarDateLabel(value: string | null): string | null {
  if (value === null) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  return match ? `${match[1]}.${match[2]}.${match[3]}` : null;
}

/** 行程区间：`2026.01.10 至 01.14` / `2026.01.10`。 */
function rangeLabel(
  startedOn: string | null,
  endedOn: string | null,
): string | null {
  const start = calendarDateLabel(startedOn);
  if (start === null) return null;
  const end = calendarDateLabel(endedOn);
  if (end === null || end === start) return start;
  return `${start} 至 ${end.slice(5)}`;
}

/** 票务字段的运行时归一化。 */
export function readTravelTicketFields(
  record: TravelRecordSource,
): TravelTicketFields {
  const kind = record.transportKind;

  return {
    transportKind:
      kind === "train" || kind === "flight" || kind === "ship" || kind === "driving"
        ? kind
        : null,
    carrier: textOf(record.carrier, TEXT_LIMITS.carrier),
    code: textOf(record.code, TEXT_LIMITS.code),
    departure: textOf(record.departure, TEXT_LIMITS.place),
    arrival: textOf(record.arrival, TEXT_LIMITS.place),
    departureCode: airportCodeOf(record.departureCode),
    arrivalCode: airportCodeOf(record.arrivalCode),
    departAt: instantOf(record.departAt),
    arriveAt: instantOf(record.arriveAt),
    gateway: textOf(record.gateway, TEXT_LIMITS.gateway),
    logo: imageOf(record.logo),
    ticketBackground: imageOf(record.ticketBackground),
  };
}

function readBoundList(
  value: unknown,
  kind: TravelBoundContent["kind"],
  ctx: TimeContext,
): TravelBoundContent[] {
  if (!Array.isArray(value)) return [];

  const items: TravelBoundContent[] = [];
  for (const entry of value) {
    if (typeof entry !== "object" || entry === null) continue;
    const row = entry as Record<string, unknown>;
    const id = textOf(row.id, 100);
    const title = textOf(row.title, 200);
    const href = hrefOf(row.href);
    if (id === null || title === null || href === null) continue;

    const publishedAt = instantOf(row.publishedAt);
    const published = publishedAt === null ? null : parseInstant(publishedAt);

    items.push({
      kind,
      id,
      title,
      href,
      summary: textOf(row.summary, 500),
      cover: imageOf(row.cover),
      publishedAt,
      publishedLabel: published === null ? null : numericDateLabel(published, ctx),
    });
  }

  return items;
}

/** 把公开根地址收成「无尾斜杠」的形状，空值与根 `/` 按空串处理。 */
function normalizePublicRoot(root: string): string {
  const trimmed = root.trim();
  if (trimmed === "" || trimmed === "/") return "";

  const withSlash = trimmed.startsWith("/") ? trimmed : `/${trimmed}`;

  return withSlash.endsWith("/") ? withSlash.slice(0, -1) : withSlash;
}

/** 旅迹详情地址：跟随 `apps.travel.publicPath`，不写死规范根。 */
export function travelRecordHref(id: string, publicRoot = "/travel"): string {
  return `${normalizePublicRoot(publicRoot)}/${id}`;
}

/**
 * 把一个旅迹对象变成车票视图。
 *
 * 绑定内容只在详情里出现；列表摘要未包含绑定内容时给出空数组，前台不会显示空区块。
 * `publicRoot` 是当前公开根地址（`apps.travel.publicPath`），票面外链用该值拼详情地址。
 */
export function toTravelTicketView(
  record: TravelRecordSource,
  ctx: TimeContext,
  publicRoot = "/travel",
): TravelTicketView {
  const fields = readTravelTicketFields(record);
  const depart = fields.departAt === null ? null : parseInstant(fields.departAt);
  const arrive = fields.arriveAt === null ? null : parseInstant(fields.arriveAt);

  const fromLabel =
    fields.departure ?? textOf(record.region, TEXT_LIMITS.place) ?? null;
  const toLabel = fields.arrival ?? textOf(record.country, TEXT_LIMITS.place) ?? null;

  const dateLabel =
    (depart === null ? null : numericDateLabel(depart, ctx)) ??
    calendarDateLabel(record.startedOn ?? null);

  return {
    ...fields,
    id: record.id,
    title: record.title,
    region: textOf(record.region, TEXT_LIMITS.place),
    country: textOf(record.country, TEXT_LIMITS.place),
    cover: imageOf(record.cover),
    tag: textOf(record.tag, 60),
    startedOn: record.startedOn ?? null,
    endedOn: record.endedOn ?? null,
    summary: textOf(record.summary, 2000),
    content: typeof record.content === "string" ? record.content : null,
    href: travelRecordHref(record.id, publicRoot),
    articles: readBoundList(record.articles, "article", ctx),
    essays: readBoundList(record.essays, "essay", ctx),
    fromLabel,
    toLabel,
    dateLabel,
    rangeLabel: rangeLabel(record.startedOn ?? null, record.endedOn ?? null),
    departTimeLabel: depart === null ? null : formatTime(depart, ctx),
    arriveTimeLabel: arrive === null ? null : formatTime(arrive, ctx),
    kindLabel:
      fields.transportKind === null
        ? null
        : TRAVEL_TRANSPORT_LABELS[fields.transportKind],
    hasTicketInfo:
      fields.transportKind !== null && fields.transportKind !== "driving",
  };
}

/** 列表页：每个已发布旅迹一张车票。 */
export function buildTravelTickets(
  records: readonly TravelRecordSource[],
  ctx: TimeContext,
  publicRoot = "/travel",
): TravelTicketView[] {
  return records.map((record) => toTravelTicketView(record, ctx, publicRoot));
}

/** 统计看板的数据：数值来自内容，标签来自设置。 */
export function buildTravelBoard(
  tickets: readonly TravelTicketView[],
  progress: TravelYearProgress,
): TravelBoard {
  const regionNames = Array.from(
    new Set(
      tickets
        .map((ticket) => ticket.region)
        .filter((value): value is string => value !== null && value !== ""),
    ),
  );
  const countries = new Set(
    tickets
      .map((ticket) => ticket.country)
      .filter((value): value is string => value !== null && value !== ""),
  );

  return {
    ...progress,
    tickets: tickets.length,
    regions: regionNames.length,
    countries: countries.size,
    regionNames: regionNames.slice(0, 12),
  };
}

/**
 * 列表页设置：标题与右侧自定义区。
 *
 * 字段来自 `getTravelDisplayConfig()`；服务端还没把新键读出来时按默认值渲染，
 * 页面不因此不可用。
 */
export function readTravelDisplaySettings(
  source: object,
): TravelDisplaySettings {
  const record = source as Record<string, unknown>;

  return {
    ticketSectionTitle:
      textOf(record.ticketSectionTitle, 60) ?? DEFAULT_TICKET_SECTION_TITLE,
    nextStopImage: imageOf(record.nextStopImage),
    nextStopLabel: textOf(record.nextStopLabel, 80),
    nextStopValue: textOf(record.nextStopValue, 120),
    /*
      主卡片标题留空时回退到旧的「下一站数值」：站主升级后已填的旧值继续显示，
      新字段只在主动配置后接管。
    */
    nextStopPrimaryTitle:
      textOf(record.nextStopPrimaryTitle, 120) ??
      textOf(record.nextStopValue, 120),
    nextStopPrimaryCaption: textOf(record.nextStopPrimaryCaption, 200),
    nextStopSecondaryTitle: textOf(record.nextStopSecondaryTitle, 120),
    nextStopSecondaryCaption: textOf(record.nextStopSecondaryCaption, 200),
  };
}

/** 替换 hero 文案里的占位符；不认识的占位符原样保留。 */
function fillTemplate(
  template: string,
  values: Record<string, number>,
): string {
  return template.replace(/\{([a-zA-Z]+)\}/g, (whole, key: string) =>
    key in values ? String(values[key]) : whole,
  );
}

/** 把设置里的 hero 配置变成可直接渲染的文案。 */
export function resolveTravelHero(
  config: TravelHeroSettings,
  progress: TravelYearProgress,
): TravelHero {
  const values = {
    year: progress.year,
    daysPassed: progress.daysPassed,
    daysLeft: progress.daysLeft,
  };

  return {
    eyebrow: fillTemplate(config.eyebrow, values),
    title: fillTemplate(config.title, values),
    description: fillTemplate(config.description, values),
    background: imageOf(config.background),
    boardLabel: config.boardLabel,
    boardCaption: config.boardCaption,
    boardNote: config.boardNote,
    statTicketsLabel: config.statTicketsLabel,
    statRegionsLabel: config.statRegionsLabel,
    statCountriesLabel: config.statCountriesLabel,
    trackLabel: config.trackLabel,
    trackValue: config.trackValue,
    planetsLabel: config.planetsLabel,
    /*
      逗号、全角逗号与顿号都算分隔符；设计面板按逗号拼回，读取侧保持宽松。
      空串拆出空数组，标签组整块不渲染。
    */
    planets: config.planets
      .split(/[,，、]/)
      .map((tag) => tag.trim())
      .filter((tag) => tag !== ""),
    showBoard: config.showBoard,
    showProgress: config.showProgress,
    showStats: config.showStats,
  };
}

/** 设置读取失败或未配置时的兜底，与前台既有文案一致。 */
export const FALLBACK_TRAVEL_HERO: TravelHeroSettings = DEFAULT_TRAVEL_HERO;
