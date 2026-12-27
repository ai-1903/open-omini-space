"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { requireDashboardEditorAction } from "@/lib/auth/guard";
import type { ActionResult } from "@/lib/errors";
import type { ArticleLicense } from "@/lib/license";
import { publishRealtimeEvent } from "@/lib/realtime/bus";
import {
  backfillAutoExpire,
  createArticle,
  deleteArticle,
  patchArticle,
  patchArticleMeta,
  searchPublishedArticles,
  setArticleCategories,
  setArticleRelated,
  setArticleStatus,
  type ArticleMetaPatch,
  type ArticlePatch,
} from "@/lib/services/articles";
import type { Article, ArticleStatus } from "@/lib/db/schema";
import type {
  AgeRating,
  CustomBannerType,
  MlDisclosure,
} from "@/lib/settings/content";
import { getTimeContext } from "@/lib/site-settings";
import { parseDateOnly, parseWallDateTime } from "@/lib/time";

/**
 * Server Actions for articles.
 *
 * Every action:
 *   1. authorises via `requireDashboardEditorAction()` — server-side, always
 *   2. delegates to the service layer, which validates and touches the database
 *   3. invalidates the affected caches
 *
 * Expected failures are returned as values so forms can render them. Only
 * genuinely unexpected errors escape, to be caught by an error boundary.
 *
 * Note `redirect()` and `notFound()` are never called inside `try`/`catch` — in
 * Next 16 they signal by throwing, and a catch block would swallow that signal.
 */

/**
 * Invalidates every cache that can show an article.
 *
 * 按路径失效，**不打缓存标签**。这里原本有一句 `updateTag(ARTICLES_TAG)`，
 * 已经删掉：全库没有任何 `"use cache"`，所以没有东西会挂上那个标签，
 * 那一行从来什么也没做 —— 真正生效的一直是下面这几条 `revalidatePath()`。
 * 完整记录见 `lib/cache-tags.ts`。
 *
 * 顺带一条形状上的理由：文章读取要看**发起请求的人是谁**（私密、草稿的可见性），
 * 而带标签的缓存是跨请求共享的 —— 那正是要避免的一类东西。
 */
function invalidateArticles(slug?: string) {
  revalidatePath("/dashboard/articles");
  revalidatePath("/posts");

  if (slug) {
    revalidatePath(`/posts/${slug}`);
  }
}

/**
 * 告诉前台的访客：文章那边有看得见的变化。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 它刻意**不**放进上面那个 `invalidateArticles`
 * ══════════════════════════════════════════════════════════════════════════
 * 那个收口函数同时被 `patchArticleAction` 与 `patchArticleMetaAction` 调用 ——
 * 它们是编辑器的**失焦自动保存**，写一段正文能触发几十次。若通知跟着它走，
 * 访客的页面会在别人打字的整个过程中反复刷新，而这比「不刷新」糟得多。
 *
 * 所以通知是**显式**的：只有明确的动作才调它，目前是两处 ——
 * 发布与下线（`setArticleStatusAction`）、删除（`deleteArticleAction`）。
 * 这样「哪里会打扰访客」在代码里一眼可见，而不是藏在某个共用函数里。
 *
 * 代价是：编辑一篇已发布文章的正文**不会**让已经打开页面的访客刷新。那是刻意的
 * —— 编辑是一个持续的过程，发布才是那个「完成」的信号。`revalidatePath` 已经
 * 保证了后续访问拿到的是新的，这一条只影响「此刻正开着页面的人」。
 */
function notifyArticleChanged() {
  publishRealtimeEvent({
    topic: "article",
    behavior: "refresh",
    message: "文章内容已更新",
  });
}

/* -------------------------------------------------------------------------- */
/* Update / status                                                            */
/* -------------------------------------------------------------------------- */

/**
 * 保存单个字段，供编辑器的失焦自动保存使用。
 *
 * 与整表单提交分开：后者会把用户根本没碰过的字段一并写回，并且会与正在
 * 输入的正文打架。
 */
/**
 * 新建一篇文章，供编辑器的保存路径使用。
 *
 * 正常入口（`dashboard/editor/new`）在服务端渲染期间直接调服务层的 `createArticle`
 * 并把 id 带进编辑器，不走本 action。保留本 action 是为了回退路径：创建失败时
 * 编辑器以 `article=null` 渲染，作者按下保存才创建。
 *
 * 返回 id 而不是在本层跳转：跳转由客户端做，好让客户端在拿到 id 之后先换掉
 * 地址而不重新挂载编辑器。
 */
export async function createArticleAction(
  input: unknown,
): Promise<ActionResult<{ id: string }>> {
  const auth = await requireDashboardEditorAction();
  if (!auth.ok) return auth;

  const result = await createArticle(input);
  if (!result.ok) return result;

  invalidateArticles(result.data.slug);
  revalidatePath("/dashboard/articles");

  return { ok: true, data: { id: result.data.id } };
}

export async function patchArticleAction(
  id: string,
  patch: ArticlePatch,
): Promise<ActionResult<{ id: string; slug: string; title: string }>> {
  const auth = await requireDashboardEditorAction();
  if (!auth.ok) return auth;

  const result = await patchArticle(id, patch);
  if (!result.ok) return result;

  invalidateArticles(result.data.slug);
  revalidatePath(`/dashboard/editor/${id}`);

  return {
    ok: true,
    data: {
      id: result.data.id,
      slug: result.data.slug,
      title: result.data.title,
    },
  };
}

/** 发布或降级为草稿。列表页与编辑器都会调用。 */
export async function setArticleStatusAction(
  id: string,
  status: ArticleStatus,
): Promise<ActionResult<{ id: string; publishedAt: Date | null }>> {
  const auth = await requireDashboardEditorAction();
  if (!auth.ok) return auth;

  const result = await setArticleStatus(id, status);
  if (!result.ok) return result;

  invalidateArticles(result.data.slug);
  revalidatePath(`/dashboard/editor/${id}`);
  notifyArticleChanged();

  // 返回 publishedAt，让编辑器无需重新拉取就能更新显示的时间。
  return {
    ok: true,
    data: { id: result.data.id, publishedAt: result.data.publishedAt },
  };
}

/* -------------------------------------------------------------------------- */
/* Delete                                                                     */
/* -------------------------------------------------------------------------- */

export async function deleteArticleAction(
  id: string,
): Promise<ActionResult<{ id: string }>> {
  const auth = await requireDashboardEditorAction();
  if (!auth.ok) return auth;

  const result = await deleteArticle(id);
  if (!result.ok) return result;

  invalidateArticles();
  notifyArticleChanged();

  // Outside the service call, so the redirect signal is not caught anywhere.
  redirect("/dashboard/articles");
}

/* -------------------------------------------------------------------------- */
/* 展示与声明字段                                                              */
/* -------------------------------------------------------------------------- */

/**
 * 编辑器侧栏里那些「一次明确选择」的字段。
 *
 * 与 `patchArticleAction` 分开：那个走失焦自动保存、每次只改一个字段；这里改的是一个
 * 控件上的选择，改完即生效。混在一条通道里的话，每次正文失焦都会把整组字段一并写回，
 * 与用户正在操作的那个控件打架。
 *
 * `expiresAt` 收字符串而不是 `Date`：它从 `<input type="date">` 来，跨过 Server Action
 * 边界就是一个字符串。在这里换算成日期，而不是让每个调用方各自记得做这件事 —— 少一处
 * 换算就少一处「传了个 Invalid Date 进去、存库时才炸」。
 */
export async function patchArticleMetaAction(
  id: string,
  patch: {
    publishedAt?: string;
    coverMediaId?: string | null;
    license?: ArticleLicense;
    watermark?: boolean;
    isPinned?: boolean;
    pinLevel?: number;
    expiresAt?: string | null;
    ageRating?: AgeRating;
    mlDisclosure?: MlDisclosure;
    mlDisclosureCustom?: string;
    customBanner?: { type: CustomBannerType; content: string } | null;
    /*
      摘要与 SEO。空串是「清空」，服务层会把它落成 NULL —— 语义是「回到兜底」，
      不是「这一项没有」。
    */
    excerpt?: string;
    seoTitle?: string;
    seoDescription?: string;
  },
): Promise<ActionResult<{ id: string; slug: string }>> {
  const auth = await requireDashboardEditorAction();
  if (!auth.ok) return auth;

  const meta: ArticleMetaPatch = {
    coverMediaId: patch.coverMediaId,
    license: patch.license,
    watermark: patch.watermark,
    isPinned: patch.isPinned,
    pinLevel: patch.pinLevel,
    ageRating: patch.ageRating,
    mlDisclosure: patch.mlDisclosure,
    mlDisclosureCustom: patch.mlDisclosureCustom,
    customBanner: patch.customBanner,
    excerpt: patch.excerpt,
    seoTitle: patch.seoTitle,
    seoDescription: patch.seoDescription,
  };

  /*
    两个日期字符串都按**站点时区**解析。

    它们来自 `<input type="datetime-local">` 与 `<input type="date">`，都是不带时区的
    墙上时间 —— 必须指定一个时区来解释它。在统一之前，这两个走的是**两套**口径：
    `new Date("2026-09-11T14:00")` 按运行环境的本地时区，而
    `new Date("2026-09-11")` 按 ECMAScript 规定是 **UTC 零点**。同一张表单上相邻的
    两个字段，差 8 小时。

    现在两者都按站点时区，与编辑器里显示的值是同一个口径 —— 这也是「填进去什么、
    读出来还是什么」的前提。
  */
  const zone = (await getTimeContext()).zone;

  if (patch.publishedAt !== undefined) {
    const parsed = parseWallDateTime(patch.publishedAt, zone);
    if (!parsed) {
      return { ok: false, code: "VALIDATION", message: "发布时间的格式不正确。" };
    }
    meta.publishedAt = parsed;
  }

  if (patch.expiresAt !== undefined) {
    if (patch.expiresAt === null || patch.expiresAt.trim() === "") {
      // 空串表示「不设有效期」，与「没传这个字段」是两回事。
      meta.expiresAt = null;
    } else {
      // 只到日：按站点时区**当日零点**。`new Date("2026-09-11")` 给的是 UTC 零点，
      // 在 +08:00 下要早 8 小时 —— 站主选的那一天还没开始，它就已经过期了。
      const parsed = parseDateOnly(patch.expiresAt, zone);
      if (!parsed) {
        return { ok: false, code: "VALIDATION", message: "日期格式不正确。" };
      }
      meta.expiresAt = parsed;
    }
  }

  const result = await patchArticleMeta(id, meta);
  if (!result.ok) return result;

  invalidateArticles(result.data.slug);
  revalidatePath(`/dashboard/editor/${id}`);

  return { ok: true, data: { id: result.data.id, slug: result.data.slug } };
}

/** 保存一篇文章的分类。传的是完整集合，重复调用幂等。 */
export async function setArticleCategoriesAction(
  id: string,
  categoryIds: readonly string[],
): Promise<ActionResult<{ count: number }>> {
  const auth = await requireDashboardEditorAction();
  if (!auth.ok) return auth;

  const result = await setArticleCategories(id, categoryIds);
  if (!result.ok) return result;

  // 分类会出现在列表页与前台归档上，影响面比一篇文章大。
  invalidateArticles();
  revalidatePath(`/dashboard/editor/${id}`);

  return result;
}

/** 保存一篇文章的关联阅读。 */
export async function setArticleRelatedAction(
  id: string,
  relatedIds: readonly string[],
): Promise<ActionResult<{ count: number }>> {
  const auth = await requireDashboardEditorAction();
  if (!auth.ok) return auth;

  const result = await setArticleRelated(id, relatedIds);
  if (!result.ok) return result;

  invalidateArticles();
  revalidatePath(`/dashboard/editor/${id}`);

  return result;
}

/**
 * 按标题搜已发布的文章，供关联阅读的选择器用。
 *
 * 相关文章搜索沿用后台编辑权限。
 */
export async function searchArticlesAction(
  query: string,
  excludeId: string | null,
): Promise<Article[]> {
  const auth = await requireDashboardEditorAction();
  if (!auth.ok) return [];

  return searchPublishedArticles(query, excludeId);
}

/* -------------------------------------------------------------------------- */
/* 自动失效回填                                                                */
/* -------------------------------------------------------------------------- */

/**
 * 给已有的文章补上有效期。
 *
 * 自动规则只在**发布那一刻**跑（见 `applyAutoExpire`），所以打开开关之后，已经发布的
 * 那些文章不会自己长出日期来。这个动作就是那一次性的补齐，由设置页上那个按钮触发 ——
 * 做成显式的按钮而不是开关一变就自动跑：它是一次批量写库，而「我开了个开关」和
 * 「请把 300 篇文章改一遍」不是同一个意图。
 */
export async function backfillAutoExpireAction(): Promise<
  ActionResult<{ updated: number }>
> {
  const auth = await requireDashboardEditorAction();
  if (!auth.ok) return auth;

  const result = await backfillAutoExpire();
  if (!result.ok) return result;

  invalidateArticles();
  return result;
}
