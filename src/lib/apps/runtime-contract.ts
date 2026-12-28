import { z } from "zod";

import { siteDomainOf } from "@/lib/site-domain";

export const appIdSchema = z.string().max(64).regex(/^[a-z][a-z0-9]*(\.[a-z0-9-]+){2,}$/);
export const entryPathSchema = z.string().max(512).regex(/^\/?[a-zA-Z0-9_-][a-zA-Z0-9._-]*(\/[a-zA-Z0-9_-][a-zA-Z0-9._-]*)*$/);
export const dashboardEntrySchema = z.strictObject({
  label: z.string().trim().min(1).max(120),
  icon: z.string().regex(/^[a-zA-Z0-9-]{1,40}$/).optional(),
  path: entryPathSchema,
});

const dnsName = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

export function appsDomain(value: string | undefined): string | null {
  return value && dnsName.test(value) && value.startsWith("apps.") ? value : null;
}

export function trustsSiteDomain(siteUrl: string, allowed: readonly string[]): boolean {
  const domain = siteDomainOf(siteUrl);
  if (!domain || !/^https?:\/\//i.test(siteUrl.trim())) return false;

  return allowed.some((value) => {
    const candidate = /^([^:]+)(?::\d{1,5})?$/.exec(value);
    return candidate?.[1] !== undefined &&
      dnsName.test(candidate[1]) && value === domain;
  });
}
