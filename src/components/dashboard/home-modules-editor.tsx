"use client";

import { ArrowDownIcon, ArrowUpIcon, PlusIcon, Trash2Icon } from "lucide-react";
import * as React from "react";

import { StructuredSettingForm } from "@/components/settings/structured-setting-form";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import {
  HOME_MODULE_LIMITS,
  HOME_MODULE_TYPE_LABELS,
  createHomeModule,
  type HomeHeadingModule,
  type HomeModule,
  type HomeModuleType,
} from "@/lib/settings/home-modules";
import { parseHomeModules } from "@/lib/validation/home-modules";

/**
 * 「外观：首页设计：多功能区」的编辑器。
 *
 * 一份有序列表：添加、删除、上移 / 下移，以及每种模块各自的配置。保存走
 * `StructuredSettingForm`，提交的是整份草稿的 JSON。
 *
 * 列表顺序就是前台渲染顺序，所以移动按钮直接改数组顺序，不另存一个排序字段。
 */

const TYPE_OPTIONS = (
  Object.keys(HOME_MODULE_TYPE_LABELS) as HomeModuleType[]
).map((type) => ({ value: type, label: HOME_MODULE_TYPE_LABELS[type] }));

export function HomeModulesEditor({ value }: { value: unknown }) {
  const [draft, setDraft] = React.useState<HomeModule[]>(() =>
    parseHomeModules(value),
  );
  const [nextType, setNextType] = React.useState<HomeModuleType>("heading");

  const move = (index: number, delta: number) =>
    setDraft((previous) => {
      const target = index + delta;
      if (target < 0 || target >= previous.length) return previous;

      const next = [...previous];
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });

  const remove = (index: number) =>
    setDraft((previous) => previous.filter((_, item) => item !== index));

  const replace = (index: number, next: HomeModule) =>
    setDraft((previous) =>
      previous.map((item, itemIndex) => (itemIndex === index ? next : item)),
    );

  const headingFields = (module: HomeHeadingModule, index: number) => (
    <div className="space-y-3">
      {(
        [
          ["eyebrow", "眉标", 40],
          ["title", "标题", 80],
          ["description", "描述", 200],
        ] as const
      ).map(([field, label]) => (
        <div key={field} className="space-y-1">
          <Label htmlFor={`home-module-${index}-${field}`}>{label}</Label>
          <Input
            id={`home-module-${index}-${field}`}
            value={module[field]}
            maxLength={field === "description" ? 200 : field === "title" ? 80 : 40}
            onChange={(event) =>
              replace(index, { ...module, [field]: event.target.value })
            }
          />
        </div>
      ))}
      <p className="text-xs text-muted-foreground">
        三行均可留空；全部留空时前台不渲染标题块。
      </p>
    </div>
  );

  const limitField = (
    module: { type: "posts" | "gallery" | "moments"; limit: number },
    index: number,
  ) => {
    const bounds = HOME_MODULE_LIMITS[module.type];

    return (
      <div className="max-w-40 space-y-1">
        <Label htmlFor={`home-module-${index}-limit`}>显示数量</Label>
        <Input
          id={`home-module-${index}-limit`}
          type="number"
          min={bounds.min}
          max={bounds.max}
          value={module.limit}
          onChange={(event) =>
            replace(index, { ...module, limit: Number(event.target.value) })
          }
        />
      </div>
    );
  };

  const fields = (module: HomeModule, index: number) => {
    switch (module.type) {
      case "heading":
        return headingFields(module, index);
      case "posts":
      case "gallery":
      case "moments":
        return limitField(module, index);
      case "updateFrequency":
        return (
          <p className="text-xs text-muted-foreground">
            无需配置：组件读取文章、随笔、瞬息的真实发布时间做统计。
          </p>
        );
      case "customHtml":
        return (
          <div className="space-y-2">
            <Label htmlFor={`home-module-${index}-html`}>HTML</Label>
            <Textarea
              id={`home-module-${index}-html`}
              rows={6}
              value={module.html}
              maxLength={20_000}
              placeholder="<div>…</div>"
              onChange={(event) =>
                replace(index, { ...module, html: event.target.value })
              }
            />
            <p className="text-xs text-muted-foreground">
              前台原样插入，服务端不执行也不净化。请只粘贴可信内容；内容为空时前台
              不渲染。
            </p>
          </div>
        );
      case "customIframe":
        return (
          <div className="space-y-3">
            <div className="space-y-1">
              <Label htmlFor={`home-module-${index}-url`}>地址</Label>
              <Input
                id={`home-module-${index}-url`}
                value={module.url}
                maxLength={2_000}
                placeholder="https://example.com/embed"
                onChange={(event) =>
                  replace(index, { ...module, url: event.target.value })
                }
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor={`home-module-${index}-title`}>标题</Label>
              <Input
                id={`home-module-${index}-title`}
                value={module.title}
                maxLength={120}
                onChange={(event) =>
                  replace(index, { ...module, title: event.target.value })
                }
              />
            </div>
            <div className="max-w-40 space-y-1">
              <Label htmlFor={`home-module-${index}-height`}>高度（像素）</Label>
              <Input
                id={`home-module-${index}-height`}
                type="number"
                min={80}
                max={1_200}
                value={module.height}
                onChange={(event) =>
                  replace(index, { ...module, height: Number(event.target.value) })
                }
              />
            </div>
            <p className="text-xs text-muted-foreground">
              前台以 sandbox 属性隔离；请使用可信来源。地址为空时前台不渲染。
            </p>
          </div>
        );
    }
  };

  return (
    <StructuredSettingForm
      settingKey="appearance.homeModules"
      draft={draft}
      savedHint="保存后首页立即按此顺序渲染。"
    >
      <Card>
        <CardContent className="space-y-4">
          {draft.length === 0 ? (
        <p className="rounded-xl border border-dashed border-border px-4 py-8 text-center text-sm text-muted-foreground">
          模块区为空，首页不显示任何模块。
        </p>
      ) : (
        <ol className="space-y-3">
          {draft.map((module, index) => (
            <li
              key={`${module.type}-${index}`}
              className="rounded-xl border border-border bg-card/40 p-4"
            >
              <div className="flex items-center justify-between gap-3">
                <span className="text-xs font-medium">
                  {index + 1}. {HOME_MODULE_TYPE_LABELS[module.type]}
                </span>
                <div className="flex items-center gap-1">
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    aria-label="上移"
                    disabled={index === 0}
                    onClick={() => move(index, -1)}
                  >
                    <ArrowUpIcon />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    aria-label="下移"
                    disabled={index === draft.length - 1}
                    onClick={() => move(index, 1)}
                  >
                    <ArrowDownIcon />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    aria-label="删除"
                    onClick={() => remove(index)}
                  >
                    <Trash2Icon />
                  </Button>
                </div>
              </div>

              <div className="mt-3">{fields(module, index)}</div>
            </li>
          ))}
        </ol>
      )}

      <div className="flex items-end gap-2 border-t border-border pt-4">
        <div className="w-56 space-y-1">
          <Label htmlFor="home-module-add-type">添加模块</Label>
          <Select
            items={TYPE_OPTIONS}
            value={nextType}
            onValueChange={(value) => setNextType(value as HomeModuleType)}
          >
            <SelectTrigger id="home-module-add-type" size="sm" aria-label="模块类型">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {TYPE_OPTIONS.map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <Button
          type="button"
          variant="outline"
          onClick={() =>
            setDraft((previous) => [...previous, createHomeModule(nextType)])
          }
        >
          <PlusIcon />
          添加
        </Button>
      </div>
        </CardContent>
      </Card>
    </StructuredSettingForm>
  );
}
