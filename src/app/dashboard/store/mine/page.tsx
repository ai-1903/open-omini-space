import Link from "next/link";
import { Mine } from "@/components/dashboard/store/mine";
import { root, action, title } from "@/components/dashboard/store/shared";
import { catalog, inventory } from "@/lib/apps/store-catalog";
import { formatDateTime } from "@/lib/time";
import { getTimeContext } from "@/lib/site-settings";
import { requireEditor } from "@/lib/auth/guard";
export default async function Page() {
  const actor = await requireEditor("admin");
  if (!actor.ok) return <p>仅管理员可以管理应用。</p>;
  const { manager, locked, apps } = await inventory();
  const heartbeat = manager?.lastHeartbeatAt;
  const remote = apps?.length ? (await catalog()).apps : [];
  return (
    <>
      <h1 className={title}>我的</h1>
      <div className="flex flex-wrap items-center gap-4 text-sm text-muted-foreground">
        <span>
          {!manager
            ? "管理器未连接"
            : heartbeat
              ? "最近心跳 · " +
                formatDateTime(heartbeat, await getTimeContext())
              : "尚未收到心跳"}
        </span>
        <span>蝴蝶锁 · {locked ? "已锁定" : "已解锁"}</span>
        <Link className={action + " ml-auto"} href={root + "/sideload"}>
          侧载安装
        </Link>
      </div>
      {manager && apps ? (
        <Mine
          endpoint={manager.endpointUrl}
          heartbeat={heartbeat?.toISOString()}
          apps={apps}
          profiles={apps.map((a) => {
            const item = remote.find(
              (r) => r.appId === a.appId && r.trustTier === a.source,
            );
            return {
              description: item?.subtitle || item?.summary || a.appId,
              icon: item?.icon,
              developer: item?.developer?.displayName,
            };
          })}
        />
      ) : (
        <Link href="/dashboard/apps">查看管理器状态</Link>
      )}
    </>
  );
}
