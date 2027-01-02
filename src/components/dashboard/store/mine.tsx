"use client";
import Link from "next/link";
import { useState } from "react";
import { SideDrawer } from "@/components/ui/side-drawer";
import { Button } from "@/components/ui/button";
import type { ConsoleApp } from "@/lib/apps/ipc-policy";
import { AppsConsole } from "../apps-console";
import { action, Icon } from "./shared";
export function Mine({
  apps,
  profiles,
  endpoint,
  heartbeat,
}: {
  apps: ConsoleApp[];
  profiles: { description: string; icon?: string; developer?: string }[];
  endpoint: string;
  heartbeat?: string;
}) {
  const [id, setId] = useState("");
  const index = apps.findIndex((a) => a.appId === id);
  const selected = apps[index];
  return (
    <div className="divide-y rounded-2xl bg-card px-5">
      {!apps.length && (
        <p className="py-12 text-center text-muted-foreground">尚未安装应用</p>
      )}
      {apps.map((a, i) => (
        <div key={a.appId} className="flex items-center gap-3 py-4">
          <button
            className="flex min-w-0 flex-1 items-center gap-4 text-left"
            onClick={() => setId(a.appId)}
          >
            <Icon src={profiles[i].icon} />
            <span className="min-w-0">
              <strong className="block truncate">{a.name}</strong>
              <span className="block truncate text-sm text-muted-foreground">
                {profiles[i].description}
              </span>
            </span>
          </button>
          {a.status === "active" ? (
            <Link className={action} href={"/dashboard/apps/" + a.appId}>
              打开
            </Link>
          ) : (
            <Button onClick={() => setId(a.appId)}>
              {a.status === "pending_authorization" ? "授权" : "管理"}
            </Button>
          )}
        </div>
      ))}
      {selected && (
        <SideDrawer
          open
          onOpenChange={(open) => {
            if (!open) setId("");
          }}
          title={selected.name}
          description={profiles[index].developer}
        >
          <p className="mb-5">{profiles[index].description}</p>
          <AppsConsole
            selectedId={id}
            apps={apps}
            endpoint={endpoint}
            locked={false}
            heartbeat={heartbeat}
          />
        </SideDrawer>
      )}
    </div>
  );
}
