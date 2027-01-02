import { updates, inventory, catalog } from "@/lib/apps/store-catalog";
import { UpdateList } from "@/components/dashboard/store/updates";
import { title, Icon } from "@/components/dashboard/store/shared";
export default async function Page() {
  const [rows, local, remote] = await Promise.all([
    updates(),
    inventory(),
    catalog(),
  ]);
  return (
    <>
      <h1 className={title}>更新</h1>
      {rows ? (
        <UpdateList
          items={rows.map(({ app, previous }) => ({
            id: app.appId,
            name: app.name,
            icon: app.icon,
            version: app.version,
            previous,
            size: app.sizeBytes,
          }))}
        />
      ) : (
        <p>暂时无法检查更新。</p>
      )}
      <section>
        <h2 className="text-xl font-semibold">最近已更新</h2>
        {!local.apps ? (
          <p>暂时无法读取更新记录。</p>
        ) : local.recent.length ? (
          <ul className="mt-4 divide-y rounded-2xl bg-card px-5">
            {local.recent.map((item) => {
              const app = local.apps?.find((a) => a.appId === item.appId);
              const profile = remote.apps.find(
                (a) => a.appId === item.appId && a.trustTier === item.source,
              );
              return (
                <li key={item.appId} className="flex items-center gap-4 py-4">
                  <Icon src={profile?.icon} />
                  <div>
                    <strong>{app?.name}</strong>
                    <p className="text-sm text-muted-foreground tabular-nums">
                      {item.previous} → {item.version}
                    </p>
                  </div>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="mt-4 text-sm text-muted-foreground">暂无更新记录</p>
        )}
      </section>
    </>
  );
}
