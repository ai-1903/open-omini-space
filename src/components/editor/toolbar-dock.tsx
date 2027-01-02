"use client";

import { Dialog } from "@base-ui/react/dialog";
import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext";
import {
  BarChart3Icon,
  CheckIcon,
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  DownloadIcon,
  FileJsonIcon,
  KeyRoundIcon,
  LockIcon,
  UploadIcon,
  XIcon,
} from "lucide-react";
import * as React from "react";

import { EditorToolbar } from "@/components/editor/editor-toolbar";
import { useOptionalToast } from "@/components/feedback/toast";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { SideDrawer } from "@/components/ui/side-drawer";
import { Switch } from "@/components/ui/switch";
import {
  decryptOmidoc,
  encryptOmidoc,
  extractExternalImageUrls,
  generateOmidocSecretKey,
  isEncryptedOmidoc,
  OMIDOC_EXTENSION,
  parseOmidoc,
  replaceImageUrls,
  serializeOmidoc,
  type LexicalSerializedState,
} from "@/lib/editor/omidoc";
import { computeWordCountStats, type WordCountStats } from "@/lib/editor/word-count";
import { exportMarkdownFile, importMarkdownFile } from "@/lib/lexical/transfer";
import { cn } from "@/lib/utils";

type RibbonTab = "home" | "insert" | "tools" | "efficiency";

export type RibbonToolCategory = {
  id: string;
  label: string;
  description?: string;
  icon?: React.ReactNode;
  badge?: string | number;
  content: React.ReactNode;
};

/**
 * 编辑器 V2.0 · WPS 风格顶部通栏固定 Ribbon 工具栏。
 *
 * - 顶部通栏固定（不再悬浮跳动），含「开始」「插入」「工具（按类别独立抽屉）」「效率」入口；
 * - 顶行右侧放置主操作按钮（如发布 / 更新），左侧显示字数统计；
 * - 工具条严格单行排布，桌面端超出时左右显示平滑滚动箭头，移动端原生横向滑动。
 */
export function EditorToolbarDock({
  toolCategories,
  primaryAction,
}: {
  toolCategories?: readonly RibbonToolCategory[];
  primaryAction?: React.ReactNode;
} = {}) {
  const [editor] = useLexicalComposerContext();
  const toast = useOptionalToast();

  const hasTools = Boolean(toolCategories && toolCategories.length > 0);
  const [tab, setTab] = React.useState<RibbonTab>("home");
  const [mobileMenuOpen, setMobileMenuOpen] = React.useState(false);
  const [activeToolId, setActiveToolId] = React.useState<string | null>(null);
  const activeTool = React.useMemo(
    () => (activeToolId && toolCategories ? toolCategories.find((item) => item.id === activeToolId) ?? null : null),
    [activeToolId, toolCategories],
  );
  const scrollRef = React.useRef<HTMLDivElement | null>(null);
  const [canScrollLeft, setCanScrollLeft] = React.useState(false);
  const [canScrollRight, setCanScrollRight] = React.useState(false);

  // Word count stats
  const [wordStats, setWordStats] = React.useState<WordCountStats>(() =>
    computeWordCountStats(""),
  );

  // Export .omidoc modal state
  const [exportOpen, setExportOpen] = React.useState(false);
  const [exportEncrypted, setExportEncrypted] = React.useState(false);
  const [exportUsername, setExportUsername] = React.useState("");
  const [exportSecretKey, setExportSecretKey] = React.useState("");
  const [exporting, setExporting] = React.useState(false);

  // Import encrypted .omidoc modal state
  const [pendingEncryptedRaw, setPendingEncryptedRaw] = React.useState<string | null>(null);
  const [importUsername, setImportUsername] = React.useState("");
  const [importSecretKey, setImportSecretKey] = React.useState("");
  const [decrypting, setDecrypting] = React.useState(false);

  // Localize external images modal state
  const [pendingImportDoc, setPendingImportDoc] = React.useState<{
    content: LexicalSerializedState;
    externalUrls: string[];
  } | null>(null);
  const [localizing, setLocalizing] = React.useState(false);

  const fileInputRef = React.useRef<HTMLInputElement | null>(null);

  const updateScrollArrows = React.useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    setCanScrollLeft(el.scrollLeft > 2);
    setCanScrollRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 2);
  }, []);

  React.useEffect(() => {
    updateScrollArrows();
    const el = scrollRef.current;
    if (!el) return;
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(updateScrollArrows) : null;
    ro?.observe(el);
    window.addEventListener("resize", updateScrollArrows, { passive: true });
    return () => {
      ro?.disconnect();
      window.removeEventListener("resize", updateScrollArrows);
    };
  }, [tab, updateScrollArrows]);

  const refreshWordCount = React.useCallback(() => {
    const json = editor.getEditorState().toJSON();
    setWordStats(computeWordCountStats(json));
  }, [editor]);

  React.useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (active) refreshWordCount();
    });
    const unregister = editor.registerUpdateListener(() => {
      refreshWordCount();
    });
    return () => {
      active = false;
      unregister();
    };
  }, [editor, refreshWordCount]);

  const scrollStrip = (delta: number) => {
    scrollRef.current?.scrollBy({ left: delta, behavior: "smooth" });
  };

  function applyLexicalContent(content: LexicalSerializedState) {
    const serialized = JSON.stringify(content);
    queueMicrotask(() => {
      editor.setEditorState(editor.parseEditorState(serialized));
      editor.focus();
    });
  }

  async function handleExportOmidoc() {
    if (exporting) return;
    const rawContent = editor.getEditorState().toJSON() as unknown as LexicalSerializedState;
    setExporting(true);
    try {
      let output: string;
      if (exportEncrypted) {
        if (!exportUsername.trim() || !exportSecretKey.trim()) {
          toast?.error("请填写加密凭据", "加密导出需要填写导出站管理员用户名与密钥。");
          return;
        }
        output = await encryptOmidoc(
          { content: rawContent },
          { adminUsername: exportUsername.trim(), secretKey: exportSecretKey.trim() },
        );
      } else {
        output = serializeOmidoc({ content: rawContent });
      }

      const blob = new Blob([output], { type: "application/json;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `document${OMIDOC_EXTENSION}`;
      a.click();
      URL.revokeObjectURL(url);
      setExportOpen(false);
      toast?.success(exportEncrypted ? "已加密导出 .omidoc" : "已导出 .omidoc");
    } catch (error) {
      toast?.error("导出失败", error instanceof Error ? error.message : "未知错误");
    } finally {
      setExporting(false);
    }
  }

  function handleParsedOmidoc(content: LexicalSerializedState) {
    const externalUrls = extractExternalImageUrls(content);
    if (externalUrls.length > 0) {
      setPendingImportDoc({ content, externalUrls });
      return;
    }
    applyLexicalContent(content);
    toast?.success("已导入 .omidoc 文档");
  }

  async function handleOmidocFileSelected(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;

    try {
      const text = await file.text();
      if (isEncryptedOmidoc(text)) {
        setPendingEncryptedRaw(text);
        setImportUsername("");
        setImportSecretKey("");
        return;
      }

      const parsed = parseOmidoc(text);
      if (!parsed.ok) {
        toast?.error("无法解析 .omidoc 文件", parsed.message);
        return;
      }
      handleParsedOmidoc(parsed.document.content);
    } catch {
      toast?.error("读取文件失败", "请确认文件完整可读。");
    }
  }

  async function handleDecryptImport() {
    if (!pendingEncryptedRaw || decrypting) return;
    if (!importUsername.trim() || !importSecretKey.trim()) {
      toast?.error("请输入完整凭据", "需要输入导出站管理员用户名与密钥。");
      return;
    }
    setDecrypting(true);
    try {
      const res = await decryptOmidoc(pendingEncryptedRaw, {
        adminUsername: importUsername.trim(),
        secretKey: importSecretKey.trim(),
      });
      if (!res.ok) {
        toast?.error("解密失败", res.message);
        return;
      }
      setPendingEncryptedRaw(null);
      handleParsedOmidoc(res.document.content);
    } finally {
      setDecrypting(false);
    }
  }

  async function handleLocalizeAndImport(shouldLocalize: boolean) {
    if (!pendingImportDoc || localizing) return;
    if (!shouldLocalize) {
      applyLexicalContent(pendingImportDoc.content);
      setPendingImportDoc(null);
      toast?.success("已导入 .omidoc 文档（保留原外链）");
      return;
    }

    setLocalizing(true);
    try {
      const response = await fetch("/api/editor/omidoc/localize-images", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ urls: pendingImportDoc.externalUrls.slice(0, 20) }),
      });
      const payload = (await response.json().catch(() => null)) as {
        ok?: boolean;
        data?: {
          results?: Array<{ url: string; ok: boolean; mediaUrl?: string }>;
          succeeded?: number;
          failed?: number;
        };
        error?: { message?: string };
      } | null;

      if (!response.ok || !payload?.ok || !payload.data?.results) {
        toast?.error(
          "图片本地化失败",
          payload?.error?.message ?? "将保留原始外链完成导入。",
        );
        applyLexicalContent(pendingImportDoc.content);
        setPendingImportDoc(null);
        return;
      }

      const mapping: Record<string, string> = {};
      for (const item of payload.data.results) {
        if (item.ok && item.mediaUrl) {
          mapping[item.url] = item.mediaUrl;
        }
      }
      const rewritten = replaceImageUrls(pendingImportDoc.content, mapping);
      applyLexicalContent(rewritten);
      setPendingImportDoc(null);

      const okCount = payload.data.succeeded ?? Object.keys(mapping).length;
      const failCount = payload.data.failed ?? 0;
      if (failCount > 0) {
        toast?.info(
          "已导入 .omidoc 文档",
          `成功缓存 ${okCount} 张图片，${failCount} 张拉取失败已保留原链接。`,
        );
      } else {
        toast?.success("已导入 .omidoc 文档", `已将 ${okCount} 张外部图片缓存至本地媒体库。`);
      }
    } finally {
      setLocalizing(false);
    }
  }

  return (
    <>
      <div
        data-editor-ribbon=""
        className="sticky top-[var(--dashboard-header-h,3.5rem)] z-20 -mx-4 mb-5 border-y border-border/70 bg-card/95 backdrop-blur-md sm:-mx-6"
      >
        {/* 顶行：桌面端 WPS 居中标签栏；移动端为「除主按钮安全区外整行可点」的无框下拉菜单 */}
        <div className="flex h-12 items-center justify-between gap-2 border-b border-border/50 px-3 sm:gap-3 sm:px-6">
          <span className="hidden min-w-36 text-xs tabular-nums text-muted-foreground sm:inline">
            {wordStats.totalWords.toLocaleString("zh-CN")} 字 · 约 {wordStats.readingMinutes} 分钟
          </span>

          {/* 移动端无框下拉入口：占据主按钮安全区以外的整行 */}
          <div className="flex min-w-0 flex-1 items-center sm:hidden">
            <Popover open={mobileMenuOpen} onOpenChange={setMobileMenuOpen}>
              <PopoverTrigger
                render={
                  <button
                    type="button"
                    aria-label="切换编辑器功能区"
                    className="flex h-12 w-full items-center gap-1.5 px-1 text-left text-[15px] font-semibold text-foreground outline-none"
                  >
                    <span>
                      {tab === "home"
                        ? "开始"
                        : tab === "insert"
                          ? "插入"
                          : tab === "tools"
                            ? "工具"
                            : "效率"}
                    </span>
                    <ChevronDownIcon
                      className={cn(
                        "size-4 text-muted-foreground transition-transform duration-150",
                        mobileMenuOpen && "rotate-180",
                      )}
                      aria-hidden
                    />
                  </button>
                }
              />
              <PopoverContent align="start" className="w-44 p-1.5">
                {(
                  [
                    ["home", "开始"],
                    ["insert", "插入"],
                    ...(hasTools ? ([["tools", "工具"]] as const) : []),
                    ["efficiency", "效率"],
                  ] as ReadonlyArray<readonly [RibbonTab, string]>
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => {
                      setTab(id);
                      setMobileMenuOpen(false);
                    }}
                    className={cn(
                      "flex w-full items-center justify-between rounded-lg px-3 py-2 text-sm transition-colors",
                      tab === id
                        ? "bg-primary/10 font-medium text-primary"
                        : "text-foreground hover:bg-muted",
                    )}
                  >
                    <span>{label}</span>
                    {tab === id ? <CheckIcon className="size-4" aria-hidden /> : null}
                  </button>
                ))}
              </PopoverContent>
            </Popover>
          </div>

          {/* 桌面端居中 4 标签 */}
          <div className="hidden items-stretch gap-1 sm:flex" role="tablist" aria-label="编辑器功能区">
            {(
              [
                ["home", "开始"],
                ["insert", "插入"],
                ...(hasTools ? ([["tools", "工具"]] as const) : []),
                ["efficiency", "效率"],
              ] as ReadonlyArray<readonly [RibbonTab, string]>
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={tab === id}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => setTab(id)}
                className={cn(
                  "relative inline-flex h-12 items-center px-3.5 text-[13.5px] font-medium transition-colors",
                  tab === id
                    ? "font-semibold text-primary after:absolute after:inset-x-2.5 after:bottom-0 after:h-0.5 after:rounded-full after:bg-primary"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="flex shrink-0 items-center justify-end gap-2 sm:min-w-36">
            {primaryAction ?? null}
          </div>
        </div>

        {/* 下行：桌面端白底胶囊单行工具条，移动端取消圆角内框直接贴行展示 */}
        <div className="px-2 py-1 sm:bg-muted/25 sm:px-5 sm:py-2">
          <div className="relative flex h-10 items-center px-0.5 sm:rounded-xl sm:border sm:border-border/80 sm:bg-card sm:px-1.5 sm:shadow-[0_1px_2px_oklch(0_0_0/4%)] dark:sm:shadow-none">
          {canScrollLeft ? (
            <button
              type="button"
              aria-label="向左滚动工具栏"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => scrollStrip(-220)}
              className="hidden size-7 shrink-0 place-items-center rounded-md border border-border/70 bg-card text-muted-foreground shadow-xs hover:text-foreground md:grid"
            >
              <ChevronLeftIcon className="size-4" aria-hidden />
            </button>
          ) : null}

          <div
            ref={scrollRef}
            onScroll={updateScrollArrows}
            className="flex min-w-0 flex-1 items-center overflow-x-auto px-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          >
            <div className="mx-auto flex w-max items-center">
            {tab === "tools" && toolCategories ? (
              <div className="flex flex-nowrap items-center gap-1 whitespace-nowrap">
                {toolCategories.map((cat) => {
                  const isOpen = activeToolId === cat.id;
                  return (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => setActiveToolId(cat.id)}
                      className={cn(
                        "inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium transition-colors",
                        isOpen
                          ? "bg-primary/12 text-primary"
                          : "text-foreground/85 hover:bg-muted hover:text-foreground",
                      )}
                    >
                      {cat.icon ? (
                        <span className="shrink-0 text-muted-foreground [&_svg]:size-3.5">
                          {cat.icon}
                        </span>
                      ) : null}
                      <span>{cat.label}</span>
                      {cat.badge !== undefined && cat.badge !== "" ? (
                        <span className="rounded-full bg-muted px-1.5 py-0.2 text-[10px] tabular-nums text-muted-foreground">
                          {cat.badge}
                        </span>
                      ) : null}
                    </button>
                  );
                })}
              </div>
            ) : tab === "efficiency" ? (
              <div className="flex flex-nowrap items-center gap-1 whitespace-nowrap">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md bg-primary/10 px-2.5 text-xs font-medium text-primary transition-colors hover:bg-primary/15"
                >
                  <DownloadIcon className="size-3.5" aria-hidden />
                  导入 .omidoc
                </button>
                <button
                  type="button"
                  onClick={() => setExportOpen(true)}
                  className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md bg-primary/10 px-2.5 text-xs font-medium text-primary transition-colors hover:bg-primary/15"
                >
                  <UploadIcon className="size-3.5" aria-hidden />
                  导出 .omidoc
                </button>

                <span className="mx-1 h-4 w-px shrink-0 bg-border" aria-hidden />

                <button
                  type="button"
                  onClick={() => importMarkdownFile(editor)}
                  className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium text-foreground/85 transition-colors hover:bg-muted"
                >
                  <DownloadIcon className="size-3.5 text-muted-foreground" aria-hidden />
                  导入 Markdown
                </button>
                <button
                  type="button"
                  onClick={() => exportMarkdownFile(editor, "document.md")}
                  className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium text-foreground/85 transition-colors hover:bg-muted"
                >
                  <UploadIcon className="size-3.5 text-muted-foreground" aria-hidden />
                  导出 Markdown
                </button>

                <span className="mx-1 h-4 w-px shrink-0 bg-border" aria-hidden />

                <Popover>
                  <PopoverTrigger
                    render={
                      <button
                        type="button"
                        onClick={refreshWordCount}
                        className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium text-foreground/85 transition-colors hover:bg-muted"
                      >
                        <BarChart3Icon className="size-3.5 text-muted-foreground" aria-hidden />
                        <span>字数统计 · {wordStats.totalWords.toLocaleString("zh-CN")}</span>
                      </button>
                    }
                  />
                  <PopoverContent align="start" className="w-80 p-3.5">
                    <div className="mb-2.5 flex items-center justify-between">
                      <span className="text-sm font-semibold">字数统计详情</span>
                      <span className="text-xs text-muted-foreground">
                        预计阅读 {wordStats.readingMinutes} 分钟
                      </span>
                    </div>
                    <dl className="divide-y divide-border/50 rounded-lg border border-border/70 text-xs">
                      {[
                        ["总字数（中文按字 + 英文按词）", wordStats.totalWords],
                        ["中文字符（CJK 汉字）", wordStats.cjkChars],
                        ["英文单词（按词计）", wordStats.latinWords],
                        ["数字组数", wordStats.numberGroups],
                        ["标点符号", wordStats.punctuationCount],
                        ["字符数（不含空格）", wordStats.charsNoSpaces],
                        ["字符数（含空格）", wordStats.charsWithSpaces],
                        ["UTF-8 字节数", `${wordStats.utf8Bytes.toLocaleString("zh-CN")} B`],
                        ["非空段落数", wordStats.paragraphs],
                      ].map(([k, v]) => (
                        <div key={String(k)} className="flex items-center justify-between px-3 py-1.5">
                          <dt className="text-muted-foreground">{k}</dt>
                          <dd className="font-semibold tabular-nums">
                            {typeof v === "number" ? v.toLocaleString("zh-CN") : v}
                          </dd>
                        </div>
                      ))}
                    </dl>
                  </PopoverContent>
                </Popover>
              </div>
            ) : (
              <EditorToolbar mode={tab === "insert" ? "insert" : "home"} />
            )}
            </div>
          </div>

          {canScrollRight ? (
            <button
              type="button"
              aria-label="向右滚动工具栏"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => scrollStrip(220)}
              className="hidden size-7 shrink-0 place-items-center rounded-md border border-border/70 bg-card text-muted-foreground shadow-xs hover:text-foreground md:grid"
            >
              <ChevronRightIcon className="size-4" aria-hidden />
            </button>
          ) : null}
          </div>
        </div>
      </div>

      <input
        ref={fileInputRef}
        type="file"
        accept=".omidoc,application/json"
        className="hidden"
        onChange={(e) => void handleOmidocFileSelected(e)}
      />

      {/* 分类工具抽屉：每次仅展示所点击的一个类别，keepMounted 保住各面板草稿与 commitRef */}
      {hasTools ? (
        <SideDrawer
          open={activeTool !== null}
          onOpenChange={(next) => {
            if (!next) setActiveToolId(null);
          }}
          title={activeTool?.label ?? ""}
          description={activeTool?.description}
          keepMounted
          className="max-w-md"
        >
          {toolCategories?.map((cat) => (
            <div
              key={cat.id}
              className={activeToolId === cat.id ? "space-y-4" : "hidden"}
            >
              {cat.content}
            </div>
          ))}
        </SideDrawer>
      ) : null}

      {/* 导出 .omidoc 弹窗（支持可选加密导出） */}
      <Dialog.Root open={exportOpen} onOpenChange={setExportOpen}>
        <Dialog.Portal>
          <Dialog.Backdrop className="fixed inset-0 z-[110] bg-black/45 backdrop-blur-[2px]" />
          <Dialog.Popup className="fixed top-1/2 left-1/2 z-[111] w-[min(28rem,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 rounded-2xl border border-border bg-card p-6 text-foreground shadow-2xl">
            <div className="flex items-center justify-between pb-3">
              <Dialog.Title className="flex items-center gap-2 text-base font-semibold">
                <FileJsonIcon className="size-4 text-primary" aria-hidden />
                导出 .omidoc 文档
              </Dialog.Title>
              <Dialog.Close aria-label="关闭" className="rounded-full p-1 text-muted-foreground hover:bg-muted">
                <XIcon className="size-4" aria-hidden />
              </Dialog.Close>
            </div>
            <p className="text-xs leading-relaxed text-muted-foreground">
              原样保存完整 Lexical JSON 与全部扩展块。开启加密导出后，使用 PBKDF2-SHA256 + AES-256-GCM 保护，导入时需核验管理员用户名与密钥。
            </p>

            <div className="mt-4 space-y-4">
              <div className="flex items-center justify-between rounded-xl border border-border/70 bg-muted/25 px-3.5 py-3">
                <div>
                  <p className="text-sm font-medium">启用加密导出</p>
                  <p className="text-xs text-muted-foreground">绑定导出站管理员用户名与密钥</p>
                </div>
                <Switch checked={exportEncrypted} onCheckedChange={setExportEncrypted} />
              </div>

              {exportEncrypted ? (
                <div className="space-y-3">
                  <div className="space-y-1.5">
                    <Label htmlFor="omidoc-export-user">导出站管理员用户名</Label>
                    <Input
                      id="omidoc-export-user"
                      value={exportUsername}
                      onChange={(e) => setExportUsername(e.target.value)}
                      placeholder="例如 admin"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <Label htmlFor="omidoc-export-key">加密密钥</Label>
                      <button
                        type="button"
                        onClick={() => setExportSecretKey(generateOmidocSecretKey())}
                        className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
                      >
                        <KeyRoundIcon className="size-3" aria-hidden />
                        随机生成
                      </button>
                    </div>
                    <Input
                      id="omidoc-export-key"
                      value={exportSecretKey}
                      onChange={(e) => setExportSecretKey(e.target.value)}
                      placeholder="输入或随机生成导出密钥"
                      className="font-mono text-xs"
                    />
                  </div>
                </div>
              ) : null}

              <div className="flex justify-end gap-2 pt-2">
                <Button type="button" variant="outline" onClick={() => setExportOpen(false)}>
                  取消
                </Button>
                <Button type="button" disabled={exporting} onClick={() => void handleExportOmidoc()}>
                  {exporting ? "导出中…" : exportEncrypted ? "加密并导出" : "导出 .omidoc"}
                </Button>
              </div>
            </div>
          </Dialog.Popup>
        </Dialog.Portal>
      </Dialog.Root>

      {/* 导入加密 .omidoc 解密弹窗 */}
      <Dialog.Root
        open={pendingEncryptedRaw !== null}
        onOpenChange={(open) => {
          if (!open) setPendingEncryptedRaw(null);
        }}
      >
        <Dialog.Portal>
          <Dialog.Backdrop className="fixed inset-0 z-[110] bg-black/45 backdrop-blur-[2px]" />
          <Dialog.Popup className="fixed top-1/2 left-1/2 z-[111] w-[min(26rem,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 rounded-2xl border border-border bg-card p-6 text-foreground shadow-2xl">
            <div className="flex items-center justify-between pb-3">
              <Dialog.Title className="flex items-center gap-2 text-base font-semibold">
                <LockIcon className="size-4 text-primary" aria-hidden />
                解密并导入 .omidoc
              </Dialog.Title>
              <Dialog.Close aria-label="关闭" className="rounded-full p-1 text-muted-foreground hover:bg-muted">
                <XIcon className="size-4" aria-hidden />
              </Dialog.Close>
            </div>
            <p className="text-xs leading-relaxed text-muted-foreground">
              该文档已加密，请输入导出站的管理员用户名和导出密钥以验证并导入。
            </p>
            <div className="mt-4 space-y-3">
              <div className="space-y-1.5">
                <Label htmlFor="omidoc-import-user">导出站管理员用户名</Label>
                <Input
                  id="omidoc-import-user"
                  value={importUsername}
                  onChange={(e) => setImportUsername(e.target.value)}
                  placeholder="管理员用户名"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="omidoc-import-key">导出密钥</Label>
                <Input
                  id="omidoc-import-key"
                  type="password"
                  value={importSecretKey}
                  onChange={(e) => setImportSecretKey(e.target.value)}
                  placeholder="输入密钥"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <Button type="button" variant="outline" onClick={() => setPendingEncryptedRaw(null)}>
                  取消
                </Button>
                <Button type="button" disabled={decrypting} onClick={() => void handleDecryptImport()}>
                  {decrypting ? "解密中…" : "解密并继续"}
                </Button>
              </div>
            </div>
          </Dialog.Popup>
        </Dialog.Portal>
      </Dialog.Root>

      {/* 导入 .omidoc 外链图片本地化询问弹窗 */}
      <Dialog.Root
        open={pendingImportDoc !== null}
        onOpenChange={(open) => {
          if (!open && !localizing) setPendingImportDoc(null);
        }}
      >
        <Dialog.Portal>
          <Dialog.Backdrop className="fixed inset-0 z-[110] bg-black/45 backdrop-blur-[2px]" />
          <Dialog.Popup className="fixed top-1/2 left-1/2 z-[111] w-[min(30rem,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 rounded-2xl border border-border bg-card p-6 text-foreground shadow-2xl">
            <div className="flex items-center justify-between pb-3">
              <Dialog.Title className="text-base font-semibold">
                检测到 {pendingImportDoc?.externalUrls.length ?? 0} 张外部图片
              </Dialog.Title>
              <Dialog.Close aria-label="关闭" className="rounded-full p-1 text-muted-foreground hover:bg-muted">
                <XIcon className="size-4" aria-hidden />
              </Dialog.Close>
            </div>
            <p className="text-xs leading-relaxed text-muted-foreground">
              是否由服务器拉取并缓存到本站媒体库，并自动替换文档中的外链地址？
            </p>
            <ul className="mt-3 max-h-40 divide-y divide-border/50 overflow-y-auto rounded-lg border border-border/70 text-xs">
              {pendingImportDoc?.externalUrls.map((url) => (
                <li key={url} className="truncate px-3 py-2 font-mono text-muted-foreground">
                  {url}
                </li>
              ))}
            </ul>
            <div className="mt-4 flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={localizing}
                onClick={() => void handleLocalizeAndImport(false)}
              >
                保持原外链导入
              </Button>
              <Button
                type="button"
                disabled={localizing}
                onClick={() => void handleLocalizeAndImport(true)}
              >
                {localizing ? "正在缓存图片…" : "缓存到本地并导入"}
              </Button>
            </div>
          </Dialog.Popup>
        </Dialog.Portal>
      </Dialog.Root>
    </>
  );
}
