"use client";

import { ExternalLinkIcon, LayoutGridIcon, SparklesIcon } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import * as React from "react";

import { useToast } from "@/components/feedback/toast";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import {
  SegmentedPicker,
  type SegmentedOption,
} from "@/components/ui/segmented-picker";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  createHomepageFromClassic,
} from "@/lib/actions/homepage";
import type { HomepageConfig, HomepageMode } from "@/lib/settings/homepage";

export type EligibleHomepageOption = {
  id: string;
  title: string;
  slug: string;
  templateId: string;
  isHomepage: boolean;
};

const MODE_OPTIONS: readonly SegmentedOption<HomepageMode>[] = [
  { value: "classic", label: "经典模式" },
  { value: "page", label: "选择页面" },
];

/**
 * 后台「外观 / 首页设计」顶部的首页模式切换器。
 *
 * 在「经典模式」与「选择页面」间切换；支持选择可设为首页的已发布页面、处理释放
 * 旧首页路径冲突的 warning toast，并提供「从当前经典首页一键生成块页面」入口。
 */
export function HomepageModeEditor({
  initialConfig,
  eligiblePages,
  onModeChange,
}: {
  initialConfig: HomepageConfig;
  eligiblePages: readonly EligibleHomepageOption[];
  onModeChange?: (mode: HomepageMode) => void;
}) {
  const router = useRouter();
  const toast = useToast();

  const [mode, setMode] = React.useState<HomepageMode>(initialConfig.mode);
  const [pageId, setPageId] = React.useState<string>(
    initialConfig.pageId ?? "",
  );
  const [cloning, setCloning] = React.useState(false);

  const selectedPage = eligiblePages.find((p) => p.id === pageId) ?? null;

  const dirty =
    mode !== initialConfig.mode ||
    (mode === "page" ? (pageId || null) !== initialConfig.pageId : false);

  function handleModeChange(next: HomepageMode): void {
    setMode(next);
    onModeChange?.(next);
  }

  async function handleCloneClassic(): Promise<void> {
    setCloning(true);
    try {
      const result = await createHomepageFromClassic({ with: {} });
      if (!result.ok) {
        toast.error("生成失败", result.message);
        return;
      }

      toast.success(
        "已生成块页面草稿",
        `已按当前经典首页创建「${result.data.title}」，即将前往编辑。`,
      );
      router.push(`/dashboard/pages/${result.data.id}`);
    } catch {
      toast.error("生成失败", "网络异常，请重试。");
    } finally {
      setCloning(false);
    }
  }

  return (
    <div className="space-y-5">
      <div className="space-y-2 border-b border-border pb-5">
        <div className="w-full sm:max-w-xs">
          <SegmentedPicker
            value={mode}
            onChange={handleModeChange}
            options={MODE_OPTIONS}
            ariaLabel="首页模式"
            fullWidth
          />
        </div>
        <p className="text-xs text-muted-foreground">
          {mode === "classic"
            ? "经典模式使用下方配置的首页屏幕、站长名片与多功能区。"
            : "选择页面模式以指定已发布页面作为根路径 /；选定后该页原路径将锁定并释放给其它页面。"}
        </p>
      </div>

      {mode === "page" ? (
        <div className="space-y-4 rounded-xl border border-border/70 bg-white p-4 dark:bg-card">
          <FormField
            id="homepage-page-select"
            label="首页页面"
            width={eligiblePages.length ? "compact" : "fill"}
            description="仅列出已发布且模板允许设为首页的页面。"
          >
            {eligiblePages.length === 0 ? (
              <p className="rounded-lg border border-dashed border-border/70 px-3 py-4 text-xs text-muted-foreground">
                暂无可设为首页的已发布页面。请先创建并发布一份「块页面」或使用下方按钮一键生成。
              </p>
            ) : (
              <Select
                value={pageId}
                items={eligiblePages.map((page) => ({
                  value: page.id,
                  label: `${page.title}（/${page.slug}${page.isHomepage ? " · 当前首页" : ""}）`,
                }))}
                onValueChange={(next) => setPageId(next ?? "")}
              >
                <SelectTrigger id="homepage-page-select" className="w-full" aria-describedby="homepage-page-select-description">
                  <SelectValue placeholder="选择一个已发布页面…" />
                </SelectTrigger>
                <SelectContent>
                  {eligiblePages.map((page) => (
                    <SelectItem key={page.id} value={page.id}>
                      {page.title}（/{page.slug}
                      {page.isHomepage ? " · 当前首页" : ""}）
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </FormField>

          {selectedPage ? (
            <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              <LayoutGridIcon className="size-3.5" aria-hidden />
              <span>当前选择：{selectedPage.title}</span>
              <Link
                href={`/dashboard/pages/${selectedPage.id}`}
                className="inline-flex items-center gap-1 text-foreground underline underline-offset-4 hover:opacity-80"
              >
                编辑此页面
                <ExternalLinkIcon className="size-3" aria-hidden />
              </Link>
            </div>
          ) : null}

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border/60 pt-3">
            <p className="text-xs text-muted-foreground">
              希望基于现有经典首页微调？可一键复制为新的块页面草稿。
            </p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={cloning}
              onClick={handleCloneClassic}
            >
              <SparklesIcon className="size-3.5" aria-hidden />
              {cloning ? "正在生成…" : "从经典首页一键生成块页面"}
            </Button>
          </div>
        </div>
      ) : null}

      <input type="hidden" name="homepage.mode" value={mode} disabled={!dirty} />
      <input type="hidden" name="homepage.pageId" value={pageId} disabled={!dirty} />
    </div>
  );
}
