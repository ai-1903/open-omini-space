import { readFileSync } from "node:fs";
import path from "node:path";

import type { NextConfig } from "next";

function readVersion(...segments: string[]): string {
  try {
    const manifest = path.join(process.cwd(), ...segments, "package.json");
    const parsed = JSON.parse(readFileSync(manifest, "utf8")) as {
      version?: string;
    };
    return parsed.version ?? "unknown";
  } catch {
    return "unknown";
  }
}

const packageVersion = (name: string) => readVersion("node_modules", name);

const rootManifest = (() => {
  try {
    return JSON.parse(
      readFileSync(path.join(process.cwd(), "package.json"), "utf8"),
    ) as {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
  } catch {
    return {};
  }
})();

const PLAIN_YAML_KEY = /^[A-Za-z0-9][A-Za-z0-9._/-]*$/;

function yamlKey(name: string): string {
  return PLAIN_YAML_KEY.test(name) ? name : JSON.stringify(name);
}

function toYaml(entries: Record<string, string>): string {
  return Object.entries(entries)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([name, range]) => `${yamlKey(name)}: ${JSON.stringify(range)}`)
    .join("\n");
}

const nextConfig: NextConfig = {
  experimental: {
    // 需高于后台评论配图上传的最大可配上限（50 MB）
    serverActions: { bodySizeLimit: "52mb" },
    // 允许使用 unauthorized() 在锁定状态下返回 HTTP 401
    authInterrupts: true,
    staleTimes: { dynamic: 60, static: 300 },
  },

  env: {
    APP_VERSION: readVersion(),
    APP_BUILD_ID: "",
    APP_CHANNEL: "",
    AI_MODULE: "0",
    SPACE_ACTIVATION_ENTRY: "",
    NEXT_VERSION: packageVersion("next"),
    REACT_VERSION: packageVersion("react"),
    BUILD_TIME: new Date().toISOString(),
    DEAR_AI_DEV_LOGIN: process.env.NODE_ENV === "production" ? "" : "1",
    DEPENDENCIES_YAML: toYaml(rootManifest.dependencies ?? {}),
    DEV_DEPENDENCIES_YAML: toYaml(rootManifest.devDependencies ?? {}),
  },

  output: "standalone",
  typescript: { ignoreBuildErrors: false },
  transpilePackages: ["@base-ui/react"],

  outputFileTracingIncludes: {
    "/**": ["./node_modules/qrcode.react/**"],
    "/oobe": ["./LICENSE"],
    "/dashboard/settings/general/legal/*": ["./LICENSE"],
  },

  // 避免构建机运行时上传目录被打进 standalone 产物
  outputFileTracingExcludes: {
    "/**": ["./storage/**"],
  },

  allowedDevOrigins: ["localhost", "127.0.0.1"],

  async headers() {
    const untrustedMediaHeaders = [
      {
        key: "Content-Security-Policy",
        value:
          "default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:; sandbox",
      },
      { key: "X-Content-Type-Options", value: "nosniff" },
    ];

    return [
      { source: "/uploads/:path*", headers: untrustedMediaHeaders },
      { source: "/ice-img/:path*", headers: untrustedMediaHeaders },
    ];
  },
};

export default nextConfig;
