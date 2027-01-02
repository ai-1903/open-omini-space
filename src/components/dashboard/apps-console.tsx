"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { useToast } from "@/components/feedback/toast";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { AppAuthorization } from "./app-authorization";
import { updateAppsConsole } from "@/lib/actions/apps-console";
import { appScopes, isAppScope } from "@/lib/api-v1/scopes";
import type { ConsoleApp } from "@/lib/apps/ipc-policy";
import type { ActionResult } from "@/lib/errors";

type Apps = ConsoleApp[];
const states = { active: "运行中", pending_authorization: "等待授权", suspended: "已冻结", revoked: "已吊销", uninstalled: "已卸载" };

export function AppsConsole({ selectedId, apps, locked, endpoint, heartbeat }: {
  selectedId?: string; apps: Apps; locked: boolean; endpoint: string; heartbeat?: string;
}) {
  const [busy, start] = useTransition();
  const toast = useToast();
  const router = useRouter();
  function run(task: () => Promise<ActionResult>) {
    start(async () => {
      try {
        const result = await task();
        if (!result.ok) return void toast.error(result.message);
        toast.success("设置已更新");
        router.refresh();
      } catch {
        toast.error("无法确认操作结果，请刷新后核对。");
      }
    });
  }
  function change(command: Parameters<typeof updateAppsConsole>[0]["with"]) {
    if (command.action !== "ipc" && !window.confirm(command.action === "disconnect" ?
      "断开配对后，所有运行中的 App 都需要重新授权。继续吗？" :
      (command.action === "revoke" ? "吊销后无法重新授权。继续吗？" : "确认冻结此 App？"))) return;
    run(() => updateAppsConsole({ with: command }));
  }
  return <fieldset disabled={locked || busy} className="min-w-0 space-y-5 break-words" aria-busy={busy}>
    <section className="space-y-2 rounded-xl bg-background p-4">
      <h2 className="font-medium">管理器已配对</h2>
      <p className="break-all text-sm">{endpoint}</p>
      <p className="text-sm">最近心跳 · {heartbeat ?? "尚未收到"}</p>
      <Button variant="outline" onClick={() => change({ action: "disconnect" })}>断开配对</Button>
    </section>
    {!locked && !apps.length && <p>尚未安装第三方 App。</p>}
    {apps.filter(app => !selectedId || app.appId === selectedId).map(app => {
      const { appId, manifestHash, keyFingerprint, declaration, status } = app;

      return <section key={appId} className="space-y-3 border-b pb-5">
        <h2 className="font-medium">{app.name} · {app.version} <Badge>{app.source}</Badge> {states[status]}</h2>
        <p className="break-all text-sm">{appId} · 公钥指纹 {keyFingerprint}</p>
        <p>申请权限 · {declaration.scopes.map(s => isAppScope(s) ? appScopes[s] : s + "（不可用）").join("、") || "无"}</p>
        <p>已批准 · {app.granted.map(s => isAppScope(s) ? appScopes[s] : s).join("、") || "无"}</p>
        {(status === "pending_authorization" || status === "active") &&
          <AppAuthorization key={app.identity} appId={appId} manifestHash={manifestHash} keyFingerprint={keyFingerprint}
            requested={declaration.scopes} scopes={app.granted} pending={status === "pending_authorization"} />}
        <div className="flex flex-wrap gap-2">
          {(status === "pending_authorization" || status === "active") && <>
            <Button variant="outline" onClick={() => change({ action: "suspend", appId })}>紧急冻结</Button>
          </>}
          {status !== "revoked" && status !== "uninstalled" && <Button variant="outline" onClick={() => change({ action: "revoke", appId })}>吊销</Button>}
        </div>
        <IpcMatrix app={app} apps={apps} change={change} />
      </section>;
    })}
  </fieldset>;
}

function IpcMatrix({ app, apps, change }: {
  app: Apps[number]; apps: Apps; change: (command: Parameters<typeof updateAppsConsole>[0]["with"]) => void;
}) {
  if (!app.declaration.imports.length) return null;
  const valid = app.grants.filter(g => apps.some(t => t.status === "active" && t.appId === g.targetAppId &&
    t.identity === g.targetIdentity && t.declaration.exports.includes(g.capability)));
  return <fieldset className="space-y-2"><legend>跨 App 授权</legend>
    {app.declaration.imports.map(({ targetAppId, capability }, index) => {
      const target = apps.find(t => t.appId === targetAppId);
      const match = valid.find(g => g.targetAppId === targetAppId && g.capability === capability);
      return <label key={index} className="block break-all text-sm">
        <input type="checkbox" checked={!!match} disabled={app.status !== "active" || target?.status !== "active" || !target.declaration.exports.includes(capability)}
          onChange={() => target && change({ action: "ipc", appId: app.appId, identity: app.identity,
            grants: match ? valid.filter(g => g !== match) : [...valid, { targetAppId, capability, targetIdentity: target.identity }] })} />
        {" "}{app.appId} → {targetAppId} · {capability}
      </label>;
    })}
  </fieldset>;
}
