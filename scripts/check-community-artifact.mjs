#!/usr/bin/env node

import { readdirSync, readFileSync } from "node:fs";
import { TextDecoder } from "node:util";
import { join } from "node:path";

const forbiddenDirectories = new Set([
  "payment", "payments", "pay", "commerce", "membership", "feedback",
  "ai", "dear-ai", "reading", "books", "activation",
]);
const forbiddenRoutePrefixes = [
  "/dashboard/books", "/dashboard/feedback", "/dashboard/commerce", "/dashboard/ai",
  "/reading", "/pay", "/membership", "/api/commerce", "/api/feedback",
  "/api/dear-ai", "/api/activation",
  "/account/user-center/books", "/account/user-center/membership", "/account/user-center/orders",
];
const allowedPaths = new Set([
  // 共享 UI 反馈组件（toast/confirm/alert），并非内测反馈模块。
  "src/components/feedback",
  // 编辑器 AI 接缝桩目录（仅允许无业务代码的 entry.tsx）。
  "src/components/editor/ai",
]);
const forbiddenReferences = new RegExp(
  String.raw`@/(?:lib/(?:activation|commerce|books|feedback|dear-ai|services/(?:reading-[\w-]+|dear-ai)|actions/(?:reading-[\w-]+|dear-ai|feedback|commerce-console)|data/reading-books)|components/(?:activation|commerce|reading|site/reading|dashboard/(?:feedback-[\w-]+|books|commerce-[\w-]+|dear-ai|user-membership-panel|insider-notice-[\w-]+)|editor/article-commerce-section|account/user-(?:orders|books)-client))(?=[/"']|\.[cm]?[jt]sx?["']|$)`,
);
const violations = [];

const navigationFiles = [
  "src/lib/site-routes.ts",
  "src/lib/app-shell.ts",
  "src/lib/nav.ts",
  "src/lib/account-nav.ts",
  "src/lib/settings/chrome.ts",
];
const closedRoute = new RegExp(
  `(?:${forbiddenRoutePrefixes.join("|")})(?![\\w-])`,
);
const excludedScanDirectories = new Set(["node_modules", ".git", ".next", ".pnpm-store"]);
const sensitivePatterns = [
  ["私钥头", /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/],
  ["商业密钥赋值", /\b(?:alipayPrivateKey|alipayAppId|paypalClientSecret|paypalClientId|ALIPAY_PRIVATE_KEY|ALIPAY_APP_ID|PAYPAL_CLIENT_SECRET|PAYPAL_CLIENT_ID)\b["']?\s*(?:=(?!=)|:)/],
  ["云访问密钥", /AKIA[0-9A-Z]{16}|sk-[A-Za-z0-9]{20,}/],
];
const utf8 = new TextDecoder("utf-8", { fatal: true });

function scanNavigation() {
  for (const path of navigationFiles) {
    const source = readFileSync(path, "utf8");
    if (closedRoute.test(source)) violations.push(`导航或路由表含闭源地址：${path}`);
  }

  // 用户中心通过 segment 拼接路径。
  const accountNav = readFileSync("src/lib/account-nav.ts", "utf8");
  if (/\bsegment\s*:\s*["'`](?:books|membership|orders)["'`]/.test(accountNav)) {
    violations.push("用户中心含闭源菜单：src/lib/account-nav.ts");
  }
}

function decodeText(bytes) {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) {
    return new TextDecoder("utf-16le").decode(bytes);
  }
  if (bytes[0] === 0xfe && bytes[1] === 0xff) {
    return new TextDecoder("utf-16be").decode(bytes);
  }
  if (bytes.includes(0)) return null;
  try {
    return utf8.decode(bytes);
  } catch (error) {
    if (error.code !== "ERR_ENCODING_INVALID_ENCODED_DATA") throw error;
    return bytes.toString("latin1");
  }
}

function scanSensitiveFiles(directory = ".") {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    const name = entry.name.toLowerCase();
    if (excludedScanDirectories.has(name) && (entry.isDirectory() || entry.isSymbolicLink())) continue;

    if (directory === join("public", "brand") && /^dear-ai/i.test(entry.name)) {
      violations.push(`闭源品牌资产：${path}`);
    }
    if ((/^\.env(?:\.|$)/i.test(entry.name) && entry.name !== ".env.example") ||
        /\.(?:pem|key|p12|pfx)$/i.test(entry.name)) {
      violations.push(`敏感文件名：${path}`);
    }

    if (entry.isDirectory()) {
      scanSensitiveFiles(path);
    } else if (entry.isSymbolicLink()) {
      violations.push(`无法验证符号链接内容：${path}`);
    } else if (entry.isFile()) {
      const source = decodeText(readFileSync(path));
      if (source === null) continue;
      for (const [label, pattern] of sensitivePatterns) {
        if (pattern.test(source)) violations.push(`${label}：${path}`);
      }
    }
  }
}

function scanSource(directory) {
  let entries;
  try {
    entries = readdirSync(directory, { withFileTypes: true });
  } catch (error) {
    violations.push(`无法扫描源码目录 ${directory}：${error.message}`);
    return;
  }

  for (const entry of entries) {
    const path = join(directory, entry.name);
    const normalized = path.replaceAll("\\", "/");
    const name = entry.name.toLowerCase();
    if (name.includes(".stub.")) violations.push(`Stub 残留：${path}`);
    if (entry.isDirectory() || entry.isSymbolicLink()) {
      if (forbiddenDirectories.has(name) && !allowedPaths.has(normalized)) {
        violations.push(`商业模块目录：${path}`);
      }
    }
    if (entry.isDirectory()) {
      scanSource(path);
    } else if (entry.isFile() && /\.[cm]?[jt]sx?$/.test(name)) {
      const source = readFileSync(path, "utf8");
      const reference = source.match(forbiddenReferences);
      if (reference) violations.push(`商业模块引用：${path} → ${reference[0]}`);
    }
  }
}

function scanRoutes() {
  const path = ".next/app-path-routes-manifest.json";
  let contents;
  try {
    contents = readFileSync(path, "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return "路由清单缺失，已跳过路由检查";
    violations.push(`无法读取 ${path}：${error.message}`);
    return "路由清单读取失败";
  }

  try {
    const manifest = JSON.parse(contents);
    if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) {
      throw new Error("预期为路由映射对象");
    }
    const keys = Object.keys(manifest);
    for (const key of keys) {
      const route = key.replace(/\/(?:\([^/]+\)|@[^/]+)(?=\/|$)/g, "");
      if (forbiddenRoutePrefixes.some((prefix) => route === prefix || route.startsWith(`${prefix}/`))) {
        violations.push(`商业模块路由：${key}`);
      }
    }
    return `已检查 ${keys.length} 条路由`;
  } catch (error) {
    violations.push(`无法解析 ${path}：${error.message}`);
    return "路由清单解析失败";
  }
}

scanSource("src");
scanNavigation();
scanSensitiveFiles();
const routeSummary = scanRoutes();

if (violations.length > 0) {
  console.error(`社区版检查失败（${violations.length} 项违规，${routeSummary}）`);
  for (const violation of violations) console.error(`- ${violation}`);
  process.exitCode = 1;
} else {
  console.log(`社区版检查通过（已扫描源码、导航、品牌和敏感信息，${routeSummary}）`);
}
