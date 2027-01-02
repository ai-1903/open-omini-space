import { z } from "zod";
import { appIdSchema } from "./runtime-contract";
import { storeAppSchema } from "./store-schema";
const scopes = z.array(z.string().min(1).max(128)).max(32);
const capability = z.string().regex(/^[A-Za-z][A-Za-z0-9._-]{0,95}$/);
const manifest = z.object({
  schema: z.literal("omini.app-manifest/v1"),
  apiVersion: z.literal("v1"),
  id: appIdSchema,
  name: z.string().trim().min(1).max(120),
  version: z.string().min(1).max(64),
  trustTier: storeAppSchema.shape.trustTier,
  permissions: z.object({ coreScopes: scopes, userScopes: scopes }),
  ipc: z.object({
    imports: z
      .array(z.object({ targetAppId: appIdSchema, capability }))
      .max(64),
    exports: z.array(z.object({ capability })).max(64),
  }),
});
export const repoUrl = z
  .url({ protocol: /^https?$/ })
  .max(2048)
  .refine((raw) => {
    const u = new URL(raw);
    return !u.username && !u.password && !u.hash;
  });

const limit = 64 * 1024 * 1024;
const decoder = new TextDecoder("utf-8", { fatal: true });
// 仅检查普通 tar 中的根清单，不解包到磁盘，不据此授信。
export async function inspectPackage(file: File, signal: AbortSignal) {
  if (!/\.omniapp$/i.test(file.name) || !file.size || file.size > limit)
    throw Error("请选择不超过 64 MB 的 .omniapp 文件。");
  const stream = file
    .stream()
    .pipeThrough(new DecompressionStream("gzip"), { signal });
  const reader = stream.getReader();
  let remaining = 0;
  let offset = 0;
  let total = 0;
  let zeros = 0;
  let content: Uint8Array | undefined;
  let copied = 0;
  const names = new Set<string>();
  const block = new Uint8Array(512);
  function field(start: number, length: number) {
    return decoder
      .decode(block.subarray(start, start + length))
      .split("\0")[0]
      .trim();
  }
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > 2 * limit) throw Error("解压内容过大");
      for (let pos = 0; pos < value.length;) {
        const n = Math.min(512 - offset, value.length - pos);
        block.set(value.subarray(pos, pos + n), offset);
        offset += n;
        pos += n;
        if (offset !== 512) continue;
        offset = 0;
        if (remaining) {
          if (content && copied < content.length) {
            const size = Math.min(512, content.length - copied);
            content.set(block.subarray(0, size), copied);
            copied += size;
          }
          remaining--;
          continue;
        }
        if (block.every((v) => v === 0)) {
          zeros++;
          continue;
        }
        const name = field(0, 100).replace(/^\.\//, "");
        const size = field(124, 12);
        const checksum = block.reduce(
          (sum, b, i) => sum + (i >= 148 && i < 156 ? 32 : b),
          0,
        );
        if (
          zeros ||
          checksum !== parseInt(field(148, 8), 8) ||
          !name ||
          name.startsWith("/") ||
          name.includes("\\") ||
          name.split("/").includes("..") ||
          field(345, 155) ||
          ![0, 48, 53].includes(block[156]) ||
          !/^[0-7]+$/.test(size) ||
          names.has(name) ||
          names.size >= 4096
        )
          throw Error("不支持的包结构");
        names.add(name);
        const bytes = parseInt(size, 8);
        remaining = Math.ceil(bytes / 512);
        if (name === "manifest.json") {
          if (!bytes || bytes > 262144 || block[156] === 53)
            throw Error("无效的清单");
          content = new Uint8Array(bytes);
        }
      }
    }
    if (
      offset ||
      remaining ||
      zeros < 2 ||
      !content ||
      !names.has("checksums.sha256")
    )
      throw Error("安装包不完整");
    const data = manifest.parse(JSON.parse(decoder.decode(content)));
    const hash = await crypto.subtle.digest(
      "SHA-256",
      await file.arrayBuffer(),
    );
    return {
      data,
      hash: Array.from(new Uint8Array(hash), (n) =>
        n.toString(16).padStart(2, "0"),
      ).join(""),
      signature: names.has("signatures/developer.sig"),
    };
  } finally {
    await reader.cancel();
  }
}
