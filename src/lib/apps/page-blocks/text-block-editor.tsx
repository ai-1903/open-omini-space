"use client";

import { ExternalLinkIcon, FileTextIcon, PencilIcon } from "lucide-react";
import * as React from "react";

import { RichTextEditor } from "@/components/editor/rich-text-editor";
import { useOptionalToast } from "@/components/feedback/toast";
import { Button } from "@/components/ui/button";
import { SideDrawer } from "@/components/ui/side-drawer";
import {
  createDreamerSync,
  type DreamerSyncHandle,
} from "@/lib/editor/dreamer-sync";
import { extractTextPreview } from "@/lib/editor/extract-text-preview";

import type { PageTextBlock } from "./contract";

/**
 * 块页面「正文块」编辑器：
 * - 在块列表中与普通块统一形态，仅展示前 200 字纯文本预览；
 * - 点击展开更宽的编辑抽屉（max-w-4xl）；
 * - 抽屉支持一键在独立新标签页打开（/dreamereditor/[token]，最长 8 小时），并通过
 *   BroadcastChannel + revision 保持抽屉与独立标签页实时同步。
 */
export function TextBlockEditor({
  block,
  onChange,
}: {
  block: PageTextBlock;
  onChange: (next: PageTextBlock) => void;
}) {
  const toast = useOptionalToast();
  const [drawerOpen, setDrawerOpen] = React.useState(false);
  const [openingTab, setOpeningTab] = React.useState(false);
  const [sessionToken, setSessionToken] = React.useState<string | null>(null);
  const [revision, setRevision] = React.useState(1);

  const syncRef = React.useRef<DreamerSyncHandle | null>(null);
  const latestContentRef = React.useRef(block.content);
  latestContentRef.current = block.content;

  const preview = React.useMemo(
    () => extractTextPreview(block.content, 200),
    [block.content],
  );

  React.useEffect(() => {
    if (!sessionToken) return;
    const handle = createDreamerSync({
      token: sessionToken,
      revision,
      getContent: () => latestContentRef.current,
      onRemote: ({ content, revision: nextRevision }) => {
        setRevision(nextRevision);
        if (content !== latestContentRef.current) {
          latestContentRef.current = content;
          onChange({ ...block, content });
        }
      },
    });
    syncRef.current = handle;
    return () => {
      handle.close();
      syncRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 仅在切换会话 token 时重建同步频道
  }, [sessionToken]);

  const persistTimerRef = React.useRef<number | null>(null);
  const revisionRef = React.useRef(revision);
  revisionRef.current = revision;

  React.useEffect(() => {
    return () => {
      if (persistTimerRef.current !== null) {
        window.clearTimeout(persistTimerRef.current);
      }
    };
  }, []);

  function handleContentChange(content: string) {
    latestContentRef.current = content;
    onChange({ ...block, content });

    // 存在已打开的独立会话时，经服务端权威落库拿到新 revision 后再广播，避免版本号漂移。
    if (!sessionToken) return;
    if (persistTimerRef.current !== null) {
      window.clearTimeout(persistTimerRef.current);
    }
    persistTimerRef.current = window.setTimeout(async () => {
      const snapshot = latestContentRef.current;
      const response = await fetch(
        `/api/editor/dreamer-sessions/${encodeURIComponent(sessionToken)}`,
        {
          method: "PUT",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            content: snapshot,
            expectedRevision: revisionRef.current,
          }),
        },
      ).catch(() => null);
      if (!response?.ok) return;
      const payload = (await response.json().catch(() => null)) as {
        ok?: boolean;
        data?: { session?: { revision: number } };
      } | null;
      const nextRev = payload?.data?.session?.revision;
      if (typeof nextRev === "number") {
        revisionRef.current = nextRev;
        setRevision(nextRev);
        syncRef.current?.publish(snapshot, nextRev);
      }
    }, 600);
  }

  async function handleOpenStandaloneTab() {
    if (openingTab) return;
    if (sessionToken) {
      window.open(`/dreamereditor/${encodeURIComponent(sessionToken)}`, "_blank", "noopener");
      return;
    }

    setOpeningTab(true);
    try {
      const response = await fetch("/api/editor/dreamer-sessions", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          pageId: "block-page",
          blockId: block.id,
          content: latestContentRef.current,
        }),
      });
      const payload = (await response.json().catch(() => null)) as {
        ok?: boolean;
        data?: { token?: string; session?: { revision?: number } };
        error?: { message?: string };
      } | null;

      if (!response.ok || !payload?.ok || !payload.data?.token) {
        toast?.error("无法打开独立编辑页", payload?.error?.message ?? "创建编辑会话失败。");
        return;
      }

      const token = payload.data.token;
      setSessionToken(token);
      setRevision(payload.data.session?.revision ?? 1);
      window.open(`/dreamereditor/${encodeURIComponent(token)}`, "_blank", "noopener");
    } finally {
      setOpeningTab(false);
    }
  }

  return (
    <>
      <div
        role="button"
        tabIndex={0}
        onClick={() => setDrawerOpen(true)}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            setDrawerOpen(true);
          }
        }}
        className="group cursor-pointer rounded-xl border border-border/80 bg-card p-3.5 text-left shadow-[0_1px_2px_rgba(0,0,0,0.04)] transition-colors hover:border-primary/40 hover:bg-muted/20 dark:shadow-none"
      >
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-foreground">
            <FileTextIcon className="size-3.5 text-primary" aria-hidden />
            正文内容预览
          </span>
          <span className="inline-flex items-center gap-1 text-xs font-medium text-primary opacity-85 group-hover:opacity-100">
            <PencilIcon className="size-3" aria-hidden />
            展开编辑
          </span>
        </div>
        <p className="mt-2 line-clamp-3 text-xs leading-relaxed text-muted-foreground">
          {preview || "空正文块，点击展开宽抽屉开始撰写…"}
        </p>
      </div>

      <SideDrawer
        open={drawerOpen}
        onOpenChange={setDrawerOpen}
        title="编辑正文块"
        description={sessionToken ? "已连接多标签页实时同步（会话有效期 8 小时）" : "支持富文本排版与 .omidoc 无损导入导出"}
        className="max-w-4xl"
        footer={
          <div className="flex w-full items-center justify-between gap-3">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={openingTab}
              onClick={() => void handleOpenStandaloneTab()}
            >
              <ExternalLinkIcon className="size-3.5" aria-hidden />
              {openingTab ? "正在创建会话…" : "在新标签页打开"}
            </Button>
            <Button type="button" size="sm" onClick={() => setDrawerOpen(false)}>
              完成
            </Button>
          </div>
        }
      >
        <RichTextEditor
          value={block.content}
          onChange={handleContentChange}
          placeholder="在此撰写块内容"
          ariaLabel="正文块"
          heightClassName="min-h-[60dvh]"
        />
      </SideDrawer>
    </>
  );
}
