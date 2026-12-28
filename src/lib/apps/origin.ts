import { createHash } from "node:crypto";

import { appIdSchema, appsDomain } from "./runtime-contract";

export function resolveAppOrigin(appId: string, siteUrl: string, wildcardDomain: string | undefined): string | null {
  const domain = appsDomain(wildcardDomain);
  if (!domain || !appIdSchema.safeParse(appId).success || !URL.canParse(siteUrl)) return null;

  const site = new URL(siteUrl);
  if (!["https:", "http:"].includes(site.protocol) || site.username || site.password ||
      site.hostname === domain || site.hostname.endsWith(`.${domain}`)) return null;

  const slug = createHash("sha256").update(appId).digest("hex").slice(0, 32);
  return `https://${slug}.${domain}`;
}
