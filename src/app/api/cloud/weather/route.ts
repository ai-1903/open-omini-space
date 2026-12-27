import { NextResponse } from "next/server";

import { requireEditor } from "@/lib/auth/guard";
import { readOriginAppId, WEATHER_APP_ID } from "@/lib/cloud/app-id";
import {
  getWeatherSnapshot,
  type WeatherCoordinates,
} from "@/lib/services/cloud/weather";

/**
 * 天气快照。
 *
 * 后台仪表盘的天气组件由服务端组件直接调用 `getWeatherSnapshot()` 作为兜底；本条
 * 服务「浏览器定位拿到坐标后的客户端读取」与「已打开页面上的手动刷新」。
 *
 * 鉴权：后台。坐标来自已授权的位置网关，请求头携带来源 App 标识（`weather`）。
 * 密钥不下发，响应只含读数、位置名称与天气详情。
 */
export const dynamic = "force-dynamic";

function readCoordinates(url: URL): WeatherCoordinates | null | "invalid" {
  const latitude = url.searchParams.get("latitude");
  const longitude = url.searchParams.get("longitude");

  if (latitude === null && longitude === null) return null;
  if (latitude === null || longitude === null) return "invalid";

  const lat = Number(latitude);
  const lon = Number(longitude);

  if (
    !Number.isFinite(lat) ||
    !Number.isFinite(lon) ||
    lat < -90 ||
    lat > 90 ||
    lon < -180 ||
    lon > 180
  ) {
    return "invalid";
  }

  return { latitude: lat, longitude: lon };
}

export async function GET(request: Request) {
  const auth = await requireEditor();

  if (!auth.ok) {
    return NextResponse.json(
      { ok: false, code: "forbidden", message: "无权访问。" },
      { status: 401 },
    );
  }

  const origin = readOriginAppId(request.headers);

  if (origin !== null && origin !== WEATHER_APP_ID) {
    return NextResponse.json(
      { ok: false, code: "invalid-request", message: "来源 App 标识无效。" },
      { status: 400 },
    );
  }

  const coordinates = readCoordinates(new URL(request.url));

  if (coordinates === "invalid") {
    return NextResponse.json(
      { ok: false, code: "invalid-request", message: "坐标参数无效。" },
      { status: 400 },
    );
  }

  const result = await getWeatherSnapshot(
    coordinates === null ? undefined : { coordinates },
  );

  if (!result.ok) {
    const status =
      result.code === "not-enabled" || result.code === "not-configured"
        ? 409
        : result.code === "timeout"
          ? 504
          : 502;

    return NextResponse.json(
      { ok: false, code: result.code, message: result.message },
      { status },
    );
  }

  return NextResponse.json(
    { ok: true, data: result.data },
    { headers: { "cache-control": "no-store" } },
  );
}
