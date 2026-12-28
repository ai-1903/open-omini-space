import "server-only";

import { and, eq } from "drizzle-orm";

import { db } from "@/lib/db";
import { appPageTemplates, installedApps } from "@/lib/db/schema";

import { resolveAppOrigin } from "./origin";
import { appIdSchema, entryPathSchema } from "./runtime-contract";
import { activeManager, configuredSiteUrl, runtimeAppProblem } from "./runtime-store";
import { hashTemplateText, parseTemplateYaml, templateOwnershipError } from "./template-schema";

export async function runtimeTemplates(id?: string) {
  try {
    if (!(await activeManager())) return [];
    const siteUrl = await configuredSiteUrl();
    const rows = await db.select({
      templateId: appPageTemplates.templateId,
      appId: appPageTemplates.appId,
      label: appPageTemplates.label,
      description: appPageTemplates.description,
      yaml: appPageTemplates.yamlText,
      hash: appPageTemplates.contentHash,
      entryPath: appPageTemplates.entryPath,
      templateStatus: appPageTemplates.status,
      appName: installedApps.name,
      source: installedApps.source,
      runtimeTier: installedApps.runtimeTier,
      status: installedApps.status,
      lastVerifiedAt: installedApps.lastVerifiedAt,
      allowedDomains: installedApps.allowedDomains,
    }).from(appPageTemplates)
      .innerJoin(installedApps, eq(appPageTemplates.appId, installedApps.appId))
      .where(and(id === undefined ? undefined : eq(appPageTemplates.templateId, id)))
      .orderBy(appPageTemplates.appId, appPageTemplates.templateId);

    return rows.flatMap((row) => {
      if (!appIdSchema.safeParse(row.appId).success || !row.appName.trim() || !row.label.trim() ||
          !entryPathSchema.safeParse(row.entryPath).success || hashTemplateText(row.yaml) !== row.hash) return [];

      const parsed = parseTemplateYaml(row.yaml);
      if (!parsed.ok || parsed.kind !== "page-template") return [];
      const template = parsed.data;
      const [block] = template.blocks;
      if (template.id !== row.templateId || templateOwnershipError(template.id, template.owner, row.appId) ||
          template.allowAsHomepage || Object.keys(template.forms).length > 0 ||
          template.blocks.length !== 1 || block.type !== "app-iframe" ||
          block.entryPath.replace(/^\//, "") !== row.entryPath.replace(/^\//, "")) return [];

      const problem = runtimeAppProblem(row, siteUrl);
      const origin = resolveAppOrigin(row.appId, siteUrl, process.env.OMINI_APPS_DOMAIN);
      const active = !problem && row.templateStatus === "active" && row.runtimeTier === "light" && origin !== null;
      return [{ ...row, template, origin: active ? origin : null, problem, available: active }];
    });
  } catch {
    console.warn("无法读取第三方页面模板注册表。");
    return [];
  }
}
