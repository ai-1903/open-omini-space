"use client";

import * as React from "react";

import { usePermissionModal } from "@/components/feedback/permission-modal";
import { readStoredGrants, rememberGrant } from "@/components/weather/front-weather-storage";
import { originAppName } from "@/lib/cloud/app-id";
import {
  configureLocationGateway,
  resetLocationGateway,
  type LocationGrant,
  type LocationPermissionPrompt,
} from "@/lib/location/gateway";

/**
 * 前台天气使用的位置网关绑定。
 *
 * 后台已经有 `components/location/location-gateway-provider`，但后台的 Provider 把授权结果写入
 * 站点的位置授权设置（`security.location.grants`）。该记录属于站主管理，前台访客不具备
 * 写权限，也不该写。前台版本因此只在「本机浏览器」记忆授权：弹窗复用同一个
 * `usePermissionModal`，拒绝与重试语义与网关本身一致。
 *
 * 挂载在天气组件内部而不是站点外壳：前台只有页头天气会申请定位，Provider 挂载在天气
 * 组件内部不需要改站点布局，也不会让其它前台页面多一个用不到的位置网关实例。
 */
const CAPABILITY_LABELS = {
  geolocation: "浏览器定位",
  map: "地图数据",
} as const;

export function FrontLocationProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const modal = usePermissionModal();

  const prompt = React.useCallback<LocationPermissionPrompt>(
    async (request) => {
      const appName = originAppName(request.appId) ?? request.appId;
      const capability = CAPABILITY_LABELS[request.capability];

      const choice = await modal.askPermission({
        title: request.title ?? `允许「${appName}」使用${capability}？`,
        description:
          request.description ??
          `授权后，「${appName}」可读取当前位置以显示当地天气。授权记录仅保存在本机浏览器，可在浏览器设置中清除。`,
      });

      return choice === "allow" ? "always" : "denied";
    },
    [modal],
  );

  const persist = React.useCallback(async (grant: LocationGrant) => {
    rememberGrant(grant);
    return true;
  }, []);

  React.useEffect(() => {
    configureLocationGateway({
      grants: readStoredGrants(),
      prompt,
      persist,
    });
  }, [prompt, persist]);

  React.useEffect(
    () => () => {
      resetLocationGateway();
    },
    [],
  );

  return <>{children}</>;
}
