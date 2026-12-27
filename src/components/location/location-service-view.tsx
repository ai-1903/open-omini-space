"use client";

import { MapPinIcon, NavigationIcon, Trash2Icon } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import * as React from "react";

import { useModal } from "@/components/feedback/modal";
import { useToast } from "@/components/feedback/toast";
import { useLocationGrants } from "@/components/location/location-gateway-provider";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  deleteLocationGrant,
  setLocationIntegrationEnabled,
} from "@/lib/actions/cloud";
import { CLOUD_APP_ID, originAppName } from "@/lib/cloud/app-id";
import {
  LocationGatewayError,
  requestCurrentPosition,
  requestMapData,
} from "@/lib/location/gateway";
import type { LocationCapability } from "@/lib/location/settings";

/** 授权记录的一行，时间已在服务端按站点时区格式化。 */
export type LocationGrantRow = {
  appId: string;
  appName: string;
  capability: LocationCapability;
  capabilityLabel: string;
  decisionLabel: string;
  updatedAtLabel: string;
};

const CAPABILITY_LABELS: Record<LocationCapability, string> = {
  geolocation: "浏览器定位",
  map: "地图数据",
};

export function LocationServiceView({
  enabled: initialEnabled,
  grants,
  mapEnabled,
  mapProviderLabel,
}: {
  enabled: boolean;
  grants: readonly LocationGrantRow[];
  mapEnabled: boolean;
  mapProviderLabel: string;
}) {
  const toast = useToast();
  const router = useRouter();

  /*
    开关状态由本页维护：切换后立即反馈，服务端刷新只更新授权记录。外部改动（另一个
    标签页）要等下一次页面加载才反映，与其它设置页一致。
  */
  const [enabled, setEnabled] = React.useState(initialEnabled);

  const toggleEnabled = async (next: boolean) => {
    const result = await setLocationIntegrationEnabled({ to: next });

    if (!result.ok) {
      toast.error("保存失败", result.message);
      return;
    }

    setEnabled(next);
    toast.success(next ? "已启用集成定位" : "已停用集成定位");
    router.refresh();
  };

  return (
    <div className="relative">
        {enabled ? null : (
          /*
            未启用时的蒙版。内容仍然渲染（保持页面高度与布局稳定），但不可交互；
            蒙版上保留一个启用入口，模态窗被关闭后仍可继续操作。
          */
          <div className="absolute inset-0 z-10 flex items-start justify-center rounded-xl bg-background/60 p-6 backdrop-blur-[2px]">
            <Card className="mt-16 w-full max-w-sm">
              <CardContent className="space-y-3 py-6 text-center">
                <p className="text-sm font-medium">集成定位尚未启用</p>
                <p className="text-xs leading-relaxed text-muted-foreground">
                  启用后可申请浏览器定位与地图数据，并在此管理授权记录。
                </p>
                <div className="flex flex-wrap items-center justify-center gap-2">
                  <Button size="sm" onClick={() => void toggleEnabled(true)}>
                    启用集成定位
                  </Button>
                  <Link
                    href="/dashboard/settings/security"
                    className="inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs text-muted-foreground transition-colors hover:text-foreground"
                  >
                    返回设置
                  </Link>
                </div>
              </CardContent>
            </Card>
          </div>
        )}

        <div
          className={enabled ? "space-y-6" : "pointer-events-none space-y-6 select-none"}
          aria-hidden={enabled ? undefined : true}
        >
          <EnableCard enabled={enabled} onToggle={toggleEnabled} />

          <GatewayCard mapEnabled={mapEnabled} mapProviderLabel={mapProviderLabel} />

          <GrantsCard rows={grants} />
        </div>

      {enabled ? null : <EnablePrompt onEnabled={() => setEnabled(true)} />}
    </div>
  );
}

/** 启用开关与位置集成入口。 */
function EnableCard({
  enabled,
  onToggle,
}: {
  enabled: boolean;
  onToggle: (next: boolean) => Promise<void>;
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>集成定位</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <Label htmlFor="location-enabled">启用集成定位</Label>
            <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
              启用后，组件可经位置网关申请浏览器定位与地图数据。
            </p>
          </div>
          <Switch
            id="location-enabled"
            checked={enabled}
            onCheckedChange={(next) => void onToggle(next)}
            className="mt-0.5"
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border/60 pt-4">
          <p className="text-xs text-muted-foreground">
            地图服务与密钥在云集成的功能管理中配置。
          </p>
          <Link
            href="/dashboard/cloud"
            className="inline-flex items-center gap-1.5 rounded-md bg-card px-2.5 py-1.5 text-xs text-muted-foreground ring-1 ring-border transition-colors hover:text-foreground"
          >
            <MapPinIcon aria-hidden className="size-3.5" />
            云集成功能管理
          </Link>
        </div>
      </CardContent>
    </Card>
  );
}

/** 网关验证：申请定位与地图查询都在网关内完成。 */
function GatewayCard({
  mapEnabled,
  mapProviderLabel,
}: {
  mapEnabled: boolean;
  mapProviderLabel: string;
}) {
  const toast = useToast();
  const [address, setAddress] = React.useState("北京市朝阳区");
  const [position, setPosition] = React.useState<string | null>(null);
  const [places, setPlaces] = React.useState<string | null>(null);
  const [pending, setPending] = React.useState<"geo" | "map" | null>(null);

  const locate = async () => {
    setPending("geo");
    try {
      const point = await requestCurrentPosition(CLOUD_APP_ID);
      setPosition(
        `${point.latitude.toFixed(5)}, ${point.longitude.toFixed(5)}（精度 ${Math.round(point.accuracy)} 米）`,
      );
      toast.success("定位成功");
    } catch (error) {
      toast.error(
        "定位失败",
        error instanceof LocationGatewayError ? error.message : "未知错误。",
      );
    } finally {
      setPending(null);
    }
  };

  const search = async () => {
    setPending("map");
    try {
      const result = await requestMapData(CLOUD_APP_ID, {
        kind: "geocode",
        address: address.trim(),
      });
      setPlaces(
        result.places.length === 0
          ? "未找到匹配地点。"
          : result.places
              .slice(0, 3)
              .map((place) => place.name)
              .join("、"),
      );
      toast.success("地图查询完成");
    } catch (error) {
      toast.error(
        "地图查询失败",
        error instanceof LocationGatewayError ? error.message : "未知错误。",
      );
    } finally {
      setPending(null);
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>网关验证</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <p className="text-xs leading-relaxed text-muted-foreground">
          首次申请时弹出权限模态窗。拒绝后可再次申请并重新询问。
        </p>

        <div className="flex flex-wrap items-center gap-3">
          <Button
            variant="outline"
            size="sm"
            onClick={() => void locate()}
            disabled={pending !== null}
          >
            <NavigationIcon aria-hidden />
            {pending === "geo" ? "申请中" : "申请浏览器定位"}
          </Button>
          {position ? (
            <span className="text-xs tabular-nums text-muted-foreground">
              {position}
            </span>
          ) : null}
        </div>

        <div className="space-y-2 border-t border-border/60 pt-4">
          <Label htmlFor="location-address">地图查询</Label>
          <div className="flex flex-wrap items-center gap-2">
            <Input
              id="location-address"
              value={address}
              onChange={(event) => setAddress(event.target.value)}
              placeholder="输入地址"
              className="max-w-xs"
            />
            <Button
              variant="outline"
              size="sm"
              onClick={() => void search()}
              disabled={pending !== null || address.trim() === ""}
            >
              {pending === "map" ? "查询中" : "查询地址"}
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">
            当前地图服务：{mapProviderLabel}
            {mapEnabled ? "" : "（集成地图尚未启用）"}
          </p>
          {places ? (
            <p className="text-xs text-muted-foreground">{places}</p>
          ) : null}
        </div>
      </CardContent>
    </Card>
  );
}

/** 授权记录列表。 */
function GrantsCard({ rows }: { rows: readonly LocationGrantRow[] }) {
  const toast = useToast();
  const router = useRouter();

  /*
    实时记录取自网关：授权完成时先更新内存，服务端刷新后由 Provider 覆盖。
    两者合并去重，避免刷新前后列表跳动。
  */
  const live = useLocationGrants();

  const merged = React.useMemo(() => {
    const byKey = new Map<string, LocationGrantRow>();

    for (const row of rows) {
      byKey.set(`${row.appId}.${row.capability}`, row);
    }

    for (const grant of live) {
      const capability = grant.capability;
      byKey.set(`${grant.appId}.${capability}`, {
        appId: grant.appId,
        appName: originAppName(grant.appId) ?? grant.appId,
        capability,
        capabilityLabel: CAPABILITY_LABELS[capability],
        decisionLabel: grant.decision === "always" ? "始终允许" : "已拒绝",
        updatedAtLabel: grant.updatedAt.slice(0, 19).replace("T", " "),
      });
    }

    return [...byKey.values()];
  }, [rows, live]);

  const revoke = async (row: LocationGrantRow) => {
    const result = await deleteLocationGrant({
      for: {
        appId: row.appId,
        capability: row.capability,
      },
    });

    if (!result.ok) {
      toast.error("撤销失败", result.message);
      return;
    }

    toast.success("授权已撤销");
    router.refresh();
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>授权记录</CardTitle>
      </CardHeader>
      <CardContent>
        {merged.length === 0 ? (
          <p className="text-xs leading-relaxed text-muted-foreground">
            尚无授权记录。组件申请定位或地图数据后，授权结果记录在此处。
          </p>
        ) : (
          <ul className="divide-y divide-border/60">
            {merged.map((row) => (
              <li
                key={`${row.appId}.${row.capability}`}
                className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0"
              >
                <div className="min-w-0">
                  <p className="text-sm">
                    {row.appName}
                    <span className="ml-2 rounded-md bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">
                      {row.capabilityLabel}
                    </span>
                  </p>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {row.decisionLabel} · {row.updatedAtLabel}
                  </p>
                </div>

                <Button
                  variant="ghost"
                  size="xs"
                  onClick={() => void revoke(row)}
                >
                  <Trash2Icon aria-hidden />
                  撤销
                </Button>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

/**
 * 未启用时的启用提示。
 *
 * 挂载时打开一次系统模态窗，选择「启用」立即写入总开关；选择稍后关闭，页面维持
 * 蒙版状态。启用入口同时也保留在页面的开关处，蒙版撤掉后可见。
 */
function EnablePrompt({ onEnabled }: { onEnabled: () => void }) {
  const modal = useModal();
  const toast = useToast();
  const router = useRouter();
  const opened = React.useRef(false);

  React.useEffect(() => {
    if (opened.current) return;
    opened.current = true;

    void modal
      .open({
        size: "sm",
        variant: "confirm",
        title: "启用集成定位？",
        description:
          "启用后，组件可经位置网关申请浏览器定位与地图数据，授权结果记录在位置服务页。",
        primaryLabel: "启用",
        cancelLabel: "稍后",
        onPrimary: async () => {
          const result = await setLocationIntegrationEnabled({ to: true });

          if (!result.ok) {
            toast.error("启用失败", result.message);
            return false;
          }

          onEnabled();
          toast.success("已启用集成定位");
          router.refresh();
          return true;
        },
      })
      .catch(() => {
        // 模态窗被新的弹窗替换时按取消处理，页面保持蒙版状态。
      });
  }, [modal, onEnabled, router, toast]);

  return null;
}
