export const CUSTOM_CSS_PREFIX = "custom.css.";
export const CUSTOM_JS_PREFIX = "custom.js.";
export const CUSTOM_ASSET_SUFFIX_RE = /^[A-Za-z0-9_.-]+$/;

export function isValidCustomAssetSuffix(suffix: string) {
  return suffix.length <= 64 && CUSTOM_ASSET_SUFFIX_RE.test(suffix);
}

export function customAssetKind(key: string) {
  if (key.startsWith(CUSTOM_CSS_PREFIX)) return "css";
  if (key.startsWith(CUSTOM_JS_PREFIX)) return "js";
  return null;
}

export type CustomAssetPayload = { code: string; deps: string[] };

function structured(value: unknown): CustomAssetPayload | null {
  if (!value || typeof value !== "object" || !("code" in value) ||
      typeof value.code !== "string" || !("deps" in value) ||
      !Array.isArray(value.deps) || !value.deps.every(d => typeof d === "string")) return null;
  return { code: value.code, deps: [...new Set<string>(value.deps)] };
}

export function parseCustomAssetValue(value: unknown): CustomAssetPayload {
  if (typeof value !== "string") return structured(value) ?? { code: "", deps: [] };
  if (value.trimStart().startsWith("{")) {
    try {
      const parsed = structured(JSON.parse(value));
      if (parsed) return parsed;
    } catch (error) {
      // 旧版代码本身也可以从花括号开始。
      if (!(error instanceof SyntaxError)) throw error;
    }
  }
  return { code: value, deps: [] };
}

export function serializeCustomAssetValue({ code, deps }: CustomAssetPayload) {
  return JSON.stringify({ code, deps });
}

type Node = { key: string; deps: string[] };

export function resolveLoadOrder(items: Node[]): string[] {
  const graph = new Map(items.map(item => [item.key, item.deps]));
  const seen = new Set<string>();
  const order: string[] = [];
  for (const key of graph.keys()) {
    const stack = [{ key, finish: false }];
    while (stack.length) {
      const step = stack.pop()!;
      if (step.finish) {
        order.push(step.key);
        continue;
      }
      if (seen.has(step.key) || !graph.has(step.key)) continue;
      seen.add(step.key);
      stack.push({ key: step.key, finish: true });
      for (const dep of graph.get(step.key)!.slice().reverse()) {
        stack.push({ key: dep, finish: false });
      }
    }
  }
  return order;
}

export function getBlockedDependencyKeys(items: Node[], targetKey: string): Set<string> {
  const reverse = new Map<string, string[]>();
  for (const { key, deps } of items) {
    for (const dep of deps) {
      const list = reverse.get(dep) ?? [];
      list.push(key);
      reverse.set(dep, list);
    }
  }
  const blocked = new Set([targetKey]);
  for (const key of blocked) {
    for (const child of reverse.get(key) ?? []) blocked.add(child);
  }
  return blocked;
}
