import "server-only";

import { checkPathConflicts, type PathConflict, type PathTransaction } from "@/lib/services/path-conflicts";

export {
  MAX_PAGE_SLUG_LENGTH,
  PAGE_SLUG_PATTERN,
  normalizePageSlug,
  pageSlugShapeProblem,
} from "@/lib/validation/pages";
export type { PathConflict } from "@/lib/services/path-conflicts";

export async function checkPagePathConflicts(input: {
  slug: string;
  ownPageId?: string;
  ownCurrentSlug?: string;
  tx?: PathTransaction;
}): Promise<PathConflict | null> {
  const result = await checkPathConflicts({
    path: `/${input.slug}`,
    owner: "page",
    tx: input.tx,
    ownPageId: input.ownPageId,
    ownCurrent: input.ownCurrentSlug === undefined ? undefined : `/${input.ownCurrentSlug}`,
  });
  return result.available ? null : result.conflict;
}
