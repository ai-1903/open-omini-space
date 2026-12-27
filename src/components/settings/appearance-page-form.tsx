"use client";

import * as React from "react";

import { useToast } from "@/components/feedback/toast";
import { Button } from "@/components/ui/button";
import { saveAppearancePage, type AppearancePage, type AppearancePageState } from "@/lib/actions/appearance-page";

export const AppearancePageFormContext = React.createContext<{
  errors: Record<string, string[]>;
} | null>(null);

const LABELS: Record<string, string> = {
  "appearance.nav": "菜单栏布局",
  "appearance.footer": "页脚布局",
  "appearance.subNav": "二级导航栏",
  "appearance.homepage": "首页模式",
  "appearance.hero": "首页屏幕",
  "appearance.profile": "站长名片",
  "appearance.homeModules": "多功能区",
};

export function AppearancePageForm({ page, children }: { page: AppearancePage; children: React.ReactNode }) {
  const [state, action, pending] = React.useActionState<AppearancePageState, FormData>(
    saveAppearancePage.bind(null, page),
    null,
  );
  const toast = useToast();
  const handled = React.useRef<AppearancePageState>(null);

  React.useEffect(() => {
    if (!state || state === handled.current) return;
    handled.current = state;

    if (Object.keys(state.errors).length === 0) {
      toast.success("设置已保存");
    } else {
      toast.error(state.saved.length > 0 ? "部分设置未保存" : "保存失败", "请检查页面上的错误提示。");
    }

    for (const notice of state.notices) toast[notice.tone](notice.title, notice.message);
  }, [state, toast]);

  const errors = state?.errors ?? {};
  return (
    <AppearancePageFormContext.Provider value={{ errors }}>
      <form action={action}>
        <fieldset disabled={pending} className="min-w-0 space-y-10">
          {children}
          <div className="space-y-3 border-t border-border py-3">
            {Object.keys(errors).length > 0 && (
              <ul className="space-y-1 text-xs text-destructive" role="alert">
                {Object.entries(errors).map(([key, messages]) => (
                  <li key={key}>{LABELS[key] ? `${LABELS[key]}：` : ""}{messages.join(" ")}</li>
                ))}
              </ul>
            )}
            <Button type="submit" disabled={pending}>{pending ? "保存中…" : "保存设置"}</Button>
          </div>
        </fieldset>
      </form>
    </AppearancePageFormContext.Provider>
  );
}
