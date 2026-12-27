"use client";

import { Loader2Icon, SaveIcon } from "lucide-react";
import * as React from "react";
import { useActionState } from "react";

import { useToast } from "@/components/feedback/toast";
import { ImagePickerField } from "@/components/media/image-picker-field";
import { SaveBar } from "@/components/dashboard/settings-section-form";
import { TagGroupEditor } from "@/components/dashboard/tag-group-editor";
import { SAVE_DOCK_CLASS } from "@/components/settings/save-dock";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  saveSettingsAction,
  type SettingsFormState,
} from "@/lib/actions/settings";
import { saveTravelHero } from "@/lib/actions/travel";
import type { TravelHeroSettings } from "@/lib/settings/travel-hero";

/**
 * 旅闻纪行「页面设计」的表单。
 *
 * Hero 的键由服务端页面按注册表描述符整理后传下来（label / description / control
 * 都来自注册表，本组件不抄第二份文案）。保存走专用动作 `saveTravelHero`：动作
 * 按注册表校验并写回设置表，与前台读取共用同一份键映射。
 */

export type TravelHeroField = {
  field: keyof TravelHeroSettings;
  label: string;
  description: string;
  control: string;
};

export function TravelDesignPanel({
  fields,
  initial,
}: {
  fields: readonly TravelHeroField[];
  initial: TravelHeroSettings;
}) {
  const toast = useToast();

  const [values, setValues] = React.useState<TravelHeroSettings>(initial);
  const [fieldErrors, setFieldErrors] = React.useState<
    Record<string, string[]>
  >({});
  const [pending, setPending] = React.useState(false);

  function setField<K extends keyof TravelHeroSettings>(
    field: K,
    value: TravelHeroSettings[K],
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
      const result = await saveTravelHero({ with: values });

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
        <CardContent className="space-y-6">
          {fields.map((item) => {
            const error = fieldErrors[item.field]?.[0];

            if (item.control === "boolean") {
              return (
                <div
                  key={item.field}
                  className="flex items-start justify-between gap-4"
                >
                  <div className="min-w-0">
                    <Label htmlFor={`hero-${item.field}`}>{item.label}</Label>
                    <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                      {item.description}
                    </p>
                    {error ? (
                      <p className="mt-1 text-xs text-destructive" role="alert">
                        {error}
                      </p>
                    ) : null}
                  </div>
                  <Switch
                    id={`hero-${item.field}`}
                    checked={Boolean(values[item.field])}
                    onCheckedChange={(checked: boolean) =>
                      setField(
                        item.field,
                        checked as TravelHeroSettings[typeof item.field],
                      )
                    }
                  />
                </div>
              );
            }

            if (item.control === "image") {
              return (
                <div key={item.field}>
                  <ImagePickerField
                    id={`hero-${item.field}`}
                    label={item.label}
                    hint={item.description}
                    value={String(values[item.field] ?? "")}
                    error={Boolean(error)}
                    onChange={(value) =>
                      setField(
                        item.field,
                        value as TravelHeroSettings[typeof item.field],
                      )
                    }
                  />
                  {error ? (
                    <p className="mt-1 text-xs text-destructive" role="alert">
                      {error}
                    </p>
                  ) : null}
                </div>
              );
            }

            /*
              标签组用一个专门的编辑器：逗号分隔的字符串在普通输入框里既看不到
              单项，也没法排序。编辑器内部仍是字符串，保存通道不变。
            */
            if (item.field === "planets") {
              return (
                <TagGroupEditor
                  key={item.field}
                  label={item.label}
                  hint={item.description}
                  value={String(values[item.field] ?? "")}
                  onChange={(next) =>
                    setField("planets", next as TravelHeroSettings["planets"])
                  }
                />
              );
            }

            return (
              <div key={item.field} className="space-y-1.5">
                <Label htmlFor={`hero-${item.field}`}>{item.label}</Label>
                <Input
                  id={`hero-${item.field}`}
                  value={String(values[item.field] ?? "")}
                  aria-invalid={error ? true : undefined}
                  onChange={(event) =>
                    setField(
                      item.field,
                      event.target.value as TravelHeroSettings[typeof item.field],
                    )
                  }
                />
                <p className="text-xs leading-relaxed text-muted-foreground">
                  {item.description}
                </p>
                {error ? (
                  <p className="text-xs text-destructive" role="alert">
                    {error}
                  </p>
                ) : null}
              </div>
            );
          })}
        </CardContent>
      </Card>

      {/*
        与设置页同款保存栏：固定在视口底部，基础底色 + 毛玻璃 + 顶部细线，
        内容从下方经过时被该层盖住。
      */}
      <div className={`${SAVE_DOCK_CLASS} flex items-center gap-3`}>
        <Button type="button" onClick={() => void save()} disabled={pending}>
          {pending ? (
            <Loader2Icon data-icon="inline-start" className="animate-spin" />
          ) : (
            <SaveIcon data-icon="inline-start" />
          )}
          保存页面设计
        </Button>
        <p className="text-xs text-muted-foreground">
          保存后前台列表页立即生效。
        </p>
      </div>
    </div>
  );
}


/**
 * 「页面设计」里的右侧自定义区。
 *
 * 三项都是普通设置键（`apps.travel.nextStop…`），保存走通用 `saveSettingsAction`；
 * 图片显式用 `ImagePickerField`（图库选择 + 上传），不再用裸 URL 输入。
 */

export type TravelAsideField = {
  key: string;
  label: string;
  description: string;
  control: string;
};

export function TravelDesignAside({
  fields,
  settings,
}: {
  fields: readonly TravelAsideField[];
  settings: readonly { key: string; value: unknown }[];
}) {
  const toast = useToast();
  const [state, formAction] = useActionState<SettingsFormState, FormData>(
    saveSettingsAction,
    null,
  );

  const [values, setValues] = React.useState<Record<string, string>>(() => {
    const initial: Record<string, string> = {};

    for (const field of fields) {
      const stored = settings.find((setting) => setting.key === field.key);

      initial[field.key] =
        typeof stored?.value === "string" ? stored.value : "";
    }

    return initial;
  });

  const handled = React.useRef<SettingsFormState>(null);

  React.useEffect(() => {
    if (state === handled.current) return;
    handled.current = state;
    if (!state) return;

    if (state.ok) {
      toast.success("右侧自定义已保存");
    } else {
      toast.error("保存失败", state.message);
    }
  }, [state, toast]);

  function setValue(key: string, value: string) {
    setValues((previous) => ({ ...previous, [key]: value }));
  }

  function fieldError(key: string): string | undefined {
    if (state && !state.ok) return state.fieldErrors?.[key]?.[0];
    return undefined;
  }

  return (
    <form action={formAction} className="space-y-4">
      <Card>
        <CardContent className="space-y-6">
          {fields.map((field) => {
            const error = fieldError(field.key);

            if (field.control === "image") {
              return (
                <div key={field.key}>
                  <ImagePickerField
                    id={`aside-${field.key}`}
                    label={field.label}
                    hint={field.description}
                    value={values[field.key] ?? ""}
                    error={Boolean(error)}
                    onChange={(value) => setValue(field.key, value)}
                  />
                  <input
                    type="hidden"
                    name={field.key}
                    value={values[field.key] ?? ""}
                  />
                  {error ? (
                    <p className="mt-1 text-xs text-destructive" role="alert">
                      {error}
                    </p>
                  ) : null}
                </div>
              );
            }

            return (
              <div key={field.key} className="space-y-1.5">
                <Label htmlFor={`aside-${field.key}`}>{field.label}</Label>
                <Input
                  id={`aside-${field.key}`}
                  name={field.key}
                  value={values[field.key] ?? ""}
                  aria-invalid={error ? true : undefined}
                  onChange={(event) => setValue(field.key, event.target.value)}
                />
                <p className="text-xs leading-relaxed text-muted-foreground">
                  {field.description}
                </p>
                {error ? (
                  <p className="text-xs text-destructive" role="alert">
                    {error}
                  </p>
                ) : null}
              </div>
            );
          })}
        </CardContent>
      </Card>

      <SaveBar error={state && !state.ok ? state.message : undefined} />
    </form>
  );
}
