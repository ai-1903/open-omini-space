import "server-only";

export type DisclosableMembershipClaim = {
  slug: string;
  name: string;
  badge_label: string;
  expires_at: number | null;
};

/** 商业会员能力开关（桩实现固定关闭）。 */
export const COMMERCE_MEMBERSHIP_ENABLED = false;

/** Community 版无会员模块，固定返回空列表。 */
export async function getDisclosableMembershipClaimsForUser(
  userId: string,
): Promise<DisclosableMembershipClaim[]> {
  void userId;
  return [];
}
