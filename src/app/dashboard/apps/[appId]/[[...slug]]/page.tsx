import { headers } from "next/headers";

import { AppAuthorization } from "@/components/dashboard/app-authorization";
import { sha256 } from "@/lib/api-v1/signature";
import { requireEditor } from "@/lib/auth/guard";
import { AppIframeHost } from "@/components/dashboard/app-iframe-host";
import { resolveAppOrigin } from "@/lib/apps/origin";
import { readPolicy } from "@/lib/apps/ipc-policy";
import { appIframeRenderProps } from "@/lib/apps/page-render-plan";
import { appIdSchema, dashboardEntrySchema, entryPathSchema } from "@/lib/apps/runtime-contract";
import { activeManager, configuredSiteUrl, findRuntimeApp, runtimeAppProblem } from "@/lib/apps/runtime-store";
import { getCommittedSettingValue } from "@/lib/services/settings";

async function appFrame(appId: string, slug: string[] | undefined) {
  try {
    if (!appIdSchema.safeParse(appId).success || !(await activeManager())) return null;

    const [app, siteUrl, requestHeaders] = await Promise.all([findRuntimeApp(appId), configuredSiteUrl(), headers()]);
    if (!app || app.runtimeTier !== "light") return null;
    const actor = await requireEditor();
    if (!actor.ok) return null;
    const authorization = actor.data.role === "admin" && app.publicKey &&
      (app.status === "active" || app.status === "pending_authorization")
      ? { appId, manifestHash: app.manifestHash, keyFingerprint: sha256(app.publicKey),
          requested: readPolicy(app.ipcGrants).declaration.scopes,
          scopes: Array.isArray(app.grantedScopes) ? app.grantedScopes.filter((scope) => typeof scope === "string") : [],
          pending: app.status === "pending_authorization" }
      : null;
    const unavailable = { title: app.name, origin: null, frame: null, authorization };
    if (runtimeAppProblem(app, siteUrl)) return unavailable;
    const entry = dashboardEntrySchema.safeParse(app.dashboardEntry);
    const origin = resolveAppOrigin(appId, siteUrl, process.env.OMINI_APPS_DOMAIN);
    if (!entry.success || !origin) return unavailable;

    const frameHost = new URL(origin).hostname;
    const requestHosts = [requestHeaders.get("host"), requestHeaders.get("x-forwarded-host")];
    if (requestHosts.some((host) => host?.split(",").some((item) => item.trim().split(":")[0]?.toLowerCase() === frameHost))) return null;

    const path = entryPathSchema.safeParse(slug?.length ? slug.join("/") : entry.data.path);
    if (!path.success) return null;
    const base = entry.data.path.replace(/^\//, "").split("/").slice(0, -1).join("/");
    const requested = path.data.replace(/^\//, "");
    if (slug?.length && base && !requested.startsWith(`${base}/`)) return null;
    return { title: entry.data.label, origin, authorization, frame: appIframeRenderProps({ origin, entryPath: requested, autoResize: true }, true) };
  } catch {
    console.warn("无法加载第三方 App 后台入口。");
    return null;
  }
}

export default async function DashboardAppPage({ params }: PageProps<"/dashboard/apps/[appId]/[[...slug]]">) {
  const { appId, slug } = await params;
  const app = await appFrame(appId, slug);
  if (!app) return <p className="text-sm text-muted-foreground" role="status">该 App 当前不可用。</p>;

  const locale = await getCommittedSettingValue("site.language", "zh-CN");
  return <section className="space-y-4">
    <h1 className="text-xl font-semibold">{app.title}</h1>
    {app.authorization ? <AppAuthorization key={`${app.authorization.manifestHash}:${app.authorization.keyFingerprint}`} {...app.authorization} /> : null}
    {app.frame && app.origin
      ? <AppIframeHost key={app.frame.src} appId={appId} title={app.title} origin={app.origin} frame={app.frame} locale={locale} />
      : <p className="text-sm text-muted-foreground" role="status">该 App 当前不可用。</p>}
  </section>;
}
