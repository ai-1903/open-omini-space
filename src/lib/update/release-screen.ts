/**
 * 更新屏幕（/omini-update）的版本摘要注册表与安全跳转校验。
 *
 * 每次发布新版本时，可在此手工登记对应版本的更新摘要；
 * 更新程序完成后将 `system.updateScreenSeen` 置为 `"0"`，待蝴蝶锁解锁且数据库迁移
 * 完成后，管理员首次进入 `/dashboard` 任意页面时，若当前版本命中本表则自动跳转至
 * `/omini-update` 展示更新摘要与用户许可证重新授权。
 */

export type ReleaseScreenHighlight = {
  title: string;
  description: string;
};

export type ReleaseScreenNote = {
  version: string;
  title: string;
  subtitle: string;
  highlights: readonly ReleaseScreenHighlight[];
};

export const UPDATE_SCREEN_PATH = "/omini-update";
export const UPDATE_SCREEN_SEEN_KEY = "system.updateScreenSeen";

/**
 * 各版本更新屏幕文案（按版本号精确匹配）。
 * 未登记的版本不会触发更新屏幕拦截。
 */
export const RELEASE_SCREEN_NOTES: Readonly<Record<string, ReleaseScreenNote>> = {
  "0.60.0-rc.3": {
    version: "0.60.0-rc.3",
    title: "欢迎来到全新 Omini Space",
    subtitle: "全新星海视觉语言、蝶梦编辑器 2.0、超梦 DEAR AI 与完整创作者生态。",
    highlights: [
      {
        title: "全新星海视觉语言",
        description: "由 Omini Studio 全新设计的浮雕质感控件与磨砂工具栏，让创作者聚焦内容本身。",
      },
      {
        title: "全新今日，一览无余",
        description: "重塑数据概览图表、升级多态日历与选择器，并带来更顺手的移动端触控体验。",
      },
      {
        title: "蝶梦编辑器 2.0",
        description: "全新设计蝶梦编辑器，更易用，爱不释手；支持导出为 omidoc 和 Markdown。",
      },
      {
        title: "超梦 DEAR AI",
        description: "现在 Omini Space 已由你的 AI 强势支援，你可以选择你喜欢的供应商，我们也乐意效劳。",
      },
      {
        title: "订阅和付费",
        description: "创意和作品应有其价值，Omini Space 现已支持为文章、专刊或你的独立作品设置价格。",
      },
      {
        title: "统一会员",
        description: "将你的会员向其它站点披露，让你的访客只需订阅一次会员，即可访问你的全部作品。",
      },
      {
        title: "Omini App Manager",
        description: "现在，你可以亲自为你的 Omini Space 添砖加瓦，并将你的创意 App 分享给其他人！",
      },
    ],
  },
};

export function getReleaseScreenNote(version: string): ReleaseScreenNote | null {
  const trimmed = version.trim();
  if (!trimmed) return null;
  return RELEASE_SCREEN_NOTES[trimmed] ?? null;
}

/**
 * 校验更新屏幕完成后的回跳路径：仅允许站内 `/dashboard` 及其子路径，
 * 拒绝外部协议、协议相对路径（//）或回到更新屏幕自身。
 */
export function sanitizeUpdateNextPath(raw: string | null | undefined): string {
  if (!raw) return "/dashboard";
  const trimmed = raw.trim();
  if (!trimmed.startsWith("/dashboard")) return "/dashboard";
  if (trimmed.startsWith("//") || trimmed.includes("\\")) return "/dashboard";
  if (trimmed.startsWith(UPDATE_SCREEN_PATH)) return "/dashboard";
  return trimmed;
}
