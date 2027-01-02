import { Suspense, type ReactNode } from "react";
import { PublishCount } from "@/components/dashboard/store-nav";
import { updates } from "@/lib/apps/store-catalog";
async function Count() {
  const items = await updates().catch(() => {
    console.warn("无法读取应用更新数量");
    return null;
  });
  return <PublishCount count={items?.length ?? 0} />;
}
export default function StoreLayout({ children }: { children: ReactNode }) {
  return (
    <div className="space-y-7 break-words pb-10">
      <Suspense fallback={null}>
        <Count />
      </Suspense>
      {children}
    </div>
  );
}
