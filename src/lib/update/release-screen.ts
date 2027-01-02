/**
 * 更新屏幕（/omini-update）的版本摘要注册表与安全跳转校验（社区版）。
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

export const RELEASE_SCREEN_NOTES: Readonly<Record<string, ReleaseScreenNote>> = {
  "0.100.0": {
    version: "0.100.0",
    title: "欢迎来到全新 Open Omini Space",
    subtitle: "全新星海视觉语言、蝶梦编辑器 2.0 与更完善的前台扩展能力。",
    highlights: [
      {
        title: "全新星海视觉语言",
        description: "全新设计的浮雕质感控件与磨砂工具栏，让创作者聚焦内容本身。",
      },
      {
        title: "全新今日，一览无余",
        description: "重塑数据概览图表、升级多态日历与选择器，并带来更流畅的移动端触控体验。",
      },
      {
        title: "蝶梦编辑器 2.0",
        description: "全新设计蝶梦编辑器，更易用；支持导出为 omidoc 和 Markdown。",
      },
      {
        title: "自定义 CSS 与 JavaScript 扩展",
        description: "支持依赖排序、语法校验与自动版本缓存的前台扩展能力。",
      },
    ],
  },
};

export function getReleaseScreenNote(version: string): ReleaseScreenNote | null {
  const trimmed = version.trim();
  if (!trimmed) return null;
  const base = trimmed.replace(/[-+].*$/, "");
  const note = RELEASE_SCREEN_NOTES[trimmed] ?? RELEASE_SCREEN_NOTES[base];
  if (!note) return null;
  return { ...note, version: trimmed };
}

export function sanitizeUpdateNextPath(raw: string | null | undefined): string {
  if (!raw) return "/dashboard";
  const trimmed = raw.trim();
  if (!trimmed.startsWith("/dashboard")) return "/dashboard";
  if (trimmed.startsWith("//") || trimmed.includes("\\")) return "/dashboard";
  if (trimmed.startsWith(UPDATE_SCREEN_PATH)) return "/dashboard";
  return trimmed;
}
