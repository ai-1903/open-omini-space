import "server-only";

import { and, eq, isNotNull, sql, type SQL } from "drizzle-orm";

import { db } from "@/lib/db";
import { articles } from "@/lib/db/schema";
import { COMMERCE_DEFAULTS, type CommerceConfig } from "@/lib/settings/commerce";

/** 商业与会员核心能力开关（桩实现固定关闭）。 */
export const COMMERCE_CORE_ENABLED = false;

export type UserMembershipBadge = {
  tierId: string;
  slug: string;
  name: string;
  badgeLabel: string;
  tierLevel: number;
  badgeIcon: "none" | "crown" | "sparkles" | "shield" | "star" | "gem" | "award" | "zap" | "flame" | "heart";
  badgeColor: string;
  highlightCard: boolean;
  highlightGradient: "top" | "bottom" | "none";
  expiresAt: string | null;
};

export type UserActiveMembershipTier = UserMembershipBadge & {
  memberPayPercent: number | null;
};

export type AdminUserMembershipState = {
  active: boolean;
  primaryTier: UserMembershipBadge | null;
  activeTiers: UserActiveMembershipTier[];
  queuedGrants: Array<{
    id: string;
    tierId: string;
    tierName: string;
    badgeLabel: string;
    startsAt: string;
    endsAt: string | null;
  }>;
  tiers: Array<{
    id: string;
    slug: string;
    name: string;
    badgeLabel: string;
    badgeIcon: UserMembershipBadge["badgeIcon"];
    badgeColor: string;
    tierLevel: number;
    enabled: boolean;
    hasProduct: boolean;
  }>;
};

export type PaidDownloadClaims = {
  scope: "article" | "management";
  articleId?: string | null;
  userId: string;
  mediaId: string;
  key: string;
  expiresAt: number;
};

export type ReadingOfferSummary = {
  id: string;
  durationDays: number | null;
  amountMinor: number;
  currency: string;
};

export function articleProtectionExists(): SQL<boolean> {
  return sql<boolean>`false`;
}

export async function protectedArticleIds(): Promise<Set<string>> {
  return new Set<string>();
}

export async function readPublishedArticleAccess(
  target: { slug: string } | { id: string },
  userId: string | null,
  requireEntitlement = false,
): Promise<{
  content: string;
  contentFormat: "markdown" | "lexical";
  locked: boolean;
} | null> {
  void userId;
  void requireEntitlement;
  const articleMatch =
    "id" in target ? eq(articles.id, target.id) : eq(articles.slug, target.slug);
  const [row] = await db
    .select({
      content: articles.content,
      contentFormat: articles.contentFormat,
    })
    .from(articles)
    .where(
      and(
        articleMatch,
        eq(articles.status, "published"),
        isNotNull(articles.publishedAt),
      ),
    )
    .limit(1);
  if (!row) return null;
  return {
    content: row.content,
    contentFormat: row.contentFormat,
    locked: false,
  };
}

export async function getPublishedCommerceConfig(): Promise<CommerceConfig> {
  return {
    membershipDisplayName: COMMERCE_DEFAULTS.membershipDisplayName,
    membershipBenefits: COMMERCE_DEFAULTS.membershipBenefits,
    columnBenefits: {},
    alipayEnabled: false,
    paypalEnabled: false,
    alipayNote: COMMERCE_DEFAULTS.alipayNote,
    pricingNotice: COMMERCE_DEFAULTS.pricingNotice,
    refundNotice: COMMERCE_DEFAULTS.refundNotice,
    checkoutNotice: COMMERCE_DEFAULTS.checkoutNotice,
  };
}

export async function readPaidDownloadTicket(
  key: string,
  ticket: string | null,
): Promise<PaidDownloadClaims | null> {
  void key;
  void ticket;
  return null;
}

export async function resolvePaidDownload(
  claims: PaidDownloadClaims,
): Promise<{ url: string; filename: string; key: string } | null> {
  void claims;
  return null;
}

export async function getUserActiveMembershipBadge(
  userId: string,
): Promise<UserMembershipBadge | null> {
  void userId;
  return null;
}

export async function listReadingOffers(
  target: unknown,
  userId: string | null,
): Promise<ReadingOfferSummary[]> {
  void target;
  void userId;
  return [];
}

export function isPaidResourceKey(key: string): boolean {
  void key;
  return false;
}

export function isReservedPaidResource(key: string): boolean {
  void key;
  return false;
}

export async function getAdminUserMembershipState(
  userId: string,
): Promise<AdminUserMembershipState> {
  void userId;
  return {
    active: false,
    primaryTier: null,
    activeTiers: [],
    queuedGrants: [],
    tiers: [],
  };
}
