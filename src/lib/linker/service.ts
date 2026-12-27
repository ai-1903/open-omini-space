import "server-only";

import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";

import { db } from "@/lib/db";
import {
  linkerCategories,
  linkerDomainRules,
  linkerLinks,
  type LinkerCategory,
  type LinkerDomainRule,
  type LinkerLink,
  type LinkerReachability,
  type LinkerReviewStatus,
  type LinkerRuleList,
} from "@/lib/db/schema";
import { getPublishedPageByTemplate } from "@/lib/services/pages";
import { getSettingValue } from "@/lib/services/settings";
import { getSiteTokenValues } from "@/lib/services/site-tokens";
import { expandSiteTokens, unknownSiteTokensIn } from "@/lib/site-tokens";

import type { LinkerReviewStatus as ReviewStatusValue } from "./model";
import { consumeLinkerApplyRate } from "./rate-limit";
import {
  checkDescription,
  checkIconUrl,
  checkLinkUrl,
  checkName,
  decideDomain,
  hostOf,
  type DomainRule,
  type DomainVerdict,
} from "./rules";

/**
 * Linker 的服务层 —— **这一层之上没有人直接写 SQL，也没有人直接读表。**
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  模块边界（这是这一轮的要求）
 * ══════════════════════════════════════════════════════════════════════════
 * 「API 连接所有，功能模块接耦合。各个模块之间禁止私拉私接，确保一个模块内部重构
 * 不影响另一个模块的 API 对接。」
 *
 * 落到 Linker 上，那条要求是这么实现的：
 *
 *   - 后台界面、Server Action、契约层的取数**一律只调这个文件导出的函数**，
 *     不 import 表、不写 SQL、不 import `lib/db/schema` 里的 Linker 类型。
 *   - 这个文件的对外形状（下面那些函数的入参与返回值）**就是 Linker 的 API**。
 *     表怎么拆、索引怎么建、将来要不要换一个存储，都不该让调用方改一行。
 *
 * ⚠️ **调用方不要 import 这个文件里的「内部」函数**（带下划线前缀的那些）。
 * 它们是实现细节，改名与合并随时可能发生。
 *
 * ── 三组读者，各拿各的 ────────────────────────────────────────────────────
 *   前台（访客）：`listVisibleCategories()` · `listVisibleLinks()` ·
 *                 `getSelfLink()` · `submitApplication()`
 *   后台（站主）：`listLinksForAdmin()` · 各种 `create*` / `update*` / `delete*`
 *   契约层：`listVisibleLinks()` 与 `listVisibleCategories()`（它取的是同一份数据，
 *           只是从 `lib/data/adapters.ts` 走）
 *
 * ── 判定与校验都**不在这里** ──────────────────────────────────────────────
 * 域名规则、长度、地址形状全在 `./rules.ts`（纯函数、有探针）。这个文件只负责
 * 「把库里的规则取出来喂进去」与「把结论变成一次写入或一句错误」。
 */

/* -------------------------------------------------------------------------- */
/* 校验                                                                        */
/* -------------------------------------------------------------------------- */

/**
 * 一条链接的输入，**只做结构判断，不做业务判断**。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 业务规则刻意**只写在一处**（`validateLinkInput`）
 * ══════════════════════════════════════════════════════════════════════════
 * 这里一度把长度、地址形状也写成了 zod 的 `refine`，与下面那个函数判的是同一批
 * 规则 —— 那是两个会各自漂移的真相：改了上限只改一处，另一处照旧按旧值放行，
 * 而放行的那一条看起来完全正常。
 *
 * 所以分工是：**这一层保证「拿到的是一组字符串与数字」**（Server Action 的入参
 * 来自网络，什么都可能是），**那一条保证「这组值能不能收」**。
 */
const linkInputSchema = z.object({
  name: z.string(),
  url: z.string(),
  description: z.string().optional().default(""),
  iconUrl: z.string().optional().default(""),
  accentColor: z.string().optional().default(""),
  categoryId: z.string().uuid().nullable().optional().default(null),
  isVisible: z.boolean().optional().default(true),
  sortOrder: z.number().int().optional().default(0),
});

export type LinkerLinkInput = z.input<typeof linkInputSchema>;
/** 结构校验之后的形状 —— 可选的键都已经填上了默认值。 */
export type ParsedLinkerLinkInput = z.output<typeof linkInputSchema>;

/**
 * 逐条给出「这条输入哪里不对」，**一次给全**。
 *
 * 📌 返回的是字段名 → 一句话。空对象表示这一条能收。
 * 一次给全而不是遇到第一个错就返回：一个填了五行表单的人，不该被要求提交五次。
 */
export function validateLinkInput(
  input: ParsedLinkerLinkInput,
): Record<string, string> {
  const problems: Record<string, string> = {};

  const nameProblem = checkName(input.name.trim());
  if (nameProblem) problems.name = nameProblem;

  const urlProblem = checkLinkUrl(input.url.trim());
  if (urlProblem) problems.url = urlProblem;

  const descriptionProblem = checkDescription(input.description.trim());
  if (descriptionProblem) problems.description = descriptionProblem;

  const iconProblem = checkIconUrl(input.iconUrl.trim());
  if (iconProblem) problems.iconUrl = iconProblem;

  return problems;
}

/**
 * 把任意输入过一遍结构校验，再逐条给业务上的问题。
 *
 * ⚠️ **写路径一律从这里进。** `createLink` / `updateLink` / `submitApplication`
 * 收的都是 `unknown` 而不是已经定好型的对象 —— 那样「有没有过闸」就不取决于谁
 * 记得调一次校验，而是**结构上做不到绕过**（与 `project()` 无条件执行 `redact`
 * 是同一条思路）。
 */
export function parseLinkInput(
  raw: unknown,
): LinkerWriteResult<ParsedLinkerLinkInput> {
  const parsed = linkInputSchema.safeParse(raw);

  if (!parsed.success) {
    const problems: Record<string, string> = {};

    for (const issue of parsed.error.issues) {
      // 字段名放进键里，好让表单把这句话渲染在那一个输入框下面。
      const key = issue.path.join(".") || "_";
      problems[key] ??= "这一项填的内容系统读不懂。";
    }

    return { ok: false, problems };
  }

  const problems = validateLinkInput(parsed.data);
  if (Object.keys(problems).length > 0) return { ok: false, problems };

  return { ok: true, value: parsed.data };
}

/* -------------------------------------------------------------------------- */
/* 归一化                                                                      */
/* -------------------------------------------------------------------------- */

/**
 * 把用户填的地址归一成 origin。
 *
 * ⚠️ **唯一索引建在 `url` 上，所以这个函数决定了「什么算同一个站」。**
 * 归一化不做的话，`https://a.com` 与 `https://a.com/` 会被当成两个站，
 * 而站主看到的是「我已经加过它了，可它就是又进来一条」。
 *
 * 与 `rules.ts` 的 `checkLinkUrl` 配套：那边已经挡掉了带路径 / 查询串 / 锚点的输入，
 * 所以这里 `new URL(x).origin` 得到的形态是确定的。调用前必须已经校验过 ——
 * 地址不合法时这里返回 `null`。
 */
export function normalizeLinkUrl(rawUrl: string): string | null {
  try {
    return new URL(rawUrl.trim()).origin;
  } catch {
    return null;
  }
}

/** 名字 → slug。分类要在地址上出现，而名字是可改的。 */
export function linkerSlugify(value: string): string {
  const slug = value
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "");

  /*
    全是符号（或中文被上面那条正则保留下来之后仍然为空）时给一个兜底。
    ⚠️ 中文**会**被保留 —— `\p{L}` 含汉字，而分类名多半就是中文。所以这条兜底
    只在名字整个是符号时才会走到。
  */
  return slug === "" ? "category" : slug;
}

/* -------------------------------------------------------------------------- */
/* 读：前台                                                                     */
/* -------------------------------------------------------------------------- */

/** 前台看到的一条链接。**已通过审核且可见** —— 这两个条件在这一层就落实了。 */
export type PublicLinkerLink = {
  id: string;
  name: string;
  url: string;
  description: string;
  iconUrl: string | null;
  accentColor: string | null;
  categoryId: string | null;
  reachability: LinkerReachability;
  latencyMs: number | null;
  /**
   * ⚠️ 这里是 `Date`，而**对外契约里是 ISO 字符串**（见 `contract.ts` 里
   * `FieldSpec` 那段）。转换发生在契约层的取数里 —— 两处格式不同是有意的：
   * 服务层与库打交道，契约层跨 RSC 边界。
   */
  updatedAt: Date;
};

export type PublicLinkerCategory = {
  id: string;
  name: string;
  slug: string;
  description: string;
  /** 见 `PublicLinkerLink.updatedAt` 上那段：这里是 `Date`，契约里是 ISO 字符串。 */
  updatedAt: Date;
};

/**
 * 前台要显示的分类。
 *
 * ⚠️ **只列「下面有可见链接」的分类。** 一个空分类在前台是一个点进去什么都没有的
 * 分组 —— 而站主完全可能先建好分类、还没来得及往里放站。那种分组在访客看来像是
 * 页面坏了，而不是「这里还没东西」。
 *
 * 📌 判据由这一层给，不由前台判：前台拿到的就是「该显示的那几个」。
 */
export async function listVisibleCategories(): Promise<PublicLinkerCategory[]> {
  const rows = await db
    .select({
      id: linkerCategories.id,
      name: linkerCategories.name,
      slug: linkerCategories.slug,
      description: linkerCategories.description,
      updatedAt: linkerCategories.updatedAt,
    })
    .from(linkerCategories)
    .where(
      sql`exists (
        select 1 from ${linkerLinks}
        where ${linkerLinks.categoryId} = ${linkerCategories.id}
          and ${linkerLinks.isVisible} = true
          and ${linkerLinks.reviewStatus} = 'approved'
      )`,
    )
    .orderBy(asc(linkerCategories.sortOrder), asc(linkerCategories.name));

  return rows;
}

/**
 * 前台要显示的链接。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 可见性在这里就落实了，不是取回来再过滤
 * ══════════════════════════════════════════════════════════════════════════
 * 「受保护的正文不进入取数结果，而不是取回之后再决定画不画」—— 这是全项目一条已经
 * 用三处泄漏换来的判据。链接这一条线的对应物是**未过审的链接**：它在库里是一条完整
 * 的行（含名字与地址），若取了再滤，任何一个忘记滤的调用点都会把它铺到前台。
 *
 * 所以 `where` 里同时钉住 `is_visible` 与 `review_status`，取出来的一定是可以给人
 * 看的那些。**调用方没有「忘了过滤」这个选项。**
 *
 * @param options.categoryId 只看某一个分类。不给表示全部。
 */
export async function listVisibleLinks(options?: {
  categoryId?: string;
}): Promise<PublicLinkerLink[]> {
  const filters = [
    eq(linkerLinks.isVisible, true),
    eq(linkerLinks.reviewStatus, "approved" as ReviewStatusValue),
  ];

  if (options?.categoryId) {
    filters.push(eq(linkerLinks.categoryId, options.categoryId));
  }

  const rows = await db
    .select({
      id: linkerLinks.id,
      name: linkerLinks.name,
      url: linkerLinks.url,
      description: linkerLinks.description,
      iconUrl: linkerLinks.iconUrl,
      accentColor: linkerLinks.accentColor,
      categoryId: linkerLinks.categoryId,
      reachability: linkerLinks.reachability,
      latencyMs: linkerLinks.latencyMs,
      updatedAt: linkerLinks.updatedAt,
    })
    .from(linkerLinks)
    .where(and(...filters))
    .orderBy(
      asc(linkerLinks.sortOrder),
      asc(linkerLinks.name),
    );

  return rows;
}

/*
  ⚠️ `getSelfLink()` **不在这里** —— 它要读六个设置项、展开站点变量、拼出 JSON，
  所以放在文件末尾「申请页与获取本站链接」那一节。第一版写在读数这一节里、
  直接取 `getSiteConfig()` 的三四个字段，那是**两个真相**：站主在后台改的那几项
  根本不会被读到。
*/

/* -------------------------------------------------------------------------- */
/* 读：后台                                                                     */
/* -------------------------------------------------------------------------- */

export type AdminLinkerLink = LinkerLink & { categoryName: string | null };

/**
 * 后台的链接列表 —— **不过滤可见性**。
 *
 * 与 `listVisibleLinks()` 是两条不同的查询，不是同一个函数加参数：后台要看的就是
 * 全部（含待审、含隐藏），而前台一条都不该看到。合成一个函数会让「这一侧忘了传
 * 某个开关」变成一次泄漏，而那个开关的名字看起来完全无害。
 */
export async function listLinksForAdmin(): Promise<AdminLinkerLink[]> {
  const rows = await db
    .select({
      link: linkerLinks,
      categoryName: linkerCategories.name,
    })
    .from(linkerLinks)
    .leftJoin(linkerCategories, eq(linkerCategories.id, linkerLinks.categoryId))
    .orderBy(asc(linkerLinks.sortOrder), desc(linkerLinks.createdAt));

  return rows.map((row) => ({
    ...row.link,
    categoryName: row.categoryName,
  }));
}

export async function listCategoriesForAdmin(): Promise<LinkerCategory[]> {
  return db
    .select()
    .from(linkerCategories)
    .orderBy(asc(linkerCategories.sortOrder), asc(linkerCategories.name));
}

/** 待审队列。前台申请进来的默认状态就是 `pending`。 */
export async function listPendingLinks(): Promise<AdminLinkerLink[]> {
  const all = await listLinksForAdmin();

  return all.filter((link) => link.reviewStatus === "pending");
}

/* -------------------------------------------------------------------------- */
/* 写：链接                                                                    */
/* -------------------------------------------------------------------------- */

export type LinkerWriteResult<T> =
  | { ok: true; value: T }
  /** 字段级的问题，直接渲染在表单上。 */
  | { ok: false; problems: Record<string, string> };

/**
 * 新建一条链接。
 *
 * ⚠️ **域名规则在这里查、在这里挡。** 后台手工加一条时同样要过 —— 一个只在申请
 * 那一侧生效的规则会让人以为「规则没生效」：站主自己加得进去，访客申请就进不来，
 * 而两处填的是同一个域名。
 */
export async function createLink(
  raw: unknown,
): Promise<LinkerWriteResult<LinkerLink>> {
  const parsed = parseLinkInput(raw);
  if (!parsed.ok) return parsed;

  const input = parsed.value;

  const url = normalizeLinkUrl(input.url);
  const host = hostOf(input.url);

  if (url === null || host === null) {
    return {
      ok: false,
      problems: { url: "站点链接需要是以 https:// 开头的完整地址。" },
    };
  }

  const verdict = await checkDomainAgainstRules(host);
  if (!verdict.allowed) {
    return { ok: false, problems: { url: domainBlockedMessage(host) } };
  }

  const [row] = await db
    .insert(linkerLinks)
    .values({
      name: input.name.trim(),
      url,
      description: input.description.trim(),
      iconUrl: emptyToNull(input.iconUrl),
      accentColor: emptyToNull(input.accentColor),
      categoryId: input.categoryId,
      isVisible: input.isVisible,
      sortOrder: input.sortOrder,
      // 后台手工新建的一条默认是已通过 —— 它已经被人看过了，那个人就是站主。
      reviewStatus: "approved",
    })
    .returning();

  return { ok: true, value: row };
}

/** 改一条链接。⚠️ 不碰连通性那四列 —— 它们由探测写。 */
export async function updateLink(
  id: string,
  raw: unknown,
): Promise<LinkerWriteResult<LinkerLink>> {
  const parsed = parseLinkInput(raw);
  if (!parsed.ok) return parsed;

  const input = parsed.value;

  const url = normalizeLinkUrl(input.url);
  const host = hostOf(input.url);

  if (url === null || host === null) {
    return {
      ok: false,
      problems: { url: "站点链接需要是以 https:// 开头的完整地址。" },
    };
  }

  const verdict = await checkDomainAgainstRules(host);
  if (!verdict.allowed) {
    return { ok: false, problems: { url: domainBlockedMessage(host) } };
  }

  const [row] = await db
    .update(linkerLinks)
    .set({
      name: input.name.trim(),
      url,
      description: input.description.trim(),
      iconUrl: emptyToNull(input.iconUrl),
      accentColor: emptyToNull(input.accentColor),
      categoryId: input.categoryId,
      isVisible: input.isVisible,
      sortOrder: input.sortOrder,
    })
    .where(eq(linkerLinks.id, id))
    .returning();

  if (!row) return { ok: false, problems: { _: "这条链接已经不在了。" } };

  return { ok: true, value: row };
}

/**
 * 批量删除。
 *
 * ⚠️ **一次 `inArray` 而不是循环调用 `deleteLink`。** 循环的写法在链接多的时候是
 * N 次往返，而更麻烦的是它**不是原子的**：中途失败会留下一半删掉、一半还在的状态，
 * 而界面上看到的是「删了一半」。单个 `delete ... where id in (...)` 只有成与不成。
 *
 * 返回真正删掉的条数 —— 界面要显示「已删除 N 条」。调用方拿到的数与提交上去的 id
 * 数不等时，说明其中有几条已经不在库里了（多半是另开了一个标签页删过）。
 */
export async function deleteLinks(ids: readonly string[]): Promise<number> {
  if (ids.length === 0) return 0;

  const deleted = await db
    .delete(linkerLinks)
    .where(inArray(linkerLinks.id, [...ids]))
    .returning({ id: linkerLinks.id });

  return deleted.length;
}

/** 单条删除。内部走批量那条路，两者只有一处实现。 */
export async function deleteLink(id: string): Promise<boolean> {
  return (await deleteLinks([id])) > 0;
}

/** 审核：改一条链接的审核状态。 */
export async function setLinkReviewStatus(
  ids: readonly string[],
  status: LinkerReviewStatus,
): Promise<number> {
  if (ids.length === 0) return 0;

  /*
    ══════════════════════════════════════════════════════════════════════════
    ⚠️ 通过 = 显示。这一条是**改过的决定**，不是一开始就这么写的。
    ══════════════════════════════════════════════════════════════════════════
    第一版把「审核」与「显示」拆成两个动作，理由是「站主可能想先通过一批、
    过一会儿再一起放出去」。那个理由在纸面上成立，实际用起来是个**恶性 bug**：

      · 前台提交的申请进来时 `is_visible` 是 `false`（对，它不该在审核前露面）；
      · 站主点「通过」，审核状态变了，可见性**没变**；
      · 于是他在后台看到「已通过」，在前台**什么都看不到** —— 而这与他做的事情
        没有任何可见的联系。他会以为功能坏了。

    📌 判据是：**审核通过是站主对一条链接做的最后一个判断**。通过之后它就该出现。
    想让它不出现的站主，在「链接」那一页点一下「隐藏」—— 那是一个**明确**的动作，
    而「通过之后还要再点一次」是一个**必须知道才会做**的动作。

    ⚠️ 只有 `approved` 才连带打开可见性。`rejected` / `retired` / 退回 `pending`
    都不碰它 —— 把一个已经明确拒绝的链接顺手设为可见是最坏的结果。
  */
  const updated = await db
    .update(linkerLinks)
    .set(
      status === "approved"
        ? { reviewStatus: status, isVisible: true }
        : { reviewStatus: status },
    )
    .where(inArray(linkerLinks.id, [...ids]))
    .returning({ id: linkerLinks.id });

  return updated.length;
}

/** 前台可见性的开与关。审核之外的另一件事 —— 见 `schema.ts` 里那一段。 */
export async function setLinkVisibility(
  ids: readonly string[],
  isVisible: boolean,
): Promise<number> {
  if (ids.length === 0) return 0;

  const updated = await db
    .update(linkerLinks)
    .set({ isVisible })
    .where(inArray(linkerLinks.id, [...ids]))
    .returning({ id: linkerLinks.id });

  return updated.length;
}

/* -------------------------------------------------------------------------- */
/* 写：分类                                                                    */
/* -------------------------------------------------------------------------- */

export type LinkerCategoryInput = {
  name: string;
  slug?: string;
  description?: string;
  sortOrder?: number;
};

export async function createCategory(
  input: LinkerCategoryInput,
): Promise<LinkerWriteResult<LinkerCategory>> {
  const name = input.name.trim();
  if (name === "") return { ok: false, problems: { name: "分类名不能为空。" } };

  const slug = linkerSlugify(input.slug?.trim() || name);

  const [existing] = await db
    .select({ id: linkerCategories.id })
    .from(linkerCategories)
    .where(eq(linkerCategories.slug, slug))
    .limit(1);

  if (existing) {
    return { ok: false, problems: { slug: `标识 ${slug} 已经被另一个分类用了。` } };
  }

  const [row] = await db
    .insert(linkerCategories)
    .values({
      name,
      slug,
      description: input.description?.trim() ?? "",
      sortOrder: input.sortOrder ?? 0,
    })
    .returning();

  return { ok: true, value: row };
}

export async function updateCategory(
  id: string,
  input: LinkerCategoryInput,
): Promise<LinkerWriteResult<LinkerCategory>> {
  const name = input.name.trim();
  if (name === "") return { ok: false, problems: { name: "分类名不能为空。" } };

  const slug = linkerSlugify(input.slug?.trim() || name);

  /*
    ⚠️ 查重时**排除自己**。不排除的话，一个分类改个描述、slug 没动，也会撞上
    「标识已被占用」—— 而占用它的正是它自己。这类自撞在「先查重后更新」的写法里
    是常见的，判据就是那个 `ne`。
  */
  const [taken] = await db
    .select({ id: linkerCategories.id })
    .from(linkerCategories)
    .where(
      and(
        eq(linkerCategories.slug, slug),
        sql`${linkerCategories.id} <> ${id}`,
      ),
    )
    .limit(1);

  if (taken) {
    return { ok: false, problems: { slug: `标识 ${slug} 已经被另一个分类用了。` } };
  }

  const [row] = await db
    .update(linkerCategories)
    .set({
      name,
      slug,
      description: input.description?.trim() ?? "",
      sortOrder: input.sortOrder ?? 0,
    })
    .where(eq(linkerCategories.id, id))
    .returning();

  if (!row) return { ok: false, problems: { _: "分类不存在。" } };

  return { ok: true, value: row };
}

/**
 * 删一个分类。
 *
 * ⚠️ **里面的链接不会被删** —— 外键是 `set null`，它们会落进「未分类」。
 * 见 `schema.ts` 的 `linker_links.categoryId`。所以这里**不返回**「连带删了几条」，
 * 因为没有连带删除这回事；返回那个数会让界面写出一句不成立的话。
 *
 * 返回里面原本有多少条链接，好让界面提示「这 N 条会变成未分类」。
 */
export async function deleteCategory(
  id: string,
): Promise<{ deleted: boolean; orphaned: number }> {
  const [counted] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(linkerLinks)
    .where(eq(linkerLinks.categoryId, id));

  const deleted = await db
    .delete(linkerCategories)
    .where(eq(linkerCategories.id, id))
    .returning({ id: linkerCategories.id });

  return {
    deleted: deleted.length > 0,
    orphaned: counted?.count ?? 0,
  };
}

/* -------------------------------------------------------------------------- */
/* 域名规则                                                                    */
/* -------------------------------------------------------------------------- */

export async function listDomainRules(): Promise<LinkerDomainRule[]> {
  return db
    .select()
    .from(linkerDomainRules)
    .orderBy(asc(linkerDomainRules.list), asc(linkerDomainRules.pattern));
}

/**
 * 把规则表喂给判定函数。
 *
 * ⚠️ `decideDomain` 要的是 `{ list, pattern }` 两项，这里**只映射这两个字段** ——
 * 不是省事，是为了让判定那一侧看不见数据库行的形状（见 `rules.ts` 的 `DomainRule`）。
 * 它拿到 id 与时间戳也用不上，而拿到之后就会有人开始依赖它们。
 */
export async function checkDomainAgainstRules(
  host: string,
): Promise<DomainVerdict> {
  const rules = await listDomainRules();

  return decideDomain(
    host,
    rules.map(
      (rule): DomainRule => ({ list: rule.list, pattern: rule.pattern }),
    ),
  );
}

/** 一条域名规则被拒绝时，要显示给用户的那句话。 */
export function domainBlockedMessage(host: string): string {
  // 文案在 `model.ts` 里，{domain} 由这里替换 —— 那边是纯数据，不该有替换逻辑。
  return `本站不接受来自 ${host} 的链接。`;
}

export async function createDomainRule(input: {
  list: LinkerRuleList;
  pattern: string;
  note?: string;
}): Promise<LinkerWriteResult<LinkerDomainRule>> {
  const pattern = normalizeDomainPattern(input.pattern);

  if (pattern === "") {
    return { ok: false, problems: { pattern: "域名不能为空。" } };
  }

  const [existing] = await db
    .select({ id: linkerDomainRules.id })
    .from(linkerDomainRules)
    .where(
      and(
        eq(linkerDomainRules.list, input.list),
        eq(linkerDomainRules.pattern, pattern),
      ),
    )
    .limit(1);

  if (existing) {
    return {
      ok: false,
      problems: { pattern: `${pattern} 已经在这张名单里了。` },
    };
  }

  const [row] = await db
    .insert(linkerDomainRules)
    .values({
      list: input.list,
      pattern,
      note: input.note?.trim() ?? "",
    })
    .returning();

  return { ok: true, value: row };
}

export async function deleteDomainRule(id: string): Promise<boolean> {
  const deleted = await db
    .delete(linkerDomainRules)
    .where(eq(linkerDomainRules.id, id))
    .returning({ id: linkerDomainRules.id });

  return deleted.length > 0;
}

/**
 * 把站主填的域名归一。
 *
 * 站主很可能直接粘贴一个完整地址（`https://foo.github.io`）而不是域名本身 ——
 * 那时候若按原样存，规则永远不会命中（因为匹配的是主机名），而界面上它就是一条
 * 躺在那里的规则，看起来完全正常。
 */
function normalizeDomainPattern(raw: string): string {
  const trimmed = raw.trim().toLowerCase();
  if (trimmed === "") return "";

  // 带协议的，从地址里取主机名。
  if (trimmed.includes("://")) {
    const host = hostOf(trimmed);
    if (host !== null) return host;
  }

  // 去掉路径、端口与前导点。
  return trimmed
    .split("/")[0]
    .split(":")[0]
    .replace(/^\.+/, "")
    .replace(/\.+$/, "");
}

/* -------------------------------------------------------------------------- */
/* 前台申请                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * 申请的结果。
 *
 * ⚠️ **「填错了」与「太频繁了」是两个分支，不是一个分支加一个标志位。**
 * 它们要给的下一步动作完全不同：前者是「改一改再提交」，后者是「等一会儿再来」——
 * 而界面据此决定把话说在输入框下面还是弹一条提示。合成一个的话，调用方要先判断
 * 某个字段在不在，才能决定该说什么。
 */
export type ApplicationResult =
  | { ok: true; id: string }
  | { ok: false; kind: "invalid"; problems: Record<string, string> }
  | { ok: false; kind: "rateLimited"; retryAfterSeconds: number };

/**
 * 前台提交一条友链申请。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  这是**前台唯一能写的入口**
 * ══════════════════════════════════════════════════════════════════════════
 * 它与 `createLink()` 有三处**刻意的不同**，每一处都是「前台不可信」这条的落地：
 *
 *   1. **不接收 `isVisible` / `sortOrder` / `categoryId`。** 这三样是站主的决定，
 *      不该由提交方能填。所以这里构造的是一条只有内容字段的记录。
 *   2. **状态固定为 `pending`。** 无论提交方说什么，申请进来都不是已通过的 ——
 *      审核是站主那一侧的动作。
 *   3. **域名规则在这里挡。** 站主自己加得进去，访客进来要过规则 —— 见
 *      `createLink()` 里那段：**两处都要挡**，只挡一处会让人以为规则没生效。
 *
 * ⚠️ **同样是「校验在服务端」。** 参考实现的校验整段在浏览器里，而前台只是状态、
 * 闸在服务端 —— 这是全项目的一条规矩，不是这一处的选择。
 */
export async function submitApplication(
  raw: unknown,
): Promise<ApplicationResult> {
  /*
    ══════════════════════════════════════════════════════════════════════════
    ⚠️ 限流在**最前面**，早于任何校验与查询
    ══════════════════════════════════════════════════════════════════════════
    它是这个入口上唯一一道「不管你提交什么都要先过」的闸。放在校验之后的话，
    一个正在刷的人可以用一堆一眼就知道不合法的输入把这道闸绕开 —— 因为那些请求
    在计数之前就返回了。

    📌 而它确实是**服务端**的固定限制（`lib/linker/rate-limit.ts`），
    不是前端的一个节流 —— 前台只是状态，闸在服务端。
  */
  const rate = await consumeLinkerApplyRate();

  if (!rate.allowed) {
    return { ok: false, kind: "rateLimited", retryAfterSeconds: rate.retryAfterSeconds };
  }

  const parsed = parseLinkInput(raw);
  if (!parsed.ok) return { ok: false, kind: "invalid", problems: parsed.problems };

  const input = parsed.value;

  const url = normalizeLinkUrl(input.url);
  const host = hostOf(input.url);

  if (url === null || host === null) {
    return {
      ok: false,
      kind: "invalid",
      problems: { url: "站点链接需要是以 https:// 开头的完整地址。" },
    };
  }

  const verdict = await checkDomainAgainstRules(host);
  if (!verdict.allowed) {
    return { ok: false, kind: "invalid", problems: { url: domainBlockedMessage(host) } };
  }

  /*
    ⚠️ 重复提交要挡住，但**不能报「已经加过了」** —— 那等于告诉提交方
    「这个站在你们的友链里」（一条站主还没审核的信息）。所以撞上时按成功处理：
    提交方看到的是「已提交，等待审核」，而库里那一行不动。

    这是「私密内容的判据」用在一条更弱的场景上：**能否命中本身就是一个出口。**
  */
  const [existing] = await db
    .select({ id: linkerLinks.id })
    .from(linkerLinks)
    .where(eq(linkerLinks.url, url))
    .limit(1);

  if (existing) return { ok: true, id: existing.id };

  /*
    ⚠️ **只取内容字段。** `parseLinkInput` 会带上 `isVisible` / `sortOrder` /
    `categoryId` 的默认值，而这三样是站主的决定 —— 提交方能传、但这里一个字都
    不用。写死成下面这两行，而不是 `input.isVisible`：后者会让「前台永远提交不
    了可见的链接」这条保证取决于表单恰好没填那个字段。
  */
  const [row] = await db
    .insert(linkerLinks)
    .values({
      name: input.name.trim(),
      url,
      description: input.description.trim(),
      iconUrl: emptyToNull(input.iconUrl),
      accentColor: emptyToNull(input.accentColor),
      reviewStatus: "pending",
      // 申请进来的默认不显示 —— 审核通过之前不该出现在前台。
      isVisible: false,
    })
    .returning({ id: linkerLinks.id });

  return { ok: true, id: row.id };
}

/* -------------------------------------------------------------------------- */
/* 内部                                                                        */
/* -------------------------------------------------------------------------- */

/** 空串与 null 是两件事，但表单里它们看起来一样。统一成 `null`，别在库里混着存。 */
function emptyToNull(value: string | null | undefined): string | null {
  const trimmed = value?.trim() ?? "";
  return trimmed === "" ? null : trimmed;
}

/* -------------------------------------------------------------------------- */
/* 连接检测（转出去）                                                           */
/* -------------------------------------------------------------------------- */

/*
  ⚠️ **从 `./probe` 转出去，而不是让调用方直接 import 它。**

  模块边界的要求是「后台界面、Action、契约层一律只调这个文件导出的函数」——
  检测也是这个模块对外的一件能力，它不该有第二个入口。这样将来探测换了实现
  （换成另一种协议、或者加一层队列），调用方一行都不用改。

  📌 判定（纯函数、有探针）在 `./connectivity`，需要它的类型时从
  `@/lib/linker`（那个入口）引 —— 它没有 `server-only`。
*/
export {
  probeAllLinksNow,
  probeLinksNow,
  refreshReachability,
  type ProbeRunSummary,
} from "./probe";

/*
  ⚠️ 定期那一半也转出去。调用方（后台概览页，将来的调度器）只该看见
  `runLinkerReachabilityIfDue()` 这一个入口 —— 「到点了没有」与「怎么跑」都在里面，
  见 `./schedule` 的文件头。
*/
export {
  lastLinkTestAt,
  linkerLinkTestHours,
  linkerLinkTestIsDue,
  runLinkerReachabilityIfDue,
} from "./schedule";

/* -------------------------------------------------------------------------- */
/* 前台地址                                                                    */
/* -------------------------------------------------------------------------- */

/*
  Linker 两个前台页面在 0.40 起由页面记录承载，地址即页面自身的 slug，不再使用
  「地址槽位 + 设置项」机制。本模块因此不持有任何地址配置。

  页面表的读取在 `@/lib/services/pages`，本模块不直接查询该表。按模板查找页面的
  函数由 pt/pages 提供（`getPublishedPageByTemplate`），本次改动跨分支，合并后
  需在集成阶段验证。
*/

/**
 * 某一种 Linker 页面的前台地址。
 *
 * 无已发布的同模板页面时返回 `null`，调用方据此不渲染入口。指向 404 的链接会让
 * 访客点开才发现页面尚未建立。
 */
export async function linkerPageHref(
  templateId: "linker.index" | "linker.apply",
): Promise<string | null> {
  const page = await getPublishedPageByTemplate(templateId);

  if (page === null) return null;

  return `/${page.slug.replace(/^\/+/, "")}`;
}

/** 一次取回两页的地址，供后台概览显示。 */
export async function getLinkerPageHrefs(): Promise<{
  index: string | null;
  apply: string | null;
}> {
  const [index, apply] = await Promise.all([
    linkerPageHref("linker.index"),
    linkerPageHref("linker.apply"),
  ]);

  return { index, apply };
}




/* -------------------------------------------------------------------------- */
/* 申请页与「获取本站链接」                                                     */
/* -------------------------------------------------------------------------- */

/**
 * 申请表单上方那段须知，**已经展开过站点变量**。
 *
 * ⚠️ 展开在**服务端**做，结果作为文本节点交给 React —— 会被自动转义。
 * 所以这里没有 XSS 面，也就不需要任何转义处理（与 `expandSearchText` 同一个判断）。
 */
export async function getApplyNotice(): Promise<string> {
  const [notice, values] = await Promise.all([
    getSettingValue<string>("linker.apply.notice", ""),
    getSiteTokenValues(),
  ]);

  return expandSiteTokens(notice, values);
}

/**
 * 「获取本站链接」那一块要显示与复制的东西。
 *
 * ⚠️ **六个值各自是一个设置项，默认值就是对应的站点变量。** 所以站主什么都不填
 * 时，这里给出的就是本站当下的标题、地址、图标、描述、标语 —— 而那正是绝大多数
 * 站主要的结果。想特事特办（比如给友链页单独写一句更短的描述）的人才去改。
 *
 * ⚠️ **`slogan` 与 `description` 是两个字段，不是同一个东西的两种说法。**
 * 它们各自来自一个设置项，默认分别指 `{site.slogan}` 与 `{site.description}`。
 * 见 `lib/site-tokens.ts`。
 */
export type SelfLinkInfo = {
  name: string;
  url: string;
  description: string;
  slogan: string;
  icon: { light: string; dark: string };
  /** 上面这些拼成的 JSON —— 前台那个「复制」按钮按的就是它。 */
  json: string;
  /** 展开之后仍然没认出来的变量（站主写错了）。界面应当就地把它们标出来。 */
  unknownTokens: string[];
};

export async function getSelfLink(): Promise<SelfLinkInfo> {
  const values = await getSiteTokenValues();

  const [
    nameRaw,
    urlRaw,
    descriptionRaw,
    sloganRaw,
    iconLightRaw,
    iconDarkRaw,
  ] = await Promise.all([
    getSettingValue<string>("linker.self.name", "{site.title}"),
    getSettingValue<string>("linker.self.url", "{site.url}"),
    getSettingValue<string>("linker.self.description", "{site.description}"),
    getSettingValue<string>("linker.self.slogan", "{site.slogan}"),
    getSettingValue<string>("linker.self.icon.light", "{site.icon.light}"),
    getSettingValue<string>("linker.self.icon.dark", "{site.icon.dark}"),
  ]);

  const expand = (raw: string) => expandSiteTokens(raw, values);

  const name = expand(nameRaw);
  const url = expand(urlRaw);
  const description = expand(descriptionRaw);
  const slogan = expand(sloganRaw);
  const iconLight = expand(iconLightRaw);
  const iconDark = expand(iconDarkRaw);

  /*
    ⚠️ 认不出来的变量**逐条报出来**，而不是把整块标红。
    站主改的是六个输入框里的某一个，他需要知道的是「哪一个里写错了哪个变量」——
    一句「有变量没认出来」会让他在六个框之间来回找。
  */
  const unknownTokens = [
    ...new Set(
      [
        nameRaw,
        urlRaw,
        descriptionRaw,
        sloganRaw,
        iconLightRaw,
        iconDarkRaw,
      ].flatMap((raw) => unknownSiteTokensIn(raw)),
    ),
  ];

  /*
    键名（`name` / `url` / `icon` / `description` / `slogan`）是**接口**：
    对面站主按这个形状粘进他的友链表单里。改键名等于让所有已经复制过的人失效。
  */
  const json = JSON.stringify(
    {
      name,
      url,
      icon: { light: iconLight, dark: iconDark },
      description,
      slogan,
    },
    null,
    2,
  );

  return {
    name,
    url,
    description,
    slogan,
    icon: { light: iconLight, dark: iconDark },
    json,
    unknownTokens,
  };
}
