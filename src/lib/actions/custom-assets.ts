"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireEditor } from "@/lib/auth/guard";
import { CUSTOM_CSS_PREFIX, CUSTOM_JS_PREFIX } from "@/lib/custom-assets";
import { fail } from "@/lib/errors";
import { validateCssSyntax, validateJsSyntax, writeCustomAsset } from "@/lib/services/custom-assets";

const inputSchema = z.object({
  kind: z.enum(["css", "js"]),
  suffix: z.string(),
  originalKey: z.string().optional(),
  code: z.string().refine(code => !code.includes("\0")),
  deps: z.array(z.string()),
});

export async function saveCustomAssetAction(input: z.infer<typeof inputSchema>) {
  const auth = await requireEditor("admin");
  if (!auth.ok) return auth;
  if (auth.data.role !== "admin") return fail("FORBIDDEN", "只有管理员可以修改前台资源。");
  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) return fail("VALIDATION", "请检查资源类型、名称、代码和依赖。");
  const { kind, suffix, originalKey, code, deps } = parsed.data;
  const key = (kind === "css" ? CUSTOM_CSS_PREFIX : CUSTOM_JS_PREFIX) + suffix;
  const syntax = kind === "css" ? validateCssSyntax(code) : validateJsSyntax(code);
  const result = await writeCustomAsset(key, originalKey, { code, deps });
  if (!result.ok) return result;
  revalidatePath("/", "layout");
  return { ...result, syntaxWarning: syntax.error };
}

export async function deleteCustomAssetAction(key: string) {
  const auth = await requireEditor("admin");
  if (!auth.ok) return auth;
  if (auth.data.role !== "admin") return fail("FORBIDDEN", "只有管理员可以修改前台资源。");
  if (typeof key !== "string") return fail("VALIDATION", "资源键无效。");
  const result = await writeCustomAsset(key, key, null);
  if (result.ok) revalidatePath("/", "layout");
  return result;
}
