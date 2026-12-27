/**
 * 旅闻纪行「页面设计」相关的设置。
 *
 * 包含两类值：车票列表标题，以及右侧自定义区的图片与「下一站」标签。
 * 详情页的绑定内容改为每张票自身的字段（见 `travel_tracks`）；hero 顶部卡片的
 * 13 个键仍在 `settings/travel-hero.ts`。
 */

/** 设置键。集中一份，注册表与读取侧共用。 */
export const TRAVEL_DESIGN_KEYS = {
  ticketSectionTitle: "apps.travel.ticketSectionTitle",
  nextStopLabel: "apps.travel.nextStopLabel",
  nextStopValue: "apps.travel.nextStopValue",
  nextStopImage: "apps.travel.nextStopImage",
  nextStopPrimaryTitle: "apps.travel.nextStopPrimaryTitle",
  nextStopPrimaryCaption: "apps.travel.nextStopPrimaryCaption",
  nextStopSecondaryTitle: "apps.travel.nextStopSecondaryTitle",
  nextStopSecondaryCaption: "apps.travel.nextStopSecondaryCaption",
} as const;
