import "server-only";

import type { TemplateSource } from "@/lib/apps/registry";
import type { PathTransaction } from "@/lib/services/path-conflicts";

import { and, asc, desc, eq, ilike, or, sql, type SQL } from "drizzle-orm";
import { z } from "zod";

import { db } from "@/lib/db";
import {
  pages,
  type Page,
  type PageApp,
  type PageMeta,
  type PageStatus,
} from "@/lib/db/schema";
import {
  fail,
  ok,
  validationFailure,
  violatedConstraint,
  type ActionResult,
} from "@/lib/errors";
/*
   slug 的生成与去重复用文章的实现（`slugify` 只认 ASCII，中文标题会得到空串，
  由 `slugFromNow` 兜底；`withNumericSuffix` 负责「标识被占用时加 -2/-3」）。
  复制到此处只会让「什么算合法 slug」出现第二份定义，而两份定义迟早会走散。
*/
import {
  slugFromNow,
  withNumericSuffix,
} from "@/lib/validation/articles";
import {
  checkPagePathConflicts,
  normalizePageSlug,
  pageSlugShapeProblem,
  type PathConflict,
} from "@/lib/services/page-paths";
/*
  模板注册表与表单值校验来自 pt/registry 与 pt/renderer（跨分支依赖）。两处都用
  动态 import：模块加载期不牵入未合并的模块，`check:data` 一类只 import 服务层的
  脚本照常可运行；合并后调用时再加载。
*/
import {
  getProtectedHomepagePageIds,
  lockHomepageWrites,
  templateAllowsHomepage,
} from "@/lib/services/homepage";
import { pageImmersiveNavSchema, pageTocSchema } from "@/lib/validation/pages";
import { projectOk } from "@/lib/lexical/project";

/**
 * 独立页面的领域服务。
 *
 *  权限语义：服务层不证明身份。 读写的鉴权在调用方（Server Action 入口过
 * `requireEditor()`）；此处只负责查询、校验业务不变量与投影形状。
 *
 * ── 与文章/随笔服务的关系 
 * 三者共享「slug 唯一」「草稿无发布时间」两条不变量，但页面的内容量级与生命周期
 * 完全不同（无分类/标签/时间线/RSS），所以单独一个服务而不是硬塞进 `articles.ts`。
 * 共享的只是 slug 工具与 `ActionResult` 约定。
 */

/* 形状                                                                        */

/* 状态枚举从 schema 再导出：动作层与数据契约只需要认服务层的形状，
   不必把 `@/lib/db/schema` 也当成交互面导进去。 */
export type { PageStatus } from "@/lib/db/schema";

export type PageSummary = {
  id: string;
  slug: string;
  title: string;
  /** 页头副标题，留空表示不显示。 */
  subtitle: string | null;
  /** 前台是否显示页面标题。 */
  showTitle: boolean;
  /** 前台是否显示页面副标题。 */
  showSubtitle: boolean;
  showToc: boolean;
  /** 页面级沉浸式导航栏。 */
  immersiveNav: boolean;
  isHomepage: boolean;
  isProtectedHomepage?: boolean;
  status: PageStatus;
  /** 页面模板 id（注册表里的标识，例如 `system.default`、`linker.apply`）。 */
  templateId: string;
  /** 模板声明的表单值，键为模板 YAML `forms` 的 `route`。 */
  formData: Record<string, unknown>;
  excerpt: string | null;
  sortOrder: number;
  publishedAt: Date | null;
  contentFormat: Page["contentFormat"];
  updatedAt: Date;
};

export type PageListItem = PageSummary;

export type PageDetail = PageSummary & {
  content: string;
  meta: PageMeta;
  createdAt: Date;
};

export type PageDraft = {
  title: string;
  slug?: string;
  subtitle?: string | null;
  showTitle?: boolean;
  showSubtitle?: boolean;
  showToc?: boolean;
  immersiveNav?: boolean;
  content?: string;
  contentFormat?: Page["contentFormat"];
  excerpt?: string | null;
  status?: PageStatus;
  /** 模板 id；缺省 `system.default`。 */
  templateId?: string;
  /** 模板表单值；缺省空对象，声明过的表单按空值补齐。 */
  formData?: Record<string, unknown>;
  seoTitle?: string | null;
  seoDescription?: string | null;
  sortOrder?: number;
};

export type PagePatch = Partial<PageDraft>;

/**
 * 后台模板选择器的选项。
 *
 * 只含选择器与表单编辑区需要的字段：模板正文与块结构属于渲染器，不在后台展开。
 * 不可用模板仍然列出（页面可能正引用该模板），由界面标注并禁止选中。
 */
export type PageTemplateOption = {
  source?: TemplateSource;
  appName?: string;
  trustDomain?: boolean;
  unavailableReason?: string;
  id: string;
  appId: string;
  label: string;
  description: string | null;
  available: boolean;
  /** 正文四档；不可用模板为 null。 */
  body: "HIDE" | "TOP" | "BOTTOM" | "CUSTOM" | null;
  /** 模板声明的表单；`route` 是表单注册表标识，也是 `formData` 的键。 */
  forms: Array<{ route: string; label: string }>;
};

/**
 * 正文的渲染输入。
 *
 * 两条格式各给一个字段，调用方按 `format` 分岔即可；不在此处转换成 React 节点，
 * 也不新建渲染器：Markdown 与 Lexical 的渲染链路与文章、随笔共用同一套实现。
 */
export type PageRenderBody =
  | { format: "markdown"; markdown: string }
  | { format: "lexical"; lexicalState: string };

const contentFormatValues = ["markdown", "lexical"] as const;
const pageStatusValues = ["draft", "published"] as const;

/**
 * 模板表单值只作存储与传递，不参与排序筛选；上限防止被改过的请求写入超大对象。
 *
 * 块页面的整份块列表也写进该列，上限按「整页块数据 1,000,000 字符」设定
 * （见 docs/待拍板问题清单.md P10）。300 块、每块富文本正文 200,000 字符的
 * 极端组合会先被块自身校验拦住，此处的数字是整份值的总闸门。
 */
const MAX_FORM_DATA_LENGTH = 1_000_000;

/*
   校验放在服务层而不是 `lib/validation/`：本轮页面还只有服务层一个消费者，
  而接口层（action）只做「鉴权后转发」。等接口落地、前台也需要同一份形状时，
  再把该逻辑挪进 `lib/validation/pages.ts` —— 届时才有第二个需要该逻辑的地方。

  `content` 上限 2,000,000 字符：一条防御性的上限，避免被改过的请求把任意大的正文
  写进 text 列；正常页面远到不了该量级。
*/
const draftSchema = z.object({
  title: z.string().trim().min(1).max(200),
  slug: z.string().trim().max(120).optional(),
  subtitle: z.string().trim().max(300).nullish(),
  showTitle: z.boolean().default(true),
  showSubtitle: z.boolean().default(true),
  showToc: pageTocSchema.default(true),
  immersiveNav: pageImmersiveNavSchema.default(false),
  content: z.string().max(2_000_000).default(""),
  contentFormat: z.enum(contentFormatValues).default("markdown"),
  excerpt: z.string().trim().max(500).nullish(),
  status: z.enum(pageStatusValues).default("draft"),
  templateId: z.string().trim().min(1).max(100).default("system.default"),
  formData: z.record(z.string(), z.unknown()).default({}),
  seoTitle: z.string().trim().max(200).nullish(),
  seoDescription: z.string().trim().max(500).nullish(),
  sortOrder: z.number().int().min(-100_000).max(100_000).default(0),
});

/*
   patch 单独列一份字段表，不用 `draftSchema.partial()`：`.partial()` 会保留各字段
   的 `.default()`，未传的键也被填成默认值 —— 更新时会把正文、状态、表单值一起覆盖掉。
   本表只保留可改字段，且一律 optional，未传即不动。
*/
const patchSchema = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  slug: z.string().trim().max(120).optional(),
  subtitle: z.string().trim().max(300).nullish(),
  showTitle: z.boolean().optional(),
  showSubtitle: z.boolean().optional(),
  showToc: pageTocSchema.optional(),
  immersiveNav: pageImmersiveNavSchema.optional(),
  content: z.string().max(2_000_000).optional(),
  contentFormat: z.enum(contentFormatValues).optional(),
  excerpt: z.string().trim().max(500).nullish(),
  status: z.enum(pageStatusValues).optional(),
  templateId: z.string().trim().min(1).max(100).optional(),
  formData: z.record(z.string(), z.unknown()).optional(),
  seoTitle: z.string().trim().max(200).nullish(),
  seoDescription: z.string().trim().max(500).nullish(),
  sortOrder: z.number().int().min(-100_000).max(100_000).optional(),
});

const statusSchema = z.enum(pageStatusValues);

/* 投影                                                                        */

function legacyPageApp(templateId: string): PageApp {
  switch (templateId) {
    case "system.full-width":
      return "full-width";
    case "system.blank":
      return "blank";
    default:
      return "default";
  }
}

function toSummary(row: Page): PageSummary {
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    subtitle: row.subtitle,
    showTitle: row.showTitle,
    showSubtitle: row.showSubtitle,
    showToc: row.showToc,
    immersiveNav: row.immersiveNav,
    isHomepage: row.isHomepage,
    status: row.status,
    templateId: row.templateId,
    formData: row.formData ?? {},
    excerpt: row.excerpt,
    sortOrder: row.sortOrder,
    publishedAt: row.publishedAt,
    contentFormat: row.contentFormat,
    updatedAt: row.updatedAt,
  };
}

function toDetail(row: Page): PageDetail {
  return {
    ...toSummary(row),
    content: row.content,
    meta: row.meta ?? { app: "default" },
    createdAt: row.createdAt,
  };
}

/* 分页游标                                                                    */

/*
  游标是不透明字符串：调用方只负责把 `nextCursor` 原样传回来，不解析该。里面装的是
  「最后一行在排序里的位置」，而不是 offset —— offset 在「读取期间有人插入/删除」时
  会重复或漏掉行。

  两种排序各用一个编码：后台按 `updatedAt desc, id desc`，前台按 `sortOrder asc, id asc`。
  游标与排序绑定，混用会读出无意义的结果，所以编码里带上排序标识。
*/
const CURSOR_PREFIX = "p1";

function encodeCursor(sort: "admin" | "public", row: Page): string {
  const key =
    sort === "admin"
      ? row.updatedAt.toISOString()
      : String(row.sortOrder).padStart(12, "0");

  return Buffer.from(
    JSON.stringify({ v: CURSOR_PREFIX, sort, key, id: row.id }),
  ).toString("base64url");
}

function decodeCursor(
  sort: "admin" | "public",
  cursor: string | null | undefined,
): { key: string; id: string } | null {
  if (cursor === null || cursor === undefined) return null;

  try {
    const parsed = JSON.parse(
      Buffer.from(cursor, "base64url").toString("utf8"),
    ) as { v?: unknown; sort?: unknown; key?: unknown; id?: unknown };

    if (
      parsed.v !== CURSOR_PREFIX ||
      parsed.sort !== sort ||
      typeof parsed.key !== "string" ||
      typeof parsed.id !== "string"
    ) {
      throw new Error("bad cursor shape");
    }

    return { key: parsed.key, id: parsed.id };
  } catch {
    /*
      游标只应当来自上一次读取的结果。解析不了说明调用方自身拼了一个 —— 此即程序
      错误而不是业务拒绝，所以抛异常，让异常在上层日志里显形，而不是悄悄从头开始
      （静默从头会表现为「翻页翻回第一页」）。
    */
    throw new Error("分页游标无效。");
  }
}

/* slug                                                                        */

const MAX_SLUG_ATTEMPTS = 50;

/** 由一个基础串找一个空闲 slug。已占用时依次试 `-2`、`-3`…… */
async function freeSlug(base: string, tx: PathTransaction): Promise<string | null> {
  const seed = base === "" ? slugFromNow() : base;

  for (let n = 1; n <= MAX_SLUG_ATTEMPTS; n += 1) {
    const candidate = n === 1 ? seed : withNumericSuffix(seed, n);

    if (await checkPagePathConflicts({ slug: candidate, tx }) === null) return candidate;
  }

  return null;
}

/** 冲突转成 ActionResult。页面 slug 重复沿用 DUPLICATE_SLUG，其余是 VALIDATION。 */
function slugConflictFailure(
  conflict: PathConflict,
): Extract<ActionResult<never>, { ok: false }> {
  if (conflict.kind === "page") {
    return fail("DUPLICATE_SLUG", "该页面地址已被占用。", {
      slug: [conflict.message],
    });
  }

  return fail("VALIDATION", "该页面地址与站点已有地址冲突。", {
    slug: [conflict.message],
  });
}

/* 读取                                                                        */

/** 后台列表：全部状态，按最近修改排。 */
export async function listPages(input: {
  status?: PageStatus;
  matching?: string;
  limit?: number;
  cursor?: string | null;
}): Promise<{ items: PageListItem[]; nextCursor: string | null }> {
  const limit = Math.min(Math.max(input.limit ?? 20, 1), 100);
  const position = decodeCursor("admin", input.cursor);
  const keyword = input.matching?.trim();

  const filters = [
    input.status ? eq(pages.status, input.status) : undefined,
    keyword
      ? or(
          ilike(pages.title, `%${keyword}%`),
          ilike(pages.slug, `%${keyword}%`),
        )
      : undefined,
    position
      ? sql`(${pages.updatedAt}, ${pages.id}) < (${new Date(position.key)}::timestamptz, ${position.id}::uuid)`
      : undefined,
  ].filter((clause): clause is SQL<unknown> => clause !== undefined);

  const rows = await db
    .select()
    .from(pages)
    .where(filters.length > 0 ? and(...filters) : undefined)
    .orderBy(desc(pages.updatedAt), desc(pages.id))
    .limit(limit + 1);

  const hasMore = rows.length > limit;
  const pageRows = hasMore ? rows.slice(0, limit) : rows;

  const protectedIds = await getProtectedHomepagePageIds();
  return {
    items: pageRows.map((row) => ({
      ...toSummary(row),
      isProtectedHomepage: protectedIds.has(row.id),
    })),
    nextCursor:
      hasMore && pageRows.length > 0
        ? encodeCursor("admin", pageRows[pageRows.length - 1])
        : null,
  };
}

/** 前台页面索引：只有已发布，按 `sortOrder` 升序。 */
export async function listPublishedPages(input?: {
  limit?: number;
  cursor?: string | null;
}): Promise<{ items: PageSummary[]; nextCursor: string | null }> {
  const limit = Math.min(Math.max(input?.limit ?? 20, 1), 100);
  const position = decodeCursor("public", input?.cursor);

  const filters = [
    eq(pages.status, "published"),
    eq(pages.isHomepage, false),
    position
      ? sql`(${pages.sortOrder}, ${pages.id}) > (${Number(position.key)}::integer, ${position.id}::uuid)`
      : undefined,
  ].filter((clause): clause is SQL<unknown> => clause !== undefined);

  const rows = await db
    .select()
    .from(pages)
    .where(and(...filters))
    .orderBy(asc(pages.sortOrder), asc(pages.id))
    .limit(limit + 1);

  const hasMore = rows.length > limit;
  const pageRows = hasMore ? rows.slice(0, limit) : rows;

  return {
    items: pageRows.map(toSummary),
    nextCursor:
      hasMore && pageRows.length > 0
        ? encodeCursor("public", pageRows[pageRows.length - 1])
        : null,
  };
}

/** 后台按 id 或 slug 取一条，草稿也算。 */
export async function getPageForAdmin(input: {
  by: { id: string } | { slug: string };
}): Promise<PageDetail | null> {
  const condition =
    "id" in input.by
      ? eq(pages.id, input.by.id)
      : eq(pages.slug, input.by.slug);

  const [row] = await db.select().from(pages).where(condition)
    .orderBy(asc(pages.isHomepage)).limit(1);
  if (!row) return null;

  const protectedIds = await getProtectedHomepagePageIds();
  return { ...toDetail(row), isProtectedHomepage: protectedIds.has(row.id) };
}

/**
 * 前台按 slug 取一条。
 *
 *  只返回已发布的：草稿的存在本身不该从公开读取里漏出去（返回 `null` 与「不存在」
 * 一致，调用方据此 404）。
 */
export async function getPublishedPage(input: {
  by: { slug: string } | { id: string };
}): Promise<PageDetail | null> {
  const condition = "id" in input.by
    ? eq(pages.id, input.by.id)
    : and(eq(pages.slug, input.by.slug), eq(pages.isHomepage, false));
  const [row] = await db
    .select()
    .from(pages)
    .where(
      and(
        condition,
        eq(pages.status, "published"),
      ),
    )
    .limit(1);

  return row ? toDetail(row) : null;
}

/**
 * 按模板找一条已发布页面 —— Linker 首页查找「友链申请」入口用。
 *
 * 同一模板可能对应多条页面，返回 `sortOrder` 最小的一条；并列时按 id 升序，
 * 结果稳定。只给 slug：调用方需要的是地址。
 */
export async function getPublishedPageByTemplate(
  templateId: string,
): Promise<{ slug: string } | null> {
  const [row] = await db
    .select({ slug: pages.slug })
    .from(pages)
    .where(
      and(eq(pages.templateId, templateId), eq(pages.status, "published"), eq(pages.isHomepage, false)),
    )
    .orderBy(asc(pages.sortOrder), asc(pages.id))
    .limit(1);

  return row ?? null;
}

/**
 * 模板 YAML 里声明的一项表单。
 *
 * 形状与 pt/registry 的模板 schema 一致；此处只取选择器与校验需要的两项。
 */
type TemplateFormInfo = {
  route: string;
  label: string;
};

/**
 * 后台模板选择器的选项清单。
 *
 * 可用模板从注册表取，并解析出正文档位与声明的表单；不可用模板也列出（页面可能
 * 正引用），由界面标注不可选。
 */
export async function listPageTemplateOptions(): Promise<PageTemplateOption[]> {
  const { listPageTemplates, resolvePageTemplate } = await import(
    "@/lib/apps/registry"
  );
  const { available, unavailable } = await listPageTemplates();
  const options: PageTemplateOption[] = [];

  for (const template of available) {
    const resolved = await resolvePageTemplate(template.id);
    const body = resolved.ok ? resolved.data.template.body : null;
    const forms: TemplateFormInfo[] = resolved.ok
      ? Object.values(
          resolved.data.template.forms as Record<string, TemplateFormInfo>,
        )
      : [];

    options.push({
      id: template.id,
      appId: template.appId,
      label: template.label,
      description: template.description,
      source: template.source,
      appName: template.appName,
      trustDomain: template.trustDomain,
      unavailableReason: template.unavailableReason,
      available: resolved.ok,
      body,
      forms: forms.map((form) => ({
        route: form.route,
        label: form.label,
      })),
    });
  }

  for (const template of unavailable) {
    options.push({
      id: template.id,
      appId: template.appId,
      label: template.label,
      description: template.description,
      source: template.source,
      appName: template.appName,
      trustDomain: template.trustDomain,
      unavailableReason: template.unavailableReason,
      available: false,
      body: null,
      forms: [],
    });
  }

  return options;
}

/**
 * sitemap 所需的已发布页面地址。
 *
 * 只取 slug 与更新时间：sitemap 不渲染页面，多取正文只会把整篇内容读进内存。
 * 按 `sortOrder` 排，与前台页面列表的顺序一致。
 */
export async function listPublishedPageRoutes(): Promise<
  { slug: string; updatedAt: Date }[]
> {
  return db
    .select({ slug: pages.slug, updatedAt: pages.updatedAt })
    .from(pages)
    .where(and(eq(pages.status, "published"), eq(pages.isHomepage, false)))
    .orderBy(asc(pages.sortOrder), asc(pages.id));
}

/**
 * 正文的渲染输入。
 *
 * `contentFormat` 为 `lexical` 时返回 Lexical 状态字符串（写入侧已校验其为合法状态）；
 * 其余情况按 Markdown 处理。不在此处做转换与渲染，避免出现第二套解析路径。
 */
export function pageRenderBody(
  page: Pick<PageDetail, "content" | "contentFormat">,
): PageRenderBody {
  if (page.contentFormat === "lexical") {
    return { format: "lexical", lexicalState: page.content };
  }

  return { format: "markdown", markdown: page.content };
}

/* 写入                                                                        */

/**
 * 模板与表单值的联合校验。
 *
 * 模板必须已注册且当前可用（注册表判定：已登记、App 启用、YAML 通过校验、摘要匹配）。
 * 模板声明的每个表单都校验一次：缺值按空值补齐，已有值过该表单的校验函数；声明之外
 * 的键原样保留 —— 切换模板时旧表单值不能丢，切回去要能恢复。
 *
 * 跨分支依赖：`resolvePageTemplate` 来自 pt/registry，`emptyPageFormValue` /
 * `validatePageFormValue` 来自 pt/renderer 的 page-form-values（零 React 纯模块，
 * 服务端与探针都能加载）。合并顺序为 registry、pages、renderer，因此本分支单独
 * 检出时类型检查会在对应 import 上失败。
 */
async function validateTemplateDraft(
  templateId: string,
  formData: Record<string, unknown>,
): Promise<
  | { ok: true; formData: Record<string, unknown> }
  | { ok: false; result: Extract<ActionResult<never>, { ok: false }> }
> {
  const [{ resolvePageTemplate }, { emptyPageFormValue, validatePageFormValue }] =
    await Promise.all([
      import("@/lib/apps/registry"),
      import("@/lib/apps/page-form-values"),
    ]);

  const resolved = await resolvePageTemplate(templateId);

  if (!resolved.ok) {
    const message =
      resolved.reason === "unknown"
        ? "页面模板不存在。"
        : resolved.reason === "disabled"
          ? "页面模板所属的应用已关闭。"
          : "页面模板不可用。";

    return {
      ok: false,
      result: fail("VALIDATION", message, { templateId: [message] }),
    };
  }

  const next: Record<string, unknown> = { ...formData };
  const problems: string[] = [];

  const forms = resolved.data.template.forms as Record<
    string,
    TemplateFormInfo
  >;

  for (const form of Object.values(forms)) {
    const raw = next[form.route];
    const value = raw === undefined ? emptyPageFormValue(form.route) : raw;
    const checked = validatePageFormValue(form.route, value);

    if (!checked.ok) {
      problems.push(`${form.label}：${checked.message}`);
      continue;
    }

    next[form.route] = checked.value;
  }

  if (problems.length > 0) {
    return {
      ok: false,
      result: fail("VALIDATION", "页面表单内容不合法。", { formData: problems }),
    };
  }

  if (JSON.stringify(next).length > MAX_FORM_DATA_LENGTH) {
    const message = "页面表单内容过大。";
    return {
      ok: false,
      result: fail("VALIDATION", message, { formData: [message] }),
    };
  }

  return { ok: true, formData: next };
}

/**
 * 新建页面。
 *
 * slug 规则：给了就用（重复则返回 `DUPLICATE_SLUG`，不自动加后缀 —— 站主显式指定
 * 的地址被悄悄改掉，比报一句「已被占用」更糟）；没给则由标题推导，推导结果被占用时
 * 自动加 `-2`、`-3`（与文章的同一条取舍）。
 */
export async function createPage(
  draft: PageDraft,
): Promise<ActionResult<PageDetail>> {
  const parsed = draftSchema.safeParse(draft);
  if (!parsed.success) return validationFailure(parsed.error);

  const data = parsed.data;

  /*
    Lexical 状态必须能被项目自身的投影函数读懂。Markdown 原样接受：解析发生在
    渲染链路，写入侧不重复实现。
  */
  if (data.contentFormat === "lexical" && !projectOk(data.content)) {
    return fail("VALIDATION", "正文不是合法的 Lexical 状态。", {
      content: ["正文不是合法的 Lexical 状态。"],
    });
  }

  const templateCheck = await validateTemplateDraft(
    data.templateId,
    data.formData,
  );

  if (!templateCheck.ok) return templateCheck.result;

  const explicitSlug =
    data.slug !== undefined && data.slug.trim() !== ""
      ? normalizePageSlug(data.slug)
      : null;

  if (explicitSlug !== null && explicitSlug === "") {
    return fail("VALIDATION", "页面地址无效。", {
      slug: ["请填写由小写字母、数字、连字符与斜杠组成的地址。"],
    });
  }

  try {
    return await db.transaction(async (tx) => {
      await lockHomepageWrites(tx);

      if (explicitSlug !== null) {
        const shapeProblem = pageSlugShapeProblem(explicitSlug);

        if (shapeProblem !== null) {
          return fail("VALIDATION", "页面地址无效。", { slug: [shapeProblem] });
        }

        const conflict = await checkPagePathConflicts({ slug: explicitSlug, tx });

        if (conflict !== null) return slugConflictFailure(conflict);
      }

      let slug: string;

      if (explicitSlug !== null) {
        slug = explicitSlug;
      } else {
        const available = await freeSlug(normalizePageSlug(data.title), tx);
        if (available === null) {
          return fail("VALIDATION", "未找到可用的页面地址，请填写自定义地址。");
        }
        slug = available;
      }

      const meta: PageMeta = {
        app: legacyPageApp(data.templateId),
        seoTitle: data.seoTitle ?? null,
        seoDescription: data.seoDescription ?? null,
      };

      const [row] = await tx
        .insert(pages)
        .values({
          title: data.title,
          slug,
          subtitle: data.subtitle ?? null,
          showTitle: data.showTitle,
          showSubtitle: data.showSubtitle,
          showToc: data.showToc,
          immersiveNav: data.immersiveNav,
          content: data.content,
          contentFormat: data.contentFormat,
          excerpt: data.excerpt ?? null,
          status: data.status,
          publishedAt: data.status === "published" ? new Date() : null,
          meta,
          templateId: data.templateId,
          formData: templateCheck.formData,
          sortOrder: data.sortOrder,
        })
        .returning();

      if (!row) throw new Error("创建页面后未取得页面记录。");
      return ok(toDetail(row));
    });
  } catch (error) {
    if (violatedConstraint(error)?.includes("pages_slug")) {
      return fail("DUPLICATE_SLUG", "该页面地址已被占用。", {
        slug: ["该页面地址已被占用。"],
      });
    }

    throw error;
  }
}

/** 修改页面。只写 patch 里出现的字段。 */
export async function updatePage(input: {
  id: string;
  patch: PagePatch;
}): Promise<ActionResult<PageDetail>> {
  const parsed = patchSchema.safeParse(input.patch);
  if (!parsed.success) return validationFailure(parsed.error);

  const patch = parsed.data;
  try {
    return await db.transaction(async (tx) => {
      await lockHomepageWrites(tx);
      const [current] = await tx
        .select()
        .from(pages)
        .where(eq(pages.id, input.id))
        .limit(1);

      if (!current) return fail("NOT_FOUND", "页面不存在。");

      const protectedIds = await getProtectedHomepagePageIds(tx);
      const isProtectedHomepage = protectedIds.has(current.id);
      if (isProtectedHomepage) {
        if (patch.status === "draft") {
          return fail("VALIDATION", "首页页面不能退回草稿，请先切换首页。");
        }
        if (patch.slug?.trim() && normalizePageSlug(patch.slug) !== normalizePageSlug(current.slug)) {
          return fail("VALIDATION", "首页页面的地址已锁定，请先切换首页。");
        }
        if (patch.templateId !== undefined && patch.templateId !== current.templateId &&
            !(await templateAllowsHomepage(patch.templateId))) {
          return fail("VALIDATION", "首页页面须使用支持设为首页的模板，请先切换首页。");
        }
      }

      /*
        正文格式与内容可能只改一边：以合并后的值为准再校验 Lexical 状态，避免出现
        「格式改成 lexical 但正文仍是 Markdown」此类保存后才在渲染时失败的组合。
      */
      const nextFormat = patch.contentFormat ?? current.contentFormat;
      const nextContent = patch.content ?? current.content;

      if (nextFormat === "lexical" && !projectOk(nextContent)) {
        return fail("VALIDATION", "正文不是合法的 Lexical 状态。", {
          content: ["正文不是合法的 Lexical 状态。"],
        });
      }

      /*
        模板与表单值只在显式传入时校验：页面可能正引用一个已不可用的模板，只改标题
        不该被模板可用性挡住；显式改模板或表单值时，校验与新建同一套。
      */
      const nextTemplateId = patch.templateId ?? current.templateId;
      const nextFormData = patch.formData ?? current.formData ?? {};
      let validatedFormData = nextFormData;

      if (patch.templateId !== undefined || patch.formData !== undefined) {
        const templateCheck = await validateTemplateDraft(
          nextTemplateId,
          nextFormData,
        );

        if (!templateCheck.ok) return templateCheck.result;

        validatedFormData = templateCheck.formData;
      }

      let slug = current.slug;

      if (patch.slug !== undefined && patch.slug.trim() !== "") {
        const normalized = normalizePageSlug(patch.slug);
        slug = isProtectedHomepage && normalized === normalizePageSlug(current.slug)
          ? current.slug
          : normalized;

        if (slug === "") {
          return fail("VALIDATION", "页面地址无效。", {
            slug: ["请填写由小写字母、数字、连字符与斜杠组成的地址。"],
          });
        }

        if (slug !== current.slug) {
          const shapeProblem = pageSlugShapeProblem(slug);

          if (shapeProblem !== null) {
            return fail("VALIDATION", "页面地址无效。", { slug: [shapeProblem] });
          }

          const conflict = await checkPagePathConflicts({
            slug,
            tx,
            ownPageId: current.id,
            ownCurrentSlug: current.slug,
          });

          if (conflict !== null) return slugConflictFailure(conflict);
        }
      }

      /*
        发布时间的折算：发布时无发布时间就写现在；退回草稿时清空。与文章的不变量一致
        （见 `articles.publishedAt` 的注释）。只改正文不影响 `publishedAt`。
      */
      const status = patch.status ?? current.status;
      const publishedAt =
        status === "published" ? (current.publishedAt ?? new Date()) : null;

      const meta: PageMeta = {
        app: legacyPageApp(nextTemplateId),
        seoTitle:
          patch.seoTitle !== undefined
            ? patch.seoTitle
            : (current.meta?.seoTitle ?? null),
        seoDescription:
          patch.seoDescription !== undefined
            ? patch.seoDescription
            : (current.meta?.seoDescription ?? null),
      };

      const [row] = await tx
        .update(pages)
        .set({
          title: patch.title ?? current.title,
          slug,
          subtitle:
            patch.subtitle !== undefined ? patch.subtitle : current.subtitle,
          showTitle: patch.showTitle ?? current.showTitle,
          showSubtitle: patch.showSubtitle ?? current.showSubtitle,
          showToc: patch.showToc ?? current.showToc,
          immersiveNav: patch.immersiveNav ?? current.immersiveNav,
          content: patch.content ?? current.content,
          contentFormat: patch.contentFormat ?? current.contentFormat,
          excerpt:
            patch.excerpt !== undefined ? patch.excerpt : current.excerpt,
          status,
          publishedAt,
          meta,
          templateId: nextTemplateId,
          formData: validatedFormData,
          sortOrder: patch.sortOrder ?? current.sortOrder,
        })
        .where(eq(pages.id, input.id))
        .returning();

      if (!row) throw new Error("保存页面时页面记录丢失。");
      return ok({ ...toDetail(row), isProtectedHomepage });
    });
  } catch (error) {
    if (violatedConstraint(error)?.includes("pages_slug")) {
      return fail("DUPLICATE_SLUG", "该页面地址已被占用。", {
        slug: ["该页面地址已被占用。"],
      });
    }

    throw error;
  }
}

/** 删除页面。地址从此不可访问 —— 前台无软删除/回收站层。 */
export async function deletePage(id: string): Promise<ActionResult<void>> {
  return db.transaction(async (tx) => {
    await lockHomepageWrites(tx);
    if ((await getProtectedHomepagePageIds(tx)).has(id)) {
      return fail("VALIDATION", "首页页面不能删除，请先切换首页。");
    }

    const [row] = await tx.delete(pages).where(eq(pages.id, id)).returning({ id: pages.id });
    return row ? ok() : fail("NOT_FOUND", "页面不存在。");
  });
}

/** 发布或撤回页面，只修改状态和发布时间。 */
export async function setPageStatus(input: {
  id: string;
  status: PageStatus;
}): Promise<ActionResult<PageSummary>> {
  const parsed = statusSchema.safeParse(input.status);
  if (!parsed.success) {
    return fail("VALIDATION", "页面状态无效。", {
      status: ["页面状态无效。"],
    });
  }

  return db.transaction(async (tx) => {
    await lockHomepageWrites(tx);
    const [current] = await tx.select().from(pages).where(eq(pages.id, input.id));
    if (!current) return fail("NOT_FOUND", "页面不存在。");

    const isProtectedHomepage = (await getProtectedHomepagePageIds(tx)).has(input.id);
    const status = parsed.data;
    if (isProtectedHomepage && status === "draft") {
      return fail("VALIDATION", "首页页面不能退回草稿，请先切换首页。");
    }

    const [row] = await tx.update(pages)
      .set({
        status,
        publishedAt: status === "published" ? (current.publishedAt ?? new Date()) : null,
      })
      .where(eq(pages.id, input.id))
      .returning();
    if (!row) throw new Error("修改发布状态时页面记录丢失。");
    return ok({ ...toSummary(row), isProtectedHomepage });
  });
}
