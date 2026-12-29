import { AppsConsole } from "@/components/dashboard/apps-console";
import { activeManager, listInstalledAppsForAdmin } from "@/lib/apps/runtime-store";
import { requireEditor } from "@/lib/auth/guard";
import { isLocked } from "@/lib/services/settings-encryption";

export default async function AppsPage() {
  const actor = await requireEditor();
  if (!actor.ok || actor.data.role !== "admin") return <p>仅管理员可以管理第三方 App。</p>;
  const locked = await isLocked();
  const manager = await activeManager();
  return <main className="mx-auto max-w-4xl space-y-6 p-6">
    <h1 className="text-xl font-semibold">第三方 App</h1>
    <p>蝴蝶锁 · {locked ? "已锁定" : "系统可用"}</p>
    {manager ? <AppsConsole locked={locked} endpoint={manager.endpointUrl}
      heartbeat={manager.lastHeartbeatAt?.toISOString()} apps={locked ? [] : await listInstalledAppsForAdmin()} /> :
      <section className="grid min-h-64 place-content-center gap-3 rounded-xl border bg-card p-6 text-center">
        <h2 className="font-medium">{process.env.OMINI_APP_MANAGER_ENABLED === "true" ? "等待配对" : "尚未启用 App 管理器"}</h2>
        <p className="text-sm text-muted-foreground">启动可选的 apps 服务，在管理器配置中填写十分钟内有效的一次性配对码。配对后刷新此页。</p>
      </section>}
  </main>;
}
