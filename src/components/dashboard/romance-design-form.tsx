"use client";

import { CheckIcon, Loader2Icon, SaveIcon } from "lucide-react";
import * as React from "react";

import { useToast } from "@/components/feedback/toast";
import { Button } from "@/components/ui/button";
import { SAVE_DOCK_CLASS } from "@/components/settings/save-dock";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { saveRomanceDesign } from "@/lib/actions/romance";
import { cn } from "@/lib/utils";

import {
  ROMANCE_THEMES,
  type RomanceDesign,
  type RomanceThemeId,
} from "@/components/site/romance-model";

/**
 * 浪漫绮绘「页面设计」表单。
 *
 * 顶部是三张主题卡（现代 / 异次元 / 世界），下方是标题、眉题与三段导语。每个主题
 * 卡都带一块缩略示意，选中的卡片用主色描边与角标标识，不靠颜色单独表达。
 *
 * 保存走专用动作 `saveRomanceDesign`；与前台读取共用同一份字段形状与默认值。
 */

export type RomanceDesignField = {
  field: keyof RomanceDesign;
  label: string;
  description: string;
  control: string;
};

export function RomanceDesignForm({
  initial,
  fields,
}: {
  initial: RomanceDesign;
  fields: readonly RomanceDesignField[];
}) {
  const toast = useToast();

  const [values, setValues] = React.useState<RomanceDesign>(initial);
  const [fieldErrors, setFieldErrors] = React.useState<
    Record<string, string[]>
  >({});
  const [pending, setPending] = React.useState(false);

  const themeDescriptor = fields.find((item) => item.field === "theme");
  const textFields = fields.filter(
    (item) => item.field !== "theme" && item.control !== "radio",
  );

  function setField<K extends keyof RomanceDesign>(
    field: K,
    value: RomanceDesign[K],
  ) {
    setValues((previous) => ({ ...previous, [field]: value }));
    setFieldErrors((previous) => {
      if (previous[field] === undefined) return previous;
      const next = { ...previous };
      delete next[field];
      return next;
    });
  }

  async function save() {
    setPending(true);
    setFieldErrors({});

    try {
      const result = await saveRomanceDesign({ with: values });

      if (!result.ok) {
        setFieldErrors(result.fieldErrors ?? {});
        toast.error("保存失败", result.message);
        return;
      }

      setValues(result.data);
      toast.success("页面设计已保存");
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle>{themeDescriptor?.label ?? "页面主题"}</CardTitle>
          <p className="text-sm text-muted-foreground">
            {themeDescriptor?.description ??
              "文娱志整体的视觉主题。保存后前台立即生效。"}
          </p>
        </CardHeader>

        <CardContent>
          <div
            role="radiogroup"
            aria-label="页面主题"
            className="grid gap-3 sm:grid-cols-3"
          >
            {ROMANCE_THEMES.map((theme) => (
              <ThemeCard
                key={theme.id}
                themeId={theme.id}
                name={theme.name}
                description={theme.description}
                selected={values.theme === theme.id}
                onSelect={() => setField("theme", theme.id)}
              />
            ))}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>页面文案</CardTitle>
          <p className="text-sm text-muted-foreground">
            标题、眉题与各类型的导语。留空的导语回退为默认文案。
          </p>
        </CardHeader>

        <CardContent className="space-y-4">
          {textFields.map((item) => {
            const error = fieldErrors[item.field]?.[0];
            const value = String(values[item.field] ?? "");
            const controlId = `romance-design-${item.field}`;

            return (
              <div key={item.field} className="space-y-1.5">
                <Label htmlFor={controlId}>{item.label}</Label>

                {item.control === "textarea" ? (
                  <Textarea
                    id={controlId}
                    value={value}
                    rows={3}
                    aria-invalid={error ? true : undefined}
                    onChange={(event) =>
                      setField(item.field, event.target.value as never)
                    }
                  />
                ) : (
                  <Input
                    id={controlId}
                    value={value}
                    aria-invalid={error ? true : undefined}
                    onChange={(event) =>
                      setField(item.field, event.target.value as never)
                    }
                  />
                )}

                {error ? (
                  <p className="text-xs text-destructive" role="alert">
                    {error}
                  </p>
                ) : item.description ? (
                  <p className="text-xs text-muted-foreground">
                    {item.description}
                  </p>
                ) : null}
              </div>
            );
          })}
        </CardContent>
      </Card>

      <div className={`${SAVE_DOCK_CLASS} flex items-center justify-end gap-2`}>
        <Button type="button" onClick={() => void save()} disabled={pending}>
          {pending ? (
            <Loader2Icon aria-hidden className="size-4 animate-spin" data-icon="inline-start" />
          ) : (
            <SaveIcon aria-hidden className="size-4" data-icon="inline-start" />
          )}
          保存
        </Button>
      </div>
    </div>
  );
}

/** 一张主题卡：缩略示意、名称、说明与选中角标。 */
function ThemeCard({
  themeId,
  name,
  description,
  selected,
  onSelect,
}: {
  themeId: RomanceThemeId;
  name: string;
  description: string;
  selected: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      onClick={onSelect}
      className={cn(
        "relative flex w-full flex-col overflow-hidden rounded-xl border p-2 text-left transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
        selected
          ? "border-primary bg-primary/5"
          : "border-border hover:bg-muted/40",
      )}
    >
      <span
        aria-hidden
        className={cn(
          "relative block h-24 w-full overflow-hidden rounded-lg",
          themeId === "world" && "romance-world",
          themeId === "isekai" && "romance-isekai",
        )}
      >
        {themeId === "modern" ? (
          <span className="absolute inset-0 bg-muted" />
        ) : null}

        {themeId === "isekai" ? (
          <span className="romance-isekai-backdrop absolute inset-0" />
        ) : null}

        {themeId === "world" ? (
          <span className="absolute inset-0 p-2">
            <span className="grid size-full auto-rows-[14px] grid-cols-4 grid-flow-row-dense gap-0.5">
              <span className="col-span-2 row-span-2 bg-(--rw-ink)" />
              <span className="bg-(--rw-accent)" />
              <span className="bg-(--rw-surface)" />
              <span className="col-span-2 bg-(--rw-ink)" />
              <span className="bg-(--rw-surface)" />
              <span className="bg-(--rw-accent)" />
            </span>
          </span>
        ) : null}

        {themeId === "modern" ? (
          <span className="absolute inset-x-2 top-3 space-y-1.5">
            <span className="block h-2 w-2/3 rounded bg-foreground/70" />
            <span className="block h-1.5 w-1/2 rounded bg-foreground/25" />
            <span className="mt-3 block h-8 w-full rounded bg-foreground/10" />
          </span>
        ) : null}

        {themeId === "isekai" ? (
          <span className="absolute inset-x-2 top-3 space-y-1.5">
            <span className="romance-isekai-accent block h-2 w-2/3 font-bold" />
            <span className="block h-1.5 w-1/2 rounded bg-foreground/30" />
            <span className="mt-3 block h-8 w-full rounded bg-background/60" />
          </span>
        ) : null}
      </span>

      <span className="mt-2 flex items-center justify-between gap-2">
        <span className="text-sm font-medium">{name}</span>
        <span
          className={cn(
            "grid size-4 shrink-0 place-items-center rounded-full border",
            selected
              ? "border-primary bg-primary text-primary-foreground"
              : "border-border text-transparent",
          )}
        >
          <CheckIcon aria-hidden className="size-3" />
        </span>
      </span>
      <span className="mt-1 text-xs leading-relaxed text-muted-foreground">
        {description}
      </span>
    </button>
  );
}
