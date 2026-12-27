import "server-only";

import { randomUUID } from "node:crypto";
import { APP_VERSION } from "@/lib/version";

const telemetryState = globalThis as typeof globalThis & {
  __ominiSpaceTelemetrySent?: boolean;
};

const DEFAULT_TELEMETRY_URL = "https://activate.icerya.com/api/v1/community/ping";

function isTelemetryDisabled(): boolean {
  const raw = process.env.OMINI_TELEMETRY_DISABLED?.trim().toLowerCase();
  return raw === "1" || raw === "true";
}

export function sendInstallPing(version = APP_VERSION): void {
  if (isTelemetryDisabled()) return;

  const endpoint = process.env.OMINI_TELEMETRY_URL?.trim() || DEFAULT_TELEMETRY_URL;
  if (telemetryState.__ominiSpaceTelemetrySent) return;

  telemetryState.__ominiSpaceTelemetrySent = true;

  try {
    const url = new URL(endpoint);
    if (url.protocol !== "https:" && url.protocol !== "http:") return;

    void fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        event: "install_ping",
        edition: "community",
        version,
        installationId: randomUUID(),
      }),
      signal: AbortSignal.timeout(3_000),
      redirect: "error",
    })
      .then((response) => response.body?.cancel())
      .catch(() => {});
  } catch {
    // 装机统计失败不影响启动。
  }
}
