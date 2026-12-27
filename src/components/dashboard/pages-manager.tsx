"use client";

import { ListActionHeading, ListRow, ListRowMenu, ListStatus, ListSurface, ListTable } from "@/components/dashboard/content-list";
import { contentListSearch, contentListToolbar } from "@/components/dashboard/content-list-styles";
import {
  ExternalLinkIcon,
  PencilIcon,
  PlusIcon,
  SearchIcon,
  SendIcon,
  Trash2Icon,
  UndoIcon,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import * as React from "react";

import { useModal } from "@/components/feedback/modal";
import { useToast } from "@/components/feedback/toast";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { SegmentedPicker } from "@/components/ui/segmented-picker";
import {
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  deletePage,
  fetchPages,
  setPageStatus,
} from "@/lib/actions/pages";
import type { PageStatus, PageSummary } from "@/lib/services/pages";

/**
 * 模板清单（列表与编辑器共用）。`available` 为假表示模板当前不可用：
 * App 已关闭、未注册或 YAML 不合法，已引用该模板的页面照常列出并标注。
 */
export type PageTemplateChoice = {
  id: string;
  label: string;
  available: boolean;
};

/** 一行的展示形状。时间在服务端格式化，客户端不重复处理时区。 */
export type PageRow = PageSummary & {
  updatedLabel: string;
  publishedLabel: string | null;
};

const STATUS_LABEL: Record<PageStatus, string> = {
  published: "已发布",
  draft: "草稿",
};

const STATUS_FILTERS = [
  { id: "all", label: "全部" },
  { id: "published", label: "已发布" },
  { id: "draft", label: "草稿" },
] as const;

type StatusFilter = (typeof STATUS_FILTERS)[number]["id"];

function rowsFromServer(summaries: readonly PageSummary[], labels: Map<string, string>): PageRow[] {
  return summaries.map((summary) => ({
    ...summary,
    updatedLabel: labels.get(summary.id) ?? "",
    publishedLabel: summary.publishedAt ? (labels.get(`${summary.id}-published`) ?? null) : null,
  }));
}

/** 模板列：未注册与不可用分别标注，都不隐藏（页面可能正引用该模板）。 */
function TemplateLabel({
  templateId,
  templates,
}: {
  templateId: string;
  templates: Map<string, PageTemplateChoice>;
}) {
  const template = templates.get(templateId);

  if (!template) {
    return <span className="text-destructive">{templateId}（未注册）</span>;
  }

  if (!template.available) {
    return <span className="text-destructive">{template.label}（不可用）</span>;
  }

  return template.label;
}

/**
 * 页面列表。
 *
 * 筛选、搜索与分页都经已登记的 `fetchPages` 读取；首屏数据由服务端页面取好传入，
 * 避免打开列表时多一次请求。增删改分别走 `createPage` 之外的三条已登记动作，操作
 * 完成后重新读取当前筛选条件下的数据。
 */
export function PagesManager({
  initialItems,
  initialCursor,
  initialLabels,
  templates,
}: {
  initialItems: PageSummary[];
  initialCursor: string | null;
  /** 服务端格式化好的时间文字，键为页面 id；发布时间的键后缀为 `-published`。 */
  initialLabels: Record<string, string>;
  /** 模板名称与可用性，与编辑器共用同一份清单。 */
  templates: PageTemplateChoice[];
}) {
  const router = useRouter();
  const toast = useToast();
  const modal = useModal();

  const templateById = React.useMemo(
    () => new Map(templates.map((template) => [template.id, template])),
    [templates],
  );

  const [items, setItems] = React.useState<PageRow[]>(() =>
    rowsFromServer(initialItems, new Map(Object.entries(initialLabels))),
  );
  const [cursor, setCursor] = React.useState<string | null>(initialCursor);
  const [status, setStatus] = React.useState<StatusFilter>("all");
  const [keyword, setKeyword] = React.useState("");
  const [searching, setSearching] = React.useState(false);
  const [loadingMore, setLoadingMore] = React.useState(false);
  const [busyId, setBusyId] = React.useState<string | null>(null);

  const reload = React.useCallback(
    async (nextStatus: StatusFilter, nextKeyword: string) => {
      setSearching(true);
      try {
        const result = await fetchPages({
          in: {
            scope: "dashboard",
            status:
              nextStatus === "all"
                ? undefined
                : (nextStatus as Exclude<StatusFilter, "all">),
          },
          matching: nextKeyword.trim() === "" ? undefined : nextKeyword.trim(),
          limit: 20,
        });

        if (!result.ok) {
          toast.error("读取失败", result.message);
          return;
        }

        setItems(
          result.data.items.map((summary) => ({
            ...summary,
            updatedLabel: new Date(summary.updatedAt).toLocaleString("zh-CN"),
            publishedLabel: summary.publishedAt
              ? new Date(summary.publishedAt).toLocaleString("zh-CN")
              : null,
          })),
        );
        setCursor(result.data.nextCursor);
      } finally {
        setSearching(false);
      }
    },
    [toast],
  );

  async function loadMore() {
    if (cursor === null || loadingMore) return;

    setLoadingMore(true);
    try {
      const result = await fetchPages({
        in: {
          scope: "dashboard",
          status:
            status === "all" ? undefined : (status as Exclude<StatusFilter, "all">),
        },
        matching: keyword.trim() === "" ? undefined : keyword.trim(),
        limit: 20,
        cursor,
      });

      if (!result.ok) {
        toast.error("读取失败", result.message);
        return;
      }

      setItems((previous) => [
        ...previous,
        ...result.data.items.map((summary) => ({
          ...summary,
          updatedLabel: new Date(summary.updatedAt).toLocaleString("zh-CN"),
          publishedLabel: summary.publishedAt
            ? new Date(summary.publishedAt).toLocaleString("zh-CN")
            : null,
        })),
      ]);
      setCursor(result.data.nextCursor);
    } finally {
      setLoadingMore(false);
    }
  }

  async function toggleStatus(row: PageRow) {
    const publishing = row.status !== "published";

    setBusyId(row.id);
    try {
      const result = await setPageStatus({
        for: row.id,
        to: publishing ? "published" : "draft",
      });

      if (!result.ok) {
        toast.error("操作失败", result.message);
        return;
      }

      toast.success(publishing ? "已发布" : "已撤回为草稿");
      await reload(status, keyword);
      router.refresh();
    } finally {
      setBusyId(null);
    }
  }

  async function remove(row: PageRow) {
    const confirmed = await modal.confirm({
      size: "sm",
      variant: "warning",
      title: "删除页面？",
      description: "删除后页面地址不再可访问，操作不可撤销。",
      content: <p className="text-muted-foreground">{row.title}</p>,
      primaryLabel: "永久删除",
      cancelLabel: "取消",
    });

    if (!confirmed) return;

    setBusyId(row.id);
    try {
      const result = await deletePage({ for: row.id });

      if (!result.ok) {
        toast.error("删除失败", result.message);
        return;
      }

      toast.success("已删除");
      await reload(status, keyword);
      router.refresh();
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="space-y-4">
      <div className={contentListToolbar}>
        <SegmentedPicker
          value={status}
          ariaLabel="页面状态"
          options={STATUS_FILTERS.map((filter) => ({
            value: filter.id,
            label: filter.label,
          }))}
          onChange={(next) => {
            setStatus(next);
            void reload(next, keyword);
          }}
        />

        <Button
          nativeButton={false}
          size="sm"
          render={
            <Link href="/dashboard/pages/new">
              <PlusIcon data-icon="inline-start" />
              新建页面
            </Link>
          }
        />
        <form
          className={contentListSearch}
          onSubmit={(event) => {
            event.preventDefault();
            void reload(status, keyword);
          }}
        >
          <Input
            name="q"
            value={keyword}
            onChange={(event) => setKeyword(event.target.value)}
            placeholder="搜索标题或地址"
            aria-label="搜索页面"
            className="h-8 w-52"
          />
          <Button type="submit" size="sm" variant="outline" disabled={searching}>
            <SearchIcon data-icon="inline-start" />
            搜索
          </Button>
        </form>
      </div>

      {items.length === 0 ? (
        <Card className="border-dashed bg-card">
          <p className="py-16 text-center text-sm text-muted-foreground">
            {searching ? "正在读取。" : "无符合条件的页面。"}
          </p>
        </Card>
      ) : (
        <ListSurface>
          <ListTable>
            <TableHeader>
              <TableRow>
                <TableHead>标题</TableHead>
                <TableHead className="w-40">地址</TableHead>
                <TableHead className="w-24">模板</TableHead>
                <TableHead className="w-24">状态</TableHead>
                <TableHead className="w-44">更新时间</TableHead>
                <ListActionHeading />
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.map((row) => (
                <ListRow key={row.id}>
                  <TableCell className="max-w-0">
                    <Link
                      href={`/dashboard/pages/${row.id}`}
                      className="block truncate font-medium hover:underline"
                    >
                      {row.title}
                    </Link>
                    {row.excerpt ? (
                      <p className="mt-0.5 truncate text-xs text-muted-foreground">
                        {row.excerpt}
                      </p>
                    ) : null}
                  </TableCell>
                  <TableCell className="font-mono text-xs text-muted-foreground">
                    {row.isHomepage ? (
                      <span className="inline-flex items-center gap-1.5">
                        <span>/</span>
                        <Badge variant="outline" className="font-sans text-[10px]">
                          首页
                        </Badge>
                      </span>
                    ) : (
                      `/${row.slug}`
                    )}
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground">
                    <TemplateLabel
                      templateId={row.templateId}
                      templates={templateById}
                    />
                  </TableCell>
                  <TableCell>
                    <ListStatus tone={row.status === "published" ? "success" : "secondary"}>
                      {STATUS_LABEL[row.status]}
                    </ListStatus>
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground">
                    {row.updatedLabel}
                  </TableCell>
                  <TableCell>
                      <ListRowMenu label={`《${row.title}》的操作`} disabled={busyId === row.id}>
                        <DropdownMenuItem
                          render={
                            <Link href={`/dashboard/pages/${row.id}`}>
                              <PencilIcon className="size-4" />
                              编辑
                            </Link>
                          }
                        />
                        {row.status === "published" ? (
                          <DropdownMenuItem
                            render={
                              <a
                                href={row.isHomepage ? "/" : `/${row.slug}`}
                                target="_blank"
                                rel="noreferrer"
                              >
                                <ExternalLinkIcon className="size-4" />
                                {row.isHomepage ? "查看首页" : "查看页面"}
                              </a>
                            }
                          />
                        ) : null}
                        <DropdownMenuItem
                          disabled={Boolean(row.isHomepage) && row.status === "published"}
                          onClick={() => void toggleStatus(row)}
                        >
                          {row.status === "published" ? (
                            <>
                              <UndoIcon className="size-4" />
                              {row.isHomepage ? "首页不可撤回" : "撤回为草稿"}
                            </>
                          ) : (
                            <>
                              <SendIcon className="size-4" />
                              发布
                            </>
                          )}
                        </DropdownMenuItem>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem
                          variant="destructive"
                          disabled={Boolean(row.isHomepage)}
                          onClick={() => void remove(row)}
                        >
                          <Trash2Icon className="size-4" />
                          {row.isHomepage ? "首页不可删除" : "删除"}
                        </DropdownMenuItem>
                      </ListRowMenu>
                    </TableCell>
                </ListRow>
              ))}
            </TableBody>
          </ListTable>
        </ListSurface>
      )}

      {cursor !== null ? (
        <div className="flex justify-center">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={loadingMore}
            onClick={() => void loadMore()}
          >
            {loadingMore ? "正在读取" : "加载更多"}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
