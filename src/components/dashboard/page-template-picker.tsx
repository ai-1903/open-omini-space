"use client";

import { Dialog } from "@base-ui/react/dialog";
import { ChevronDown, Search } from "lucide-react";
import { useRef, useState, type KeyboardEvent } from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { APP_NAMES, type AppId } from "@/lib/apps";
import type { PageTemplateOption } from "@/lib/services/pages";

const sourceLabels = {
  builtin: "内置",
  store: "绿色",
  developer: "开发者",
  sideload: "侧载",
} as const;

export function PageTemplatePicker({
  id, value, options, appDomains, onChange,
}: {
  id: string;
  value: string;
  options: readonly PageTemplateOption[];
  appDomains: ReadonlyArray<{ id: string; label: string }>;
  onChange: (value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [keyword, setKeyword] = useState("");
  const [domain, setDomain] = useState("");
  const search = useRef<HTMLInputElement>(null);
  const results = useRef<HTMLUListElement>(null);
  const current = options.find((option) => option.id === value);
  const domains = new Map([["", "全部"], ["system", "系统"], ...Object.entries(APP_NAMES)]);

  for (const option of options) {
    if (option.source === "builtin" && option.appId && !domains.has(option.appId)) {
      domains.set(option.appId, option.appName ?? APP_NAMES[option.appId as AppId] ?? option.appId);
    }
  }

  for (const app of appDomains) domains.set(app.id, app.label);

  const query = keyword.trim().toLocaleLowerCase();
  const visible = options.filter((option) => (!domain || option.appId === domain) &&
    [option.label, option.id, option.description ?? ""].some((text) => text.toLocaleLowerCase().includes(query)));

  function onArrow(event: KeyboardEvent) {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    const buttons = Array.from(results.current?.querySelectorAll<HTMLButtonElement>("button:enabled") ?? []);
    if (!buttons.length) return;
    event.preventDefault();
    const currentIndex = buttons.findIndex((button) => button === document.activeElement);
    const next = event.key === "ArrowDown" ? currentIndex + 1 : currentIndex < 0 ? buttons.length - 1 : currentIndex - 1;
    if (next < 0) search.current?.focus();
    else buttons[Math.min(next, buttons.length - 1)]?.focus();
  }

  function changeOpen(next: boolean) {
    if (next) {
      setKeyword("");
      setDomain("");
    }
    setOpen(next);
  }

  return (
    <Dialog.Root open={open} onOpenChange={changeOpen}>
      <Dialog.Trigger render={<Button id={id} type="button" variant="outline" className="w-full justify-between gap-2" />}>
        <span className="truncate">{current?.label ?? value}{current?.available ? "" : "（不可用）"}</span>
        <ChevronDown className="size-4 shrink-0 text-muted-foreground" aria-hidden />
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Backdrop className="surface-scrim fixed inset-0 z-50 bg-black/40" />
        <Dialog.Viewport className="fixed inset-0 z-50 grid grid-cols-1 place-items-center p-3 sm:p-6">
          <Dialog.Popup initialFocus={search} className="flex max-h-[min(85dvh,44rem)] w-full min-w-0 max-w-[min(36rem,calc(100vw-1.5rem))] flex-col gap-3 rounded-xl border bg-popover p-4 text-popover-foreground shadow-lg sm:max-w-xl sm:p-5">
            <div className="flex items-center justify-between gap-2">
              <Dialog.Title className="text-base font-semibold">选择页面模板</Dialog.Title>
              <Dialog.Close render={<Button type="button" variant="ghost" size="sm" />}>关闭</Dialog.Close>
            </div>
            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
              <Input ref={search} aria-label="搜索模板" placeholder="搜索名称、标识或描述" value={keyword}
                className="pl-9" onChange={(event) => setKeyword(event.target.value)} onKeyDown={onArrow} />
            </div>
            <div className="flex shrink-0 gap-1 overflow-x-auto py-1" role="group" aria-label="App 筛选">
              {[...domains].map(([key, label]) => (
                <Button key={key} type="button" size="sm" variant={domain === key ? "secondary" : "ghost"}
                  className="shrink-0" aria-pressed={domain === key} onClick={() => setDomain(key)}>{label}</Button>
              ))}
            </div>
            {visible.length ? (
              <ul ref={results} onKeyDown={onArrow} className="min-h-0 space-y-1 overflow-y-auto p-1" aria-label="页面模板">
                {visible.map((option) => (
                  <li key={option.id}>
                    <button type="button" disabled={!option.available} aria-current={value === option.id || undefined}
                      className="flex w-full flex-col gap-1 rounded-md border border-transparent px-3 py-2 text-left hover:bg-muted focus-visible:border-ring focus-visible:outline-none aria-current:bg-muted disabled:opacity-60"
                      onClick={() => { onChange(option.id); changeOpen(false); }}>
                      <span className="flex w-full min-w-0 flex-wrap items-center gap-2">
                        <span className="max-w-full truncate text-sm font-medium">{option.label}</span>
                        {option.source ? <Badge variant="secondary">{option.trustDomain ? "信任域" : sourceLabels[option.source]}</Badge> : null}
                        {!option.available ? <Badge variant="outline">{option.unavailableReason ?? "不可用"}</Badge> : null}
                      </span>
                      {option.description ? <span className="w-full truncate text-xs text-muted-foreground">{option.description}</span> : null}
                    </button>
                  </li>
                ))}
              </ul>
            ) : <p className="px-3 py-6 text-center text-sm text-muted-foreground" role="status">未找到符合条件的模板。</p>}
          </Dialog.Popup>
        </Dialog.Viewport>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
