"use client";

import { useRouter } from "next/navigation";
import * as React from "react";

import { usePermissionModal } from "@/components/feedback/permission-modal";
import { saveLocationGrant } from "@/lib/actions/cloud";
import { originAppName } from "@/lib/cloud/app-id";
import {
  configureLocationGateway,
  getLocationGrants,
  resetLocationGateway,
  subscribeLocationGateway,
  type LocationGrant,
  type LocationPermissionPrompt,
} from "@/lib/location/gateway";
import type { LocationCapability } from "@/lib/location/settings";

/**
 * 位置网关的 React 绑定。
 *
 * 在页面树里挂载一次即可：把服务端读到的授权记录、权限模态窗与持久化动作注入
 * `lib/location/gateway.ts`。任何子组件经网关申请定位或地图时，由 Provider 负责
 * 询问与落库；组件本身不接触授权细节。
 *
 * 未挂载时的行为
 *
 * 网关无弹窗实现时按拒绝处理（失败关闭）。因此需要定位/地图的页面必须在树里
 * 包含本 Provider，否则申请会被拒绝，而不是跳过询问直接放行。
 */

const CAPABILITY_LABELS: Record<LocationCapability, string> = {
  geolocation: "浏览器定位",
  map: "地图数据",
};

export function LocationGatewayProvider({
  grants,
  children,
}: {
  /** 服务端读到的授权记录。 */
  grants: readonly LocationGrant[];
  children: React.ReactNode;
}) {
  const modal = usePermissionModal();
  const router = useRouter();

  /*
    弹窗与持久化各只有一份，用 ref 持有最新实现，避免每次渲染都重新注入网关。
  */
  const prompt = React.useCallback<LocationPermissionPrompt>(
    async (request) => {
      const appName = originAppName(request.appId) ?? request.appId;
      const capability = CAPABILITY_LABELS[request.capability];

      const choice = await modal.askPermission({
        title: request.title ?? `允许「${appName}」使用${capability}？`,
        description:
          request.description ??
          `授权后，「${appName}」可读取${capability}。授权记录可在位置服务页撤销。`,
      });

      return choice === "allow" ? "always" : "denied";
    },
    [modal],
  );

  const persist = React.useCallback(
    async (grant: LocationGrant) => {
      const result = await saveLocationGrant({
        with: {
          appId: grant.appId,
          capability: grant.capability,
          decision: grant.decision,
        },
      });

      if (result.ok) {
        // 让服务端重新读一遍记录，页面上的授权列表随之更新。
        router.refresh();
        return true;
      }

      return false;
    },
    [router],
  );

  React.useEffect(() => {
    configureLocationGateway({ grants, prompt, persist });
  }, [grants, prompt, persist]);

  React.useEffect(
    () => () => {
      resetLocationGateway();
    },
    [],
  );

  return <>{children}</>;
}

/**
 * 订阅网关当前授权记录。
 *
 * 网关在申请成功后会先更新内存记录再持久化，因此撤销与授权在界面上即时可见；
 * 服务端数据刷新后由 Provider 的 `grants` 覆盖。
 */
export function useLocationGrants(): readonly LocationGrant[] {
  return React.useSyncExternalStore(
    subscribeLocationGateway,
    getLocationGrants,
    getLocationGrants,
  );
}
