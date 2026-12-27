"use client";

import {
  BookOpenIcon,
  ChevronDownIcon,
  CircleAlertIcon,
  CircleCheckIcon,
  ClipboardPasteIcon,
  FileJsonIcon,
  FileUpIcon,
  FilmIcon,
  Gamepad2Icon,
  Loader2Icon,
  RefreshCwIcon,
  TvIcon,
  UploadIcon,
  XIcon,
} from "lucide-react";
import * as React from "react";

import { useToast } from "@/components/feedback/toast";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { SegmentedPicker } from "@/components/ui/segmented-picker";
import { Textarea } from "@/components/ui/textarea";
import {
  exportRomanceData,
  importRomanceData,
} from "@/lib/actions/romance";
import { cn } from "@/lib/utils";
import {
  ROMANCE_KIND_LABELS,
  ROMANCE_KIND_ORDER,
  type RomanceKind,
} from "@/components/site/romance-model";

type ImportError = { index: number; field?: string; message: string };

type ImportStats = {
  imported: number;
  skipped: number;
  errors: ImportError[];
};

type ExportResult = {
  fileName: string;
  scopeLabel: string;
  count: number;
  time: string;
};

const KIND_ICONS: Record<RomanceKind, React.ReactNode> = {
  movie: <FilmIcon aria-hidden className="size-4" />,
  novel: <BookOpenIcon aria-hidden className="size-4" />,
  anime: <TvIcon aria-hidden className="size-4" />,
  game: <Gamepad2Icon aria-hidden className="size-4" />,
};

const KIND_OPTIONS = ROMANCE_KIND_ORDER.map((kind) => ({
  value: kind,
  label: ROMANCE_KIND_LABELS[kind],
  icon: KIND_ICONS[kind],
}));

const MODE_OPTIONS = [
  {
    value: "file" as const,
    label: "上传文件",
    icon: <FileUpIcon aria-hidden className="size-4" />,
  },
  {
    value: "paste" as const,
    label: "粘贴 JSON",
    icon: <ClipboardPasteIcon aria-hidden className="size-4" />,
  },
];

const PASTE_PLACEHOLDER = `{
  "星际穿越": {
    "status": "看过",
    "img": "https://example.com/portrait.jpg",
    "bg": { "isOn": true, "url": "https://example.com/landscape.jpg" },
    "Des": "一句简介。"
  }
}`;

const LIMIT_BYTES = 2_000_000;
const LIMIT_ROWS = 2000;

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function downloadJson(name: string, data: unknown) {
  const blob = new Blob([JSON.stringify(data, null, 2)], {
    type: "application/json",
  });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = name;
  anchor.click();
  URL.revokeObjectURL(url);
}

/**
 * 浪漫绮绘的数据页。
 *
 * 类型切换、导出、导入各自成卡；导出结果与导入统计就地呈现。导入支持拖拽上传与
 * 粘贴二选一，结果给出导入、跳过与逐条错误，错误明细可展开。
 */
export function RomanceDataPanel() {
  const toast = useToast();
  const [kind, setKind] = React.useState<RomanceKind>("movie");
  const [mode, setMode] = React.useState<"file" | "paste">("file");
  const [file, setFile] = React.useState<File | null>(null);
  const [pickError, setPickError] = React.useState<string | null>(null);
  const [dragging, setDragging] = React.useState(false);
  const [paste, setPaste] = React.useState("");
  const [importing, setImporting] = React.useState(false);
  const [exporting, setExporting] = React.useState<"current" | "all" | null>(
    null,
  );
  const [stats, setStats] = React.useState<ImportStats | null>(null);
  const [lastExport, setLastExport] = React.useState<ExportResult | null>(null);
  const fileInput = React.useRef<HTMLInputElement | null>(null);

  const kindLabel = ROMANCE_KIND_LABELS[kind];
  const hasSource = mode === "file" ? file !== null : paste.trim() !== "";

  function resetPick() {
    setFile(null);
    setPickError(null);
    if (fileInput.current !== null) fileInput.current.value = "";
  }

  function acceptFile(next: File | null) {
    if (next === null) return;

    if (next.size > LIMIT_BYTES) {
      setPickError("文件超过 2MB，换一个小一些的文件。");
      setFile(null);
      return;
    }

    if (!next.name.toLowerCase().endsWith(".json")) {
      setPickError("只接受 .json 文件。");
      setFile(null);
      return;
    }

    setPickError(null);
    setFile(next);
  }

  async function handleExport(scope: "current" | "all") {
    if (exporting !== null) return;

    setExporting(scope);

    try {
      const result = await exportRomanceData({
        in:
          scope === "all"
            ? { scope: "dashboard" }
            : { scope: "dashboard", kind },
      });

      if (!result.ok) {
        toast.error("导出失败", result.message);
        return;
      }

      const payload = result.data;
      const count = Object.values(payload).reduce(
        (total, record) =>
          total + (record === undefined ? 0 : Object.keys(record).length),
        0,
      );
      const fileName =
        scope === "all" ? "romance-media-log.json" : `romance-${kind}.json`;

      downloadJson(fileName, payload);
      setLastExport({
        fileName,
        scopeLabel: scope === "all" ? "全部类型" : kindLabel,
        count,
        time: new Date().toLocaleTimeString("zh-CN", {
          hour: "2-digit",
          minute: "2-digit",
        }),
      });
      toast.success("导出完成，文件已开始下载。");
    } finally {
      setExporting(null);
    }
  }

  async function handleImport() {
    if (importing) return;

    if (mode === "file" && file === null) {
      toast.error("先选择一个 JSON 文件。");
      return;
    }

    if (mode === "paste" && paste.trim() === "") {
      toast.error("先粘贴 JSON 内容。");
      return;
    }

    setImporting(true);
    setStats(null);

    try {
      const payloadText =
        mode === "file" && file !== null ? await file.text() : paste.trim();

      const result = await importRomanceData({
        in: "dashboard",
        with: { kind, payload: payloadText },
      });

      if (!result.ok) {
        toast.error("导入失败", result.message);
        return;
      }

      setStats(result.data);
      if (result.data.errors.length === 0) {
        toast.success(
          `导入完成：${result.data.imported} 条，跳过 ${result.data.skipped} 条。`,
        );
      } else {
        toast.warning(
          `导入完成：${result.data.imported} 条成功，${result.data.errors.length} 条失败。`,
        );
      }
    } finally {
      setImporting(false);
    }
  }

  return (
    <div className="space-y-8">
      <div className="space-y-3">
        <p className="text-sm font-medium">数据类型</p>
        <SegmentedPicker
          value={kind}
          onChange={(next) => {
            setKind(next);
            setStats(null);
          }}
          options={KIND_OPTIONS}
          ariaLabel="数据类型"
          minSegmentWidth="5.5rem"
          /*
            四档各带图标，窄屏按等分压缩会把标签截成省略号；改为按内容取宽、容器
            横向滚动，标签完整显示，规则与评论状态筛选一致。
          */
          scrollable
          className="max-sm:w-full"
        />
      </div>

      <Card>
        <CardHeader>
          <CardTitle>导出</CardTitle>
          <CardDescription>
            导出为 betaDevuki media-log 结构，对象键为标题。竖版海报进入 img，横版进入 bg。
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              onClick={() => void handleExport("current")}
              disabled={exporting !== null}
            >
              {exporting === "current" ? (
                <Loader2Icon
                  aria-hidden
                  className="animate-spin"
                  data-icon="inline-start"
                />
              ) : (
                <FileJsonIcon aria-hidden data-icon="inline-start" />
              )}
              导出{kindLabel} JSON
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => void handleExport("all")}
              disabled={exporting !== null}
            >
              {exporting === "all" ? (
                <Loader2Icon
                  aria-hidden
                  className="animate-spin"
                  data-icon="inline-start"
                />
              ) : (
                <UploadIcon aria-hidden data-icon="inline-start" />
              )}
              全部导出
            </Button>
          </div>

          {lastExport === null ? null : (
            <div className="flex flex-wrap items-center gap-2 rounded-lg bg-muted/40 px-3 py-2.5 text-xs text-muted-foreground">
              <CircleCheckIcon aria-hidden className="size-3.5 text-success" />
              <span className="font-medium text-foreground">
                最近导出：{lastExport.fileName}
              </span>
              <span>·</span>
              <span>
                {lastExport.scopeLabel} {lastExport.count} 条
              </span>
              <span>·</span>
              <span className="tabular-nums">{lastExport.time}</span>
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>导入</CardTitle>
          <CardDescription>
            导入写入草稿，默认未发布；成功后在收录列表逐条发布。单次不超过 2MB、
            {LIMIT_ROWS} 条。
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <SegmentedPicker
            value={mode}
            onChange={(next) => {
              setMode(next);
              setPickError(null);
            }}
            options={MODE_OPTIONS}
            ariaLabel="导入方式"
            minSegmentWidth="7rem"
            className="max-sm:w-full"
          />

          {mode === "file" ? (
            <div className="space-y-2">
              <input
                ref={fileInput}
                type="file"
                accept="application/json,.json"
                className="sr-only"
                onChange={(event) =>
                  acceptFile(event.target.files?.[0] ?? null)
                }
              />
              {file === null ? (
                <button
                  type="button"
                  onClick={() => fileInput.current?.click()}
                  onDragOver={(event) => {
                    event.preventDefault();
                    setDragging(true);
                  }}
                  onDragLeave={() => setDragging(false)}
                  onDrop={(event) => {
                    event.preventDefault();
                    setDragging(false);
                    acceptFile(event.dataTransfer.files?.[0] ?? null);
                  }}
                  className={cn(
                    "flex w-full flex-col items-center justify-center gap-2 rounded-xl border border-dashed px-4 py-10 text-center transition-colors",
                    dragging
                      ? "border-primary bg-primary/5"
                      : "border-border bg-muted/20 hover:border-primary/40 hover:bg-muted/40",
                  )}
                >
                  <span className="grid size-10 place-items-center rounded-full bg-muted">
                    <UploadIcon
                      aria-hidden
                      className="size-4 text-muted-foreground"
                    />
                  </span>
                  <span className="text-sm font-medium text-foreground">
                    拖拽 JSON 文件到这里
                  </span>
                  <span className="text-xs text-muted-foreground">
                    或点击选择文件，单个不超过 2MB
                  </span>
                </button>
              ) : (
                <div className="flex items-center gap-3 rounded-xl border border-border bg-card px-4 py-3">
                  <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-muted">
                    <FileJsonIcon
                      aria-hidden
                      className="size-4 text-muted-foreground"
                    />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{file.name}</p>
                    <p className="mt-0.5 text-xs text-muted-foreground tabular-nums">
                      {formatSize(file.size)}
                    </p>
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => fileInput.current?.click()}
                    disabled={importing}
                  >
                    <RefreshCwIcon aria-hidden data-icon="inline-start" />
                    更换
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label="移除文件"
                    onClick={resetPick}
                    disabled={importing}
                  >
                    <XIcon aria-hidden />
                  </Button>
                </div>
              )}
              {pickError === null ? null : (
                <p className="text-xs text-destructive" role="alert">
                  {pickError}
                </p>
              )}
            </div>
          ) : (
            <div className="space-y-2">
              <Textarea
                value={paste}
                onChange={(event) => setPaste(event.target.value)}
                rows={10}
                placeholder={PASTE_PLACEHOLDER}
                className="font-mono text-xs leading-relaxed"
                aria-label="粘贴 JSON"
              />
              <p className="text-xs text-muted-foreground">
                支持粘贴 betaDevuki media-log 的对象，键为标题。
              </p>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border/70 pt-4">
            <p className="text-xs text-muted-foreground">
              导入目标：{kindLabel} · 默认未发布
            </p>
            <Button
              type="button"
              onClick={() => void handleImport()}
              disabled={importing || !hasSource}
            >
              {importing ? (
                <Loader2Icon
                  aria-hidden
                  className="animate-spin"
                  data-icon="inline-start"
                />
              ) : (
                <FileUpIcon aria-hidden data-icon="inline-start" />
              )}
              导入{kindLabel}
            </Button>
          </div>

          {stats === null ? null : <ImportResult stats={stats} />}
        </CardContent>
      </Card>
    </div>
  );
}

function ImportResult({ stats }: { stats: ImportStats }) {
  const items = [
    { label: "已导入", value: stats.imported, tone: "text-foreground" },
    { label: "已跳过", value: stats.skipped, tone: "text-muted-foreground" },
    {
      label: "失败",
      value: stats.errors.length,
      tone:
        stats.errors.length > 0 ? "text-destructive" : "text-muted-foreground",
    },
  ];

  return (
    <div className="space-y-3 border-t border-border/70 pt-4">
      <div className="grid grid-cols-3 gap-2 sm:gap-3">
        {items.map((item) => (
          <div key={item.label} className="rounded-lg bg-muted/40 px-3 py-2.5">
            <p className="text-xs text-muted-foreground">{item.label}</p>
            <p
              className={cn(
                "mt-1 text-lg font-semibold tabular-nums",
                item.tone,
              )}
            >
              {item.value}
            </p>
          </div>
        ))}
      </div>

      {stats.errors.length === 0 ? (
        <p className="flex items-center gap-2 text-xs text-success">
          <CircleCheckIcon aria-hidden className="size-3.5" />
          全部导入成功，记录已在收录列表中等待发布。
        </p>
      ) : (
        <details className="group overflow-hidden rounded-lg border border-border/70">
          <summary className="flex cursor-pointer list-none items-center gap-2 px-3 py-2.5 text-xs font-medium text-destructive [&::-webkit-details-marker]:hidden">
            <CircleAlertIcon aria-hidden className="size-3.5" />
            查看 {stats.errors.length} 条失败明细
            <ChevronDownIcon
              aria-hidden
              className="ml-auto size-3.5 transition-transform group-open:rotate-180"
            />
          </summary>
          <ul className="max-h-60 space-y-1 overflow-y-auto border-t border-border/70 p-2">
            {stats.errors.map((error, index) => (
              <li
                key={`${error.index}-${index}`}
                className="rounded-md bg-muted/40 px-2.5 py-2 text-xs"
              >
                <p className="font-medium">
                  第 {error.index + 1} 条
                  {error.field === undefined ? null : (
                    <span className="ml-1.5 font-normal text-muted-foreground">
                      · {error.field}
                    </span>
                  )}
                </p>
                <p className="mt-0.5 text-muted-foreground">{error.message}</p>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
