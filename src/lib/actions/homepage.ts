"use server";

import { revalidatePath } from "next/cache";

import { requireEditor } from "@/lib/auth/guard";
import { invalidateTag } from "@/lib/cache/store";
import { SETTINGS_TAG } from "@/lib/cache/tags";
import { validationFailure, type ActionResult } from "@/lib/errors";
import { invalidateIndex } from "@/lib/search/index";
import {
  cloneClassicHomeToBlocksPage,
  saveHomepageSetting as persistHomepageSetting,
  type ReleasedHomepageInfo,
} from "@/lib/services/homepage";
import type { HomepageConfig } from "@/lib/settings/homepage";
import { homepageSchema } from "@/lib/validation/homepage";

export async function saveHomepageSetting(input: { with: HomepageConfig }): Promise<ActionResult<{
  config: HomepageConfig;
  releasedPage: ReleasedHomepageInfo | null;
  deferredToApply: boolean;
}>> {
  const auth = await requireEditor();
  if (!auth.ok) return auth;

  const parsed = homepageSchema.safeParse(input?.with);
  if (!parsed.success) return validationFailure(parsed.error);

  const result = await persistHomepageSetting(parsed.data);
  if (!result.ok) return result;

  invalidateTag(SETTINGS_TAG);
  if (!result.data.deferredToApply) {
    invalidateIndex();
    revalidatePath("/", "layout");
  }
  revalidatePath("/dashboard/settings/appearance/hero");
  revalidatePath("/dashboard/pages");
  return result;
}

export async function createHomepageFromClassic(
  input?: { with?: Record<string, never> },
): Promise<ActionResult<{ id: string; slug: string; title: string }>> {
  void input;
  const auth = await requireEditor();
  if (!auth.ok) return auth;

  const result = await cloneClassicHomeToBlocksPage();
  if (result.ok) revalidatePath("/dashboard/pages");
  return result;
}
