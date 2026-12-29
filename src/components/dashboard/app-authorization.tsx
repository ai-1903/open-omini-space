"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import { useToast } from "@/components/feedback/toast";
import { Button } from "@/components/ui/button";
import { RowCheckbox } from "@/components/ui/row-checkbox";
import { updateAppAuthorization } from "@/lib/actions/app-bridge";
import { appScopes } from "@/lib/api-v1/scopes";

export function AppAuthorization({ appId, manifestHash, keyFingerprint, scopes, requested, pending }: {
  appId: string; manifestHash: string; keyFingerprint: string; scopes: string[]; requested: string[]; pending: boolean;
}) {
  const [selected, setSelected] = useState(scopes);
  const [saving, startTransition] = useTransition();
  const toast = useToast();
  const router = useRouter();

  function save() {
    startTransition(async () => {
      const result = await updateAppAuthorization({ for: appId, with: { manifestHash, keyFingerprint, scopes: selected } });
      if (result.ok) {
        toast.success("App 权限已保存");
        router.refresh();
      } else {
        toast.error(result.message);
      }
    });
  }

  return <details open={pending} className="space-y-3">
    <summary className="cursor-pointer text-sm font-medium">App 权限</summary>
    <fieldset className="grid gap-3 sm:grid-cols-2" disabled={saving}>
      <legend className="mb-3 text-sm text-muted-foreground">{requested.length ? "选择允许此 App 读取的资料。" : "此 App 未申请读取资料。"}</legend>
      {Object.entries(appScopes).filter(([scope]) => requested.includes(scope)).map(([scope, label]) => (
        <label key={scope} className="flex items-center gap-2 text-sm">
          <RowCheckbox aria-label={label} checked={selected.includes(scope)}
            onCheckedChange={(checked) => setSelected((current) =>
              checked ? [...current, scope] : current.filter((item) => item !== scope))} />
          {label}
        </label>
      ))}
    </fieldset>
    <Button type="button" size="sm" disabled={saving} onClick={save}>
      {saving ? "正在保存" : pending ? "授权 App" : "保存授权"}
    </Button>
  </details>;
}
