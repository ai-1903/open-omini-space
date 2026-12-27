import { z } from "zod";

import { DEFAULT_HOMEPAGE, type HomepageConfig } from "@/lib/settings/homepage";

export const homepageSchema = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("classic"), pageId: z.null() }),
  z.object({ mode: z.literal("page"), pageId: z.uuid("请选择有效的首页页面。") }),
]);

export function parseHomepage(value: unknown): HomepageConfig {
  const parsed = homepageSchema.safeParse(value);
  return parsed.success ? parsed.data : DEFAULT_HOMEPAGE;
}
