import "server-only";

import { Script } from "node:vm";
import { eq, like, or, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { siteSettings as settings, type SiteSetting } from "@/lib/db/schema";
import {
  CUSTOM_CSS_PREFIX, CUSTOM_JS_PREFIX, getBlockedDependencyKeys,
  isValidCustomAssetSuffix, parseCustomAssetValue, resolveLoadOrder,
  type CustomAssetPayload,
} from "@/lib/custom-assets";
import { fail } from "@/lib/errors";
import { getCommittedSettings } from "./dev-mode";
import { lockHomepageWrites } from "./homepage";
import { invalidateSettings } from "./settings";

type Validation = { valid: boolean; error?: string };
const invalid = (error: string): Validation => ({ valid: false, error });
const wrap = (code: string) => "(function () {\n" + code + "\n})();";

export function validateJsSyntax(code: string): Validation {
  try {
    new Script(code);
    new Script(wrap(code));
    return { valid: true };
  } catch (error) {
    return invalid(error instanceof Error ? error.message : "脚本语法错误。");
  }
}

export function validateCssSyntax(code: string): Validation {
  if (/<\/style/i.test(code)) return invalid("样式中不能包含结束标签。");
  const stack: string[] = [];
  let quote = "";
  for (let i = 0; i < code.length; i++) {
    const c = code[i];
    if (c === "\\") {
      if (++i >= code.length) return invalid("转义字符不完整。");
      if (code[i] === "\r" && code[i + 1] === "\n") i++;
    } else if (quote) {
      if (c === quote) quote = "";
      else if (/[\r\n\f]/.test(c)) return invalid("字符串中存在未转义的换行。");
    } else if (c === '"' || c === "'") {
      quote = c;
    } else if (c === "/" && code[i + 1] === "*") {
      const end = code.indexOf("*/", i + 2);
      if (end < 0) return invalid("注释未闭合。");
      i = end + 1;
    } else if ("{[(".includes(c)) {
      stack.push("}])"["{[(".indexOf(c)]);
    } else if ("}])".includes(c) && stack.pop() !== c) {
      return invalid("括号不匹配。");
    }
  }
  if (quote || stack.length) return invalid("字符串或括号未闭合。");
  return { valid: true };
}

const VERSION = "system.customAssetsVersion";
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

function revision(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1) {
    throw new Error("自定义资源版本无效。");
  }
  return value;
}

export async function getCustomAssetsVersion(): Promise<number> {
  const [row] = await db.select({ value: settings.value }).from(settings).where(eq(settings.key, VERSION));
  return row ? revision(row.value) : 1;
}

export async function bumpCustomAssetsVersion(tx?: Tx): Promise<number> {
  if (!tx) {
    const version = await db.transaction(t => bumpCustomAssetsVersion(t));
    invalidateSettings();
    return version;
  }
  const [row] = await tx.insert(settings).values({
    key: VERSION, domain: "system", category: "developer", owner: "system",
    exposure: "system", valueType: "number", value: 2,
  }).onConflictDoUpdate({
    target: settings.key,
    set: { value: sql`to_jsonb((${settings.value})::bigint + 1)`, updatedAt: new Date() },
  }).returning({ value: settings.value });
  return revision(row.value);
}

const assets = or(like(settings.key, CUSTOM_CSS_PREFIX + "%"), like(settings.key, CUSTOM_JS_PREFIX + "%"));
type AssetRow = Pick<SiteSetting, "key" | "value" | "owner" | "exposure">;

function bundle(rows: AssetRow[], prefix: string) {
  const js = prefix === CUSTOM_JS_PREFIX;
  const parts = new Map<string, string>();
  const graph = [];
  for (const { key, value, owner, exposure } of rows) {
    if (owner !== "custom" || exposure !== "public" || !key.startsWith(prefix) ||
        !isValidCustomAssetSuffix(key.slice(prefix.length))) continue;
    const { code, deps } = parseCustomAssetValue(value);
    if (!code.trim() || !(js ? validateJsSyntax(code) : validateCssSyntax(code)).valid) continue;
    graph.push({ key, deps });
    parts.set(key, "/* " + key + " */\n" + (js ? wrap(code) : code));
  }
  return resolveLoadOrder(graph).map(key => parts.get(key)).join("\n");
}

// 同一快照读取版本和内容，避免并发保存时将新内容永久缓存到旧 URL。
async function published(prefix?: string) {
  const rows = await db.transaction(async tx => {
    const snapshot = await getCommittedSettings(tx);
    if (snapshot) return snapshot;
    return tx.select({
      key: settings.key, value: settings.value, owner: settings.owner, exposure: settings.exposure,
    }).from(settings).where(or(eq(settings.key, VERSION), prefix ? like(settings.key, prefix + "%") : assets));
  }, { isolationLevel: "repeatable read", accessMode: "read only" });
  rows.sort((a, b) => a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
  const counter = rows.find(row => row.key === VERSION);
  return { rows, version: counter ? revision(counter.value) : 1 };
}

export async function buildCustomCssBundle() {
  const { rows, version } = await published(CUSTOM_CSS_PREFIX);
  const css = bundle(rows, CUSTOM_CSS_PREFIX);
  return { version, css, hasContent: !!css };
}

export async function buildCustomJsBundle() {
  const { rows, version } = await published(CUSTOM_JS_PREFIX);
  const js = bundle(rows, CUSTOM_JS_PREFIX);
  return { version, js, hasContent: !!js };
}

export async function customAssetManifest() {
  const { rows, version } = await published();
  return { version, css: !!bundle(rows, CUSTOM_CSS_PREFIX), js: !!bundle(rows, CUSTOM_JS_PREFIX) };
}

export function assetResponse(request: Request, version: number, type: string, body: string) {
  const versions = new URL(request.url).searchParams.getAll("v");
  return new Response(body, { headers: {
    "Content-Type": type + "; charset=utf-8",
    "X-Content-Type-Options": "nosniff",
    "Cache-Control": versions.length === 1 && versions[0] === String(version)
      ? "public, max-age=31536000, immutable" : "no-cache",
  } });
}

export async function writeCustomAsset(
  key: string, originalKey: string | undefined, payload: CustomAssetPayload | null,
  metadata?: Pick<SiteSetting, "exposure"> & { description?: string | null },
) {
  const prefix = key.startsWith(CUSTOM_CSS_PREFIX) ? CUSTOM_CSS_PREFIX : CUSTOM_JS_PREFIX;
  const validKey = (k: string) => k.startsWith(prefix) && isValidCustomAssetSuffix(k.slice(prefix.length));
  if (!validKey(key) || (originalKey !== undefined && !validKey(originalKey))) {
    return fail("VALIDATION", "资源名称限 1 至 64 个英文字母、数字、点、下划线或短横线，不能跨类型改名。");
  }
  const result = await db.transaction(async tx => {
    // 与开发模式的快照创建、应用及还原共用写锁。
    await lockHomepageWrites(tx);
    const rows = await tx.select().from(settings).where(assets);
    const current = rows.find(row => row.key === originalKey);
    if ((originalKey || !payload) && !current) return fail("NOT_FOUND", "资源不存在。");
    if (current && current.owner !== "custom") return fail("FORBIDDEN", "只能修改自定义资源。");
    if (originalKey !== key && rows.some(row => row.key === key)) {
      return fail("DUPLICATE_KEY", "资源名称已存在。");
    }

    const graph = [];
    const updates = [];
    for (const row of rows) {
      if (row.owner !== "custom" || row.key === originalKey) continue;
      const value = parseCustomAssetValue(row.value);
      if (originalKey && (!payload || originalKey !== key) && value.deps.includes(originalKey)) {
        value.deps = [...new Set(value.deps.flatMap(d => d !== originalKey ? [d] : payload ? [key] : []))];
        updates.push({ key: row.key, value });
      }
      graph.push({ key: row.key, deps: value.deps });
    }

    if (payload) {
      const blocked = getBlockedDependencyKeys(graph, key);
      const available = new Set(graph.map(item => item.key));
      for (const dep of payload.deps) {
        if (blocked.has(dep) || dep === originalKey) return fail("VALIDATION", "不能依赖自身或形成循环依赖。");
        if (!validKey(dep) || !available.has(dep)) return fail("VALIDATION", "请选择已存在的同类型依赖。");
      }
      const data = {
        key, domain: prefix.slice(0, -1), category: "developer", valueType: "json",
        owner: "custom" as const, exposure: "public" as const, ...metadata,
        value: { code: payload.code, deps: [...new Set(payload.deps)] },
      };
      const saved = current
        ? await tx.update(settings).set(data).where(eq(settings.id, current.id)).returning({ key: settings.key })
        : await tx.insert(settings).values(data).returning({ key: settings.key });
      if (saved.length !== 1) throw new Error("保存资源失败。");
    } else {
      const deleted = await tx.delete(settings).where(eq(settings.key, key)).returning({ key: settings.key });
      if (deleted.length !== 1) throw new Error("移除资源失败。");
    }
    for (const item of updates) {
      const changed = await tx.update(settings).set({ value: item.value, valueType: "json" })
        .where(eq(settings.key, item.key)).returning({ key: settings.key });
      if (changed.length !== 1) throw new Error("更新资源依赖失败。");
    }
    return { ok: true as const, key, version: await bumpCustomAssetsVersion(tx) };
  });
  if (result.ok) invalidateSettings();
  return result;
}
