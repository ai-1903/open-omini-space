export const appScopes = {
  "collections:articleSummary:read": "文章摘要",
  "collections:essaySummary:read": "随笔摘要",
  "collections:momentSummary:read": "瞬息",
  "collections:pageSummary:read": "页面摘要",
  "collections:category:read": "分类",
  "collections:tag:read": "标签",
  "collections:monumentEntry:read": "纪念日",
  "collections:travelRecordSummary:read": "旅闻纪行",
  "collections:romanceEntrySummary:read": "浪漫绮绘",
  "collections:musicTrack:read": "音乐舱",
  "user:profile:read": "用户资料",
} as const;

export function isAppScope(value: string): value is keyof typeof appScopes {
  return Object.hasOwn(appScopes, value);
}
