"use client";

import {
  ArrowDownIcon,
  ArrowLeftIcon,
  ArrowUpIcon,
  ImageIcon,
  PlusIcon,
  SearchIcon,
  Trash2Icon,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import * as React from "react";

import { useToast } from "@/components/feedback/toast";
import { usePickerBridge } from "@/components/media/use-picker";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  fetchArticleColumn,
  saveArticleColumn,
  searchArticleColumnCandidates,
} from "@/lib/actions/article-columns";
import type { ArticleColumnEditorDetail } from "@/lib/validation/article-columns";

type ColumnOffer = {
  id: string;
  durationDays: number | null;
  amountMinor: number;
  currency: string;
  enabled: boolean;
};

export function ArticleColumnEditor({
  initial,
  embedded = false,
  onSaved,
}: {
  initial: ArticleColumnEditorDetail | null;
  initialOffers: ColumnOffer[];
  embedded?: boolean;
  onSaved?: () => void;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const picker = usePickerBridge();

  const [columnId, setColumnId] = React.useState<string | null>(
    initial?.id ?? null,
  );
  const [revision, setRevision] = React.useState<number>(initial?.revision ?? 1);
  const [title, setTitle] = React.useState(initial?.title ?? "");
  const [slug, setSlug] = React.useState(initial?.slug ?? "");
  const [description, setDescription] = React.useState(
    initial?.description ?? "",
  );
  const [coverUrl, setCoverUrl] = React.useState<string | null>(
    initial?.coverUrl ?? null,
  );
  const [status, setStatus] = React.useState<"draft" | "published">(
    initial?.status ?? "draft",
  );
  const [articles, setArticles] = React.useState(initial?.articles ?? []);
  const [saving, setSaving] = React.useState(false);
  const [staleConflict, setStaleConflict] = React.useState(false);

  const [query, setQuery] = React.useState("");
  const [searching, setSearching] = React.useState(false);
  const [candidates, setCandidates] = React.useState<
    ArticleColumnEditorDetail["articles"]
  >([]);

  async function handlePickCover() {
    const picked = await picker.pickImage();
    if (picked) setCoverUrl(picked.url);
  }

  async function handleSearch() {
    const trimmed = query.trim();
    if (!trimmed || searching) return;
    setSearching(true);
    try {
      const res = await searchArticleColumnCandidates({ matching: trimmed });
      if (!res.ok) {
        toast({ title: "搜索失败", description: res.message, variant: "error" });
        return;
      }
      setCandidates(res.data);
    } finally {
      setSearching(false);
    }
  }

  function addArticle(item: ArticleColumnEditorDetail["articles"][number]) {
    if (articles.some((a) => a.id === item.id)) return;
    setArticles((prev) => [...prev, item]);
  }

  function moveArticle(index: number, delta: -1 | 1) {
    const target = index + delta;
    if (target < 0 || target >= articles.length) return;
    setArticles((prev) => {
      const next = [...prev];
      const [moved] = next.splice(index, 1);
      if (moved) next.splice(target, 0, moved);
      return next;
    });
  }

  function removeArticle(id: string) {
    setArticles((prev) => prev.filter((item) => item.id !== id));
  }

  async function handleReloadLatest() {
    if (!columnId) return;
    const res = await fetchArticleColumn({ for: columnId });
    if (!res.ok) {
      toast({ title: "读取失败", description: res.message, variant: "error" });
      return;
    }
    setRevision(res.data.revision);
    setTitle(res.data.title);
    setSlug(res.data.slug);
    setDescription(res.data.description);
    setCoverUrl(res.data.coverUrl);
    setStatus(res.data.status);
    setArticles(res.data.articles);
    setStaleConflict(false);
    toast({ title: "已重新读取最新版本", variant: "success" });
  }

  async function handleSave(nextStatus: "draft" | "published") {
    if (saving) return;
    setSaving(true);
    setStaleConflict(false);
    try {
      const base = {
        title: title.trim(),
        slug: slug.trim(),
        description: description.trim(),
        coverUrl: coverUrl?.trim() ? coverUrl.trim() : null,
        status: nextStatus,
        articleIds: articles.map((a) => a.id),
      };
      const payload = columnId ? { ...base, id: columnId, revision } : base;
      const res = await saveArticleColumn({ with: payload });
      if (!res.ok) {
        if (res.message.includes("版本") || res.message.includes("过期")) {
          setStaleConflict(true);
        }
        toast({ title: "保存失败", description: res.message, variant: "error" });
        return;
      }

      setStatus(nextStatus);
      setRevision(res.data.revision);
      if (!columnId) {
        setColumnId(res.data.id);
        if (!embedded) {
          router.replace(`/dashboard/articles/columns/${res.data.id}`);
        }
      }
      onSaved?.();
      toast({
        title: nextStatus === "published" ? "专栏已保存并发布" : "专栏草稿已保存",
        variant: "success",
      });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="mx-auto w-full max-w-5xl space-y-6">
      {picker.element}

      {embedded ? (
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/60 pb-4">
          <p className="text-xs text-muted-foreground">
            当前状态：{status === "published" ? "已发布" : "草稿"}
            {columnId ? ` · 版本 #${revision}` : ""}
          </p>
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={saving}
              onClick={() => handleSave("draft")}
            >
              保存为草稿
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={saving}
              onClick={() => handleSave("published")}
            >
              {saving ? "保存中……" : "保存并发布"}
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <Button
              nativeButton={false}
              render={<Link href="/dashboard/articles/columns" />}
              variant="secondary"
              size="sm"
            >
              <ArrowLeftIcon className="size-4" aria-hidden />
              返回列表
            </Button>
            <div>
              <h1 className="text-xl font-medium">
                {columnId ? "编辑专栏" : "新建专栏"}
              </h1>
              <p className="text-xs text-muted-foreground">
                当前状态：{status === "published" ? "已发布" : "草稿"}
                {columnId ? ` · 版本 #${revision}` : ""}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={saving}
              onClick={() => handleSave("draft")}
            >
              保存为草稿
            </Button>
            <Button
              type="button"
              disabled={saving}
              onClick={() => handleSave("published")}
            >
              {saving ? "保存中……" : "保存并发布"}
            </Button>
          </div>
        </div>
      )}

      {staleConflict && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-warning/40 bg-warning/10 px-4 py-3 text-sm text-warning">
          <span>该专栏已被其他会话更新，本地输入已保留。</span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={handleReloadLatest}
          >
            重新读取最新版本
          </Button>
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-12 lg:items-start">
        <div className="space-y-6 lg:col-span-6">
          <section className="space-y-4 rounded-xl border border-border bg-card p-5">
            <h2 className="text-sm font-medium">基本信息</h2>

            <div className="space-y-1.5">
              <label htmlFor="col-title" className="block text-xs font-medium">
                专栏名称
              </label>
              <Input
                id="col-title"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                maxLength={120}
                placeholder="系统架构手记"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="col-slug" className="block text-xs font-medium">
                专栏地址（slug）
              </label>
              <Input
                id="col-slug"
                value={slug}
                onChange={(e) => setSlug(e.target.value)}
                maxLength={80}
                placeholder="system-architecture"
                className="font-mono"
              />
              <p className="text-xs text-muted-foreground">
                公开地址：/columns/{slug || "example"}
              </p>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="col-desc" className="block text-xs font-medium">
                专栏简介
              </label>
              <textarea
                id="col-desc"
                rows={3}
                maxLength={2000}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="简述专栏主题与覆盖内容"
                className="w-full rounded-lg border border-input bg-transparent px-3 py-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
              />
            </div>

            <div className="space-y-1.5">
              <span className="block text-xs font-medium">专栏封面</span>
              <div className="flex items-center gap-3 rounded-lg border border-border bg-muted/30 p-3">
                {coverUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element -- 封面由通用图片选择器选取
                  <img
                    src={coverUrl}
                    alt=""
                    className="h-12 w-18 shrink-0 rounded-md border border-border object-cover"
                  />
                ) : (
                  <span className="inline-flex h-12 w-18 shrink-0 items-center justify-center rounded-md border border-border bg-muted text-muted-foreground">
                    <ImageIcon className="size-5" aria-hidden />
                  </span>
                )}
                <div className="min-w-0 flex-1">
                  <p className="truncate text-xs text-foreground">
                    {coverUrl ? coverUrl : "未选择封面图片"}
                  </p>
                  <p className="mt-0.5 text-[11px] text-muted-foreground">
                    使用站点通用图片选择器挑选或上传图片。
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={handlePickCover}
                  >
                    选择图片
                  </Button>
                  {coverUrl && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => setCoverUrl(null)}
                    >
                      移除
                    </Button>
                  )}
                </div>
              </div>
            </div>
          </section>

        </div>

        {/* Right: Article Ordering */}
        <section className="space-y-4 rounded-xl border border-border bg-card p-5 lg:col-span-6">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-medium">
              文章编排（{articles.length} 篇）
            </h2>
            <span className="text-xs text-muted-foreground">
              保存时整体提交顺序
            </span>
          </div>

          <div className="flex gap-2">
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  void handleSearch();
                }
              }}
              placeholder="输入文章标题关键词搜索"
            />
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={searching}
              onClick={handleSearch}
            >
              <SearchIcon className="size-4" aria-hidden />
              搜索
            </Button>
          </div>

          {candidates.length > 0 && (
            <div className="space-y-1.5 rounded-lg bg-muted/40 p-2.5">
              {candidates.map((item) => {
                const added = articles.some((a) => a.id === item.id);
                return (
                  <div
                    key={item.id}
                    className="flex items-center justify-between gap-2 rounded-md border border-border bg-card px-3 py-2 text-xs"
                  >
                    <div className="min-w-0 flex-1">
                      <span className="truncate font-medium text-foreground">
                        {item.title}
                      </span>
                      {item.status !== "published" && (
                        <span className="ml-2 text-warning">草稿</span>
                      )}
                    </div>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={added}
                      onClick={() => addArticle(item)}
                    >
                      {added ? "已加入" : "加入"}
                    </Button>
                  </div>
                );
              })}
            </div>
          )}

          {articles.length === 0 ? (
            <div className="rounded-lg bg-muted/40 px-4 py-8 text-center text-xs text-muted-foreground">
              暂无关联文章。通过上方搜索框查找并加入专栏。
            </div>
          ) : (
            <div className="divide-y divide-border rounded-lg border border-border">
              {articles.map((item, idx) => (
                <div
                  key={item.id}
                  className="flex items-center justify-between gap-2 px-3 py-2.5 text-sm"
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <span className="inline-flex size-6 shrink-0 items-center justify-center rounded bg-muted text-xs font-medium text-muted-foreground tabular-nums">
                      {idx + 1}
                    </span>
                    <span className="truncate font-medium text-foreground">
                      {item.title}
                    </span>
                    {item.status !== "published" && (
                      <span className="shrink-0 text-xs text-warning">
                        草稿
                      </span>
                    )}
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      aria-label={`上移「${item.title}」`}
                      disabled={idx === 0}
                      onClick={() => moveArticle(idx, -1)}
                    >
                      <ArrowUpIcon className="size-3.5" />
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      aria-label={`下移「${item.title}」`}
                      disabled={idx === articles.length - 1}
                      onClick={() => moveArticle(idx, 1)}
                    >
                      <ArrowDownIcon className="size-3.5" />
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      aria-label={`移除「${item.title}」`}
                      onClick={() => removeArticle(item.id)}
                    >
                      <Trash2Icon className="size-3.5" />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}

          <p className="text-xs text-muted-foreground">
            草稿文章仅在后台编排中可见，前台专栏详情页仅展示已发布文章。
          </p>
        </section>
      </div>
    </div>
  );
}
