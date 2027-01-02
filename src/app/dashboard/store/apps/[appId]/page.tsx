import { notFound } from "next/navigation";
import { Detail } from "@/components/dashboard/store/detail";
import { Empty } from "@/components/dashboard/store/shared";
import { catalog, inventory } from "@/lib/apps/store-catalog";
export default async function Page({
  params,
}: {
  params: Promise<{ appId: string }>;
}) {
  const { appId } = await params;
  const [remote, local] = await Promise.all([catalog(), inventory()]);
  if (!remote.available) return <Empty message="暂时无法连接应用商店" />;
  const app = remote.apps.find((a) => a.appId === appId);
  if (!app) notFound();
  return (
    <Detail
      app={app}
      installed={
        local.apps?.find((a) => a.appId === appId && a.source === app.trustTier)
          ?.status
      }
    />
  );
}
