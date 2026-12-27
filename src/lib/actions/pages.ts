"use server";

import { revalidatePath } from "next/cache";

import { requireDashboardEditorAction } from "@/lib/auth/guard";
import { fail, ok, type ActionResult } from "@/lib/errors";
import {
  createPage as createPageInService,
  deletePage as deletePageInService,
  getPageForAdmin,
  listPages,
  pageRenderBody,
  setPageStatus as setPageStatusInService,
  updatePage as updatePageInService,
  type PageDetail,
  type PageDraft,
  type PagePatch,
  type PageRenderBody,
  type PageStatus,
  type PageSummary,
} from "@/lib/services/pages";

/**
 * 独立页面的 Server Actions。
 *
 * 每个动作三件事：入口 `requireDashboardEditorAction()` 鉴权、委托服务层（校验与落库都在该处）、
 * 让受影响的路径失效。可以预期的失败以 `ActionResult` 返回，只有真正意外的问题
 * 才抛出去交给错误边界。
 *
 * 注意：Server Action 的参数来自网络，类型标注在运行时不存在 —— 标签对象先做形状校验
 * 再交给服务层；语义校验（slug 合法、字段长度）由服务层的 zod schema 负责。
 */

const PAGE_STATUSES: readonly PageStatus[] = ["draft", "published"];

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function asOptionalString(value: unknown, max: number): string | undefined | null {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "string" || value.length > max) return null;
  return value;
}

/**
 * 让页面相关路径失效。
 *
 * 注意：此处刻意不调契约层的 `invalidate()`：全库无绑定 `cacheTag()`，该标签更新
 * 是一次空转（见 `lib/cache-tags.ts` 末尾的记录）。真正生效的是 `revalidatePath`。
 *
 * 前台页面的公开地址是根级的 `/<slug>`（由 `(site)/[...path]` 兜底路由解析），
 * 所以改了 slug 或删了页面时，旧地址与新地址都要失效。
 */
function invalidatePages(slugs: readonly (string | undefined)[] = []): void {
  revalidatePath("/dashboard/pages");

  for (const slug of slugs) {
    if (slug) revalidatePath(`/${slug}`);
  }
}

/**
 * 控制台的页面列表。
 *
 * `in` 只表达「在哪个范围里取」：目前只有控制台（`"dashboard"` 或
 * `{ scope: "dashboard", status }`）。前台公开列表不走该动作 —— 该职责属于数据契约
 * `pageSummary` 的职责，同一语义不允许两个入口。
 */
export async function fetchPages(input: {
  in?: "dashboard" | { scope?: "dashboard"; status?: PageStatus };
  matching?: string;
  limit?: number;
  cursor?: string;
} = {}): Promise<ActionResult<{ items: PageSummary[]; nextCursor: string | null }>> {
  const auth = await requireDashboardEditorAction();
  if (!auth.ok) return auth;

  const options = asRecord(input) ?? {};
  const rangeInput = options.in;
  const range = asRecord(rangeInput);

  const scope = typeof rangeInput === "string" ? rangeInput : (range?.scope ?? "dashboard");
  if (scope !== "dashboard") {
    return fail("VALIDATION", "页面范围无效。");
  }

  const status = typeof rangeInput === "string" ? undefined : range?.status;
  if (status !== undefined && !PAGE_STATUSES.includes(status as PageStatus)) {
    return fail("VALIDATION", "页面状态无效。");
  }

  const matching = asOptionalString(options.matching, 200);
  if (matching === null) return fail("VALIDATION", "搜索词无效。");

  const cursor = asOptionalString(options.cursor, 500);
  if (cursor === null) return fail("VALIDATION", "分页游标无效。");

  const limit = options.limit;
  if (
    limit !== undefined &&
    (typeof limit !== "number" || !Number.isInteger(limit) || limit < 1 || limit > 100)
  ) {
    return fail("VALIDATION", "每页数量无效。");
  }

  /*
    游标只能原样回传上一次结果；被改过的游标服务层会抛错。属于预期失败，
    映射成 VALIDATION —— 但只认该种错误，数据库不可用仍然往上抛。
  */
  try {
    const result = await listPages({
      status: status as PageStatus | undefined,
      matching,
      limit,
      cursor: cursor ?? null,
    });

    return ok(result);
  } catch (error) {
    if (error instanceof Error && error.message.includes("游标")) {
      return fail("VALIDATION", "分页游标无效。");
    }

    throw error;
  }
}

export async function fetchPage(input: {
  by?: { id?: string; slug?: string };
}): Promise<ActionResult<PageDetail>> {
  const auth = await requireDashboardEditorAction();
  if (!auth.ok) return auth;

  const options = asRecord(input);
  const by = options ? asRecord(options.by) : null;
  if (!by) return fail("VALIDATION", "参数无效。");

  const id = asOptionalString(by.id, 100);
  const slug = asOptionalString(by.slug, 120);

  if (id === null || slug === null || (id === undefined && slug === undefined)) {
    return fail("VALIDATION", "参数无效。");
  }

  const row = await getPageForAdmin(
    id !== undefined ? { by: { id } } : { by: { slug: slug as string } },
  );

  if (!row) return fail("NOT_FOUND", "页面不存在。");

  return ok(row);
}

/**
 * 页面预览的返回形状。
 *
 * 与前台渲染器的 `PageRenderData` 同一形状（`body` 由 `pageRenderBody` 折算），
 * 外加控制台预览需要的地址、状态与 SEO 字段。不进入公开契约。
 */
export type PagePreview = {
  id: string;
  title: string;
  subtitle: string | null;
  showTitle: boolean;
  showSubtitle: boolean;
  showToc: boolean;
  immersiveNav: boolean;
  slug: string;
  status: PageStatus;
  templateId: string;
  formData: Record<string, unknown>;
  content: string;
  contentFormat: "markdown" | "lexical";
  body: PageRenderBody;
  excerpt: string | null;
  seoTitle: string | null;
  seoDescription: string | null;
  updatedAt: Date;
};

const PAGE_CONTENT_FORMATS = ["markdown", "lexical"] as const;

type PreviewField<T> = { ok: true; value: T } | { ok: false };

/** 非空文本字段：未传时沿用已保存值。 */
function previewText(value: unknown, saved: string, max: number): PreviewField<string> {
  if (value === undefined) return { ok: true, value: saved };
  if (typeof value !== "string" || value.trim() === "" || value.length > max) {
    return { ok: false };
  }
  return { ok: true, value };
}

/** 布尔字段：未传时沿用已保存值，传了必须是布尔。 */
function previewBoolean(value: unknown, saved: boolean): PreviewField<boolean> {
  if (value === undefined) return { ok: true, value: saved };
  if (typeof value !== "boolean") return { ok: false };
  return { ok: true, value };
}

/** 可为空的文本字段：未传时沿用已保存值，显式 null 表示清空。 */
function previewNullableText(
  value: unknown,
  saved: string | null,
  max: number,
): PreviewField<string | null> {
  if (value === undefined) return { ok: true, value: saved };
  if (value === null) return { ok: true, value: null };
  if (typeof value !== "string" || value.length > max) return { ok: false };
  return { ok: true, value };
}

/**
 * 控制台的页面预览。
 *
 * 权限 requireDashboardEditorAction()，草稿可读；未发布内容不在公开侧开放。`with` 里的字段覆盖
 * 已保存值，用于保存前查看未保存的编辑；字段类型不合法返回 VALIDATION。
 * 渲染由调用方按 `body` 与 `templateId` 决定，动作层不做渲染。
 */
export async function fetchPagePreview(input: {
  for?: string;
  with?: unknown;
}): Promise<ActionResult<PagePreview>> {
  const auth = await requireDashboardEditorAction();
  if (!auth.ok) return auth;

  const options = asRecord(input);
  const id = asOptionalString(options?.for, 100);
  if (id === null || id === undefined) {
    return fail("VALIDATION", "参数无效。");
  }

  const row = await getPageForAdmin({ by: { id } });
  if (!row) return fail("NOT_FOUND", "页面不存在。");

  const patch = options?.with === undefined ? {} : asRecord(options.with);
  if (patch === null) return fail("VALIDATION", "参数无效。");

  const title = previewText(patch.title, row.title, 200);
  const subtitle = previewNullableText(patch.subtitle, row.subtitle, 300);
  const showTitle = previewBoolean(patch.showTitle, row.showTitle);
  const showSubtitle = previewBoolean(patch.showSubtitle, row.showSubtitle);
  const showToc = previewBoolean(patch.showToc, row.showToc);
  const immersiveNav = previewBoolean(patch.immersiveNav, row.immersiveNav);
  const content =
    patch.content === undefined
      ? ({ ok: true, value: row.content } as const)
      : typeof patch.content === "string" && patch.content.length <= 2_000_000
        ? ({ ok: true, value: patch.content } as const)
        : ({ ok: false } as const);
  const excerpt = previewNullableText(patch.excerpt, row.excerpt, 500);
  const templateId =
    patch.templateId === undefined
      ? ({ ok: true, value: row.templateId } as const)
      : typeof patch.templateId === "string" &&
          patch.templateId.trim() !== "" &&
          patch.templateId.length <= 100
        ? ({ ok: true, value: patch.templateId } as const)
        : ({ ok: false } as const);
  const formData =
    patch.formData === undefined
      ? ({ ok: true, value: row.formData } as const)
      : typeof patch.formData === "object" &&
          patch.formData !== null &&
          !Array.isArray(patch.formData)
        ? ({ ok: true, value: patch.formData as Record<string, unknown> } as const)
        : ({ ok: false } as const);
  const seoTitle = previewNullableText(patch.seoTitle, row.meta.seoTitle ?? null, 200);
  const seoDescription = previewNullableText(
    patch.seoDescription,
    row.meta.seoDescription ?? null,
    500,
  );
  const contentFormat =
    patch.contentFormat === undefined
      ? ({ ok: true, value: row.contentFormat } as const)
      : (PAGE_CONTENT_FORMATS as readonly string[]).includes(patch.contentFormat as string)
        ? ({ ok: true, value: patch.contentFormat as "markdown" | "lexical" } as const)
        : ({ ok: false } as const);

  if (
    !title.ok ||
    !subtitle.ok ||
    !showTitle.ok ||
    !showSubtitle.ok ||
    !showToc.ok ||
    !immersiveNav.ok ||
    !content.ok ||
    !excerpt.ok ||
    !templateId.ok ||
    !formData.ok ||
    !seoTitle.ok ||
    !seoDescription.ok ||
    !contentFormat.ok
  ) {
    return fail("VALIDATION", "预览字段无效。");
  }

  return ok({
    id: row.id,
    title: title.value,
    subtitle: subtitle.value,
    showTitle: showTitle.value,
    showSubtitle: showSubtitle.value,
    showToc: showToc.value,
    immersiveNav: immersiveNav.value,
    slug: row.slug,
    status: row.status,
    templateId: templateId.value,
    formData: formData.value,
    content: content.value,
    contentFormat: contentFormat.value,
    body: pageRenderBody({
      content: content.value,
      contentFormat: contentFormat.value,
    }),
    excerpt: excerpt.value,
    seoTitle: seoTitle.value,
    seoDescription: seoDescription.value,
    updatedAt: row.updatedAt,
  });
}

export async function createPage(input: {
  with?: unknown;
}): Promise<ActionResult<PageDetail>> {
  const auth = await requireDashboardEditorAction();
  if (!auth.ok) return auth;

  const options = asRecord(input);
  const draft = options ? asRecord(options.with) : null;
  if (!draft) return fail("VALIDATION", "参数无效。");

  // 服务层用 zod 校验草稿的每个字段；此处的断言只用于通过类型检查。
  const result = await createPageInService(draft as PageDraft);
  if (!result.ok) return result;

  invalidatePages([result.data.slug]);
  return result;
}

export async function updatePage(input: {
  for?: string;
  with?: unknown;
}): Promise<ActionResult<PageDetail>> {
  const auth = await requireDashboardEditorAction();
  if (!auth.ok) return auth;

  const options = asRecord(input);
  if (!options) return fail("VALIDATION", "参数无效。");

  const id = asOptionalString(options.for, 100);
  const patch = asRecord(options.with);
  if (id === null || id === undefined || !patch) {
    return fail("VALIDATION", "参数无效。");
  }

  // 同上：字段级校验在服务层的 zod schema 里。
  /*
    slug 也可能被改：先取旧地址，更新之后新旧两条路径都失效，否则旧地址会继续
    指向一个已经搬家（或已删除）的页面。
  */
  const before = await getPageForAdmin({ by: { id } });

  const result = await updatePageInService({ id, patch: patch as PagePatch });
  if (!result.ok) return result;

  if (result.data.isHomepage) revalidatePath("/");
  invalidatePages([before?.slug, result.data.slug]);
  return result;
}

export async function deletePage(input: {
  for?: string;
}): Promise<ActionResult<void>> {
  const auth = await requireDashboardEditorAction();
  if (!auth.ok) return auth;

  const options = asRecord(input);
  const id = options ? asOptionalString(options.for, 100) : null;
  if (id === null || id === undefined) {
    return fail("VALIDATION", "参数无效。");
  }

  const before = await getPageForAdmin({ by: { id } });

  const result = await deletePageInService(id);
  if (!result.ok) return result;

  invalidatePages([before?.slug]);
  return result;
}

export async function setPageStatus(input: {
  for?: string;
  to?: PageStatus;
}): Promise<ActionResult<PageSummary>> {
  const auth = await requireDashboardEditorAction();
  if (!auth.ok) return auth;

  const options = asRecord(input);
  if (!options) return fail("VALIDATION", "参数无效。");

  const id = asOptionalString(options.for, 100);
  const status = options.to;

  if (id === null || id === undefined) {
    return fail("VALIDATION", "参数无效。");
  }
  if (!PAGE_STATUSES.includes(status as PageStatus)) {
    return fail("VALIDATION", "页面状态无效。");
  }

  const result = await setPageStatusInService({
    id,
    status: status as PageStatus,
  });
  if (!result.ok) return result;

  invalidatePages([result.data.slug]);
  return result;
}
