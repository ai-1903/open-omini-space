import "server-only";

import { randomInt } from "node:crypto";
import { and, asc, eq, sql } from "drizzle-orm";

import { newBlockId, type PageBlock, type PageBlocksValue } from "@/lib/apps/page-blocks/contract";
import { IFRAME_BLOCK_SANDBOX } from "@/lib/apps/page-blocks/values";
import { resolvePageTemplate } from "@/lib/apps/registry";
import { db } from "@/lib/db";
import { pages, siteSettings } from "@/lib/db/schema";
import { fail, ok, type ActionResult } from "@/lib/errors";
import { isDevModeActive } from "@/lib/services/dev-mode";
import { lockPathClaims } from "@/lib/services/path-conflicts";
import { checkPagePathConflicts } from "@/lib/services/page-paths";
import { getSettingValue } from "@/lib/services/settings";
import { DEFAULT_HERO } from "@/lib/settings/hero";
import { DEFAULT_HOME_MODULES, type HomeModule } from "@/lib/settings/home-modules";
import { HOMEPAGE_KEY, type HomepageConfig } from "@/lib/settings/homepage";
import { DEFAULT_PROFILE } from "@/lib/settings/profile";
import { getDescriptor } from "@/lib/settings/registry";
import { parseHero } from "@/lib/validation/hero";
import { parseHomeModules } from "@/lib/validation/home-modules";
import { parseHomepage } from "@/lib/validation/homepage";
import { MAX_PAGE_SEGMENT_LENGTH, MAX_PAGE_SLUG_LENGTH } from "@/lib/validation/pages";
import { parseProfile } from "@/lib/validation/profile";
import { settingInputSchema } from "@/lib/validation/settings";

export type ReleasedHomepageInfo = {
  id: string;
  title: string;
  oldSlug: string;
  newSlug: string;
  renamed: boolean;
};

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

export async function lockHomepageWrites(tx: Transaction): Promise<void> {
  // 序列化首页、开发模式与页面写入；普通 SELECT 仍可并发读取。
  await lockPathClaims(tx);
  await tx.execute(sql`lock table ${pages} in share row exclusive mode`);
}

export async function readWorkingHomepage(reader: Transaction | typeof db = db) {
  const [row] = await reader
    .select({ value: siteSettings.value })
    .from(siteSettings)
    .where(eq(siteSettings.key, HOMEPAGE_KEY));
  return parseHomepage(row?.value);
}

export async function templateAllowsHomepage(templateId: string): Promise<boolean> {
  const resolved = await resolvePageTemplate(templateId);
  return resolved.ok && resolved.data.template.allowAsHomepage;
}

export async function validateHomepageSelection(tx: Transaction, config: HomepageConfig) {
  if (config.mode === "classic") return ok();
  if (!config.pageId) return fail("VALIDATION", "请选择一个已发布的首页页面。");

  const [target] = await tx
    .select({ templateId: pages.templateId })
    .from(pages)
    .where(and(eq(pages.id, config.pageId), eq(pages.status, "published")));
  if (!target || !(await templateAllowsHomepage(target.templateId))) {
    return fail("VALIDATION", "所选页面须已发布，且使用支持设为首页的模板。");
  }
  return ok();
}

function slugWithDigits(slug: string, digits: number): string {
  const split = slug.lastIndexOf("/") + 1;
  const suffix = `-${String(digits).padStart(4, "0")}`;
  const segment = slug.slice(split, split + MAX_PAGE_SEGMENT_LENGTH - suffix.length).replace(/-+$/, "");
  const prefixParts = slug.slice(0, split).split("/").filter(Boolean);
  while (prefixParts.join("/").length + 1 + segment.length + suffix.length > MAX_PAGE_SLUG_LENGTH) {
    const last = prefixParts.pop();
    if (!last) break;
    const excess = [...prefixParts, last, segment + suffix].join("/").length - MAX_PAGE_SLUG_LENGTH;
    const shortened = last.slice(0, Math.max(0, last.length - excess)).replace(/-+$/, "");
    if (shortened) prefixParts.push(shortened);
  }
  return [...prefixParts, segment + suffix].join("/");
}

export async function syncHomepageSelection(
  tx: Transaction,
  nextConfig: HomepageConfig,
): Promise<ActionResult<{ releasedPage: ReleasedHomepageInfo | null }>> {
  await lockHomepageWrites(tx);
  const [prev] = await tx
    .select({ id: pages.id, title: pages.title, slug: pages.slug })
    .from(pages)
    .where(eq(pages.isHomepage, true));

  const eligible = await validateHomepageSelection(tx, nextConfig);
  if (!eligible.ok) return eligible;

  const nextId = nextConfig.mode === "page" ? nextConfig.pageId : null;
  let releasedPage: ReleasedHomepageInfo | null = null;

  if (prev && prev.id !== nextId) {
    const [conflict] = await tx.select({ id: pages.id }).from(pages)
      .where(and(eq(pages.isHomepage, false), eq(pages.slug, prev.slug)));
    let newSlug = prev.slug;
    if (conflict) {
      const start = randomInt(10_000);
      let available: string | undefined;
      for (let offset = 0; offset < 10_000; offset += 1) {
        const candidate = slugWithDigits(prev.slug, (start + offset) % 10_000);
        if (await checkPagePathConflicts({ slug: candidate, tx }) === null) {
          available = candidate;
          break;
        }
      }
      if (!available) return fail("DUPLICATE_SLUG", "未能为原首页找到可用地址。");
      newSlug = available;
    }

    const [released] = await tx.update(pages)
      .set({ slug: newSlug, isHomepage: false })
      .where(eq(pages.id, prev.id))
      .returning({ id: pages.id });
    if (!released) throw new Error("释放首页时页面记录丢失。");
    releasedPage = {
      id: prev.id, title: prev.title, oldSlug: prev.slug, newSlug,
      renamed: newSlug !== prev.slug,
    };
  }

  if (nextId && nextId !== prev?.id) {
    const [selected] = await tx.update(pages).set({ isHomepage: true })
      .where(eq(pages.id, nextId)).returning({ id: pages.id });
    if (!selected) throw new Error("设置首页时页面记录丢失。");
  }

  return ok({ releasedPage });
}

/** 只处理已校验的首页配置，可与页面标记在同一事务提交。 */
export async function upsertHomepageSetting(tx: Transaction, config: HomepageConfig) {
  const descriptor = getDescriptor(HOMEPAGE_KEY);
  if (!descriptor) throw new Error("首页配置未在设置注册表中登记。");
  const data = settingInputSchema.parse({
    key: HOMEPAGE_KEY,
    value: config,
    category: descriptor.group,
    exposure: descriptor.exposure,
    description: descriptor.description,
  });
  const [saved] = await tx.insert(siteSettings).values(data)
    .onConflictDoUpdate({
      target: siteSettings.key,
      set: { ...data, updatedAt: new Date() },
    })
    .returning({ id: siteSettings.id });
  if (!saved) throw new Error("首页配置保存失败。");
}

export async function saveHomepageSetting(config: HomepageConfig): Promise<ActionResult<{
  config: HomepageConfig;
  releasedPage: ReleasedHomepageInfo | null;
  deferredToApply: boolean;
}>> {
  return db.transaction(async (tx) => {
    await lockHomepageWrites(tx);
    const deferredToApply = await isDevModeActive(tx);
    let releasedPage: ReleasedHomepageInfo | null = null;
    if (deferredToApply) {
      const eligible = await validateHomepageSelection(tx, config);
      if (!eligible.ok) return eligible;
    } else {
      const synced = await syncHomepageSelection(tx, config);
      if (!synced.ok) return synced;
      releasedPage = synced.data.releasedPage;
    }

    await upsertHomepageSetting(tx, config);
    return ok({ config, releasedPage, deferredToApply });
  });
}

export async function getProtectedHomepagePageIds(
  reader: Transaction | typeof db = db,
): Promise<Set<string>> {
  const [rows, devMode] = await Promise.all([
    reader.select({ id: pages.id }).from(pages).where(eq(pages.isHomepage, true)),
    isDevModeActive(reader),
  ]);
  const ids = new Set(rows.map(({ id }) => id));
  if (devMode) {
    const working = await readWorkingHomepage(reader);
    if (working.mode === "page" && working.pageId) ids.add(working.pageId);
  }
  return ids;
}

export async function listHomepageEligiblePages() {
  const rows = await db.select({
    id: pages.id,
    title: pages.title,
    slug: pages.slug,
    templateId: pages.templateId,
    isHomepage: pages.isHomepage,
  }).from(pages).where(eq(pages.status, "published"))
    .orderBy(asc(pages.sortOrder), asc(pages.title), asc(pages.id));
  const templateIds = [...new Set(rows.map((row) => row.templateId))];
  const eligible = new Set((await Promise.all(templateIds.map(async (id) =>
    await templateAllowsHomepage(id) ? id : null,
  ))).filter((id) => id !== null));
  return rows.filter((row) => eligible.has(row.templateId));
}

function classicModuleToBlock(module: HomeModule): PageBlock | null {
  const id = newBlockId();
  switch (module.type) {
    case "heading":
      return { ...module, id, align: "left" };
    case "posts":
      return {
        id, type: "aggregate", source: "article", mode: "category", layout: "home-list",
        sort: "newest", itemIds: [], categoryIds: [], limit: module.limit, moreHref: "",
        show: { cover: true, excerpt: true, date: true, category: true, likes: true },
      };
    case "gallery":
    case "moments":
      return { ...module, id };
    case "updateFrequency":
      return { ...module, id, title: "" };
    case "customHtml":
      return { id, type: "html", html: module.html, css: "", js: "", cssFiles: [], jsFiles: [] };
    case "customIframe":
      return module.url === "" ? null : {
        id, type: "iframe", src: new URL(module.url).href, sandbox: IFRAME_BLOCK_SANDBOX, height: module.height,
      };
  }
}

export async function cloneClassicHomeToBlocksPage(): Promise<ActionResult<{
  id: string; slug: string; title: string;
}>> {
  const [hero, , liveText, modules] = await Promise.all([
    getSettingValue("appearance.hero", DEFAULT_HERO, parseHero),
    getSettingValue("appearance.profile", DEFAULT_PROFILE, parseProfile),
    getSettingValue<boolean>("apps.liveText.homeScreen", true),
    getSettingValue("appearance.homeModules", DEFAULT_HOME_MODULES, parseHomeModules),
  ]);
  const value: PageBlocksValue = {
    blocks: [
      {
        id: newBlockId(), type: "hero", source: "site", common: { width: "full" },
        showLiveText: liveText && hero.form === "fullscreen",
      },
      { id: newBlockId(), type: "profile", source: "site" },
    ],
  };
  if (liveText && hero.form !== "fullscreen") {
    value.blocks.push({ id: newBlockId(), type: "liveText", variant: "banner", limit: 6 });
  }
  value.blocks.push({ id: newBlockId(), type: "divider", variant: "line", size: "md" });
  for (const mod of modules) {
    if (mod.type === "customIframe" && mod.url !== "" &&
        (!/^https:\/\//i.test(mod.url) || !URL.canParse(mod.url))) {
      return fail("VALIDATION", "请将经典首页的自定义 iframe 改为有效的 HTTPS 地址后再生成。");
    }
    const block = classicModuleToBlock(mod);
    if (block) value.blocks.push(block);
  }

  const { createPage } = await import("@/lib/services/pages");
  const start = randomInt(10_000);
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const slug = attempt === 0 ? "home-blocks" : slugWithDigits("home-blocks", (start + attempt - 1) % 10_000);
    if (await checkPagePathConflicts({ slug })) continue;

    const result = await createPage({
      slug,
      title: "首页",
      status: "draft",
      templateId: "system.blocks",
      showTitle: false,
      showSubtitle: false,
      showToc: false,
      formData: { "system.blocks": value },
    });
    if (result.ok) {
      const { id, slug, title } = result.data;
      return ok({ id, slug, title });
    }
    if (result.code !== "DUPLICATE_SLUG") return result;
  }

  return fail("DUPLICATE_SLUG", "未能为首页草稿找到可用地址。");
}
