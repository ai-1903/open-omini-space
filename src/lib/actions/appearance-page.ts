"use server";

import { requireDashboardEditorAction } from "@/lib/auth/guard";
import { saveHomepageSetting } from "@/lib/actions/homepage";
import { saveSettingsAction } from "@/lib/actions/settings";
import { saveStructuredSettingAction } from "@/lib/actions/structured";
import { homepageSchema } from "@/lib/validation/homepage";
import {
  STRUCTURED_KEY_FIELD,
  STRUCTURED_VALUE_FIELD,
  type StructuredSettingKey,
} from "@/lib/validation/structured";

const PAGE_SETTINGS = {
  layout: ["appearance.nav", "appearance.footer"],
  hero: ["appearance.hero", "appearance.profile", "appearance.homeModules"],
} as const satisfies Record<string, readonly StructuredSettingKey[]>;

export type AppearancePage = keyof typeof PAGE_SETTINGS;
export type AppearancePageState = {
  errors: Record<string, string[]>;
  saved: string[];
  notices: { tone: "info" | "warning"; title: string; message: string }[];
} | null;

export async function saveAppearancePage(
  page: AppearancePage,
  _previous: AppearancePageState,
  data: FormData,
): Promise<AppearancePageState> {
  const errors: Record<string, string[]> = {};
  const saved: string[] = [];
  const notices: NonNullable<AppearancePageState>["notices"] = [];

  const auth = await requireDashboardEditorAction();
  if (!auth.ok) return { errors: { page: [auth.message] }, saved, notices };
  if (page !== "layout" && page !== "hero") {
    return { errors: { page: ["设置页面无效。"] }, saved, notices };
  }

  if (page === "hero" && data.has("homepage.mode")) {
    const mode = data.get("homepage.mode");
    const parsed = homepageSchema.safeParse({
      mode,
      pageId: mode === "classic" ? null : data.get("homepage.pageId"),
    });
    if (!parsed.success) {
      errors["appearance.homepage"] = ["请选择有效的首页页面。"];
    } else {
      const homepage = await saveHomepageSetting({ with: parsed.data });
      if (!homepage.ok) {
        errors["appearance.homepage"] = [homepage.message];
      } else {
        saved.push("appearance.homepage");
        const { releasedPage, deferredToApply } = homepage.data;
        if (releasedPage?.renamed) {
          notices.push({
            tone: "warning",
            title: "原首页路径冲突已重命名",
            message: `页面「${releasedPage.title}」已从 /${releasedPage.oldSlug} 调整为 /${releasedPage.newSlug}。`,
          });
        }
        if (deferredToApply) {
          notices.push({
            tone: "info",
            title: "首页模式已保存到工作副本",
            message: "首页切换与路径释放将在应用更改后对外生效。",
          });
        }
      }
    }
  }

  for (const key of PAGE_SETTINGS[page]) {
    const draft = data.get(key);
    if (draft === null) continue;

    const form = new FormData();
    form.set(STRUCTURED_KEY_FIELD, key);
    form.set(STRUCTURED_VALUE_FIELD, draft);
    const result = await saveStructuredSettingAction(null, form);
    if (result?.ok) saved.push(key);
    else errors[key] = [result?.message ?? "保存未返回结果。"];
  }

  if (page === "layout" && data.has("appearance.subNav")) {
    const form = new FormData();
    for (const value of data.getAll("appearance.subNav")) form.append("appearance.subNav", value);
    const result = await saveSettingsAction(null, form);
    if (result?.ok) saved.push("appearance.subNav");
    else errors["appearance.subNav"] = result?.fieldErrors?.["appearance.subNav"] ?? [result?.message ?? "保存未返回结果。"];
  }

  return { errors, saved, notices };
}
