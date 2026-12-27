export const COMMERCE_DEFAULTS = {
  membershipDisplayName: "",
  membershipBenefits: "",
  columnBenefits: {},
  alipayEnabled: false,
  paypalEnabled: false,
  alipayNote: "",
  pricingNotice: "",
  refundNotice: "",
  checkoutNotice: "",
};

export type CommerceConfig = typeof COMMERCE_DEFAULTS;
