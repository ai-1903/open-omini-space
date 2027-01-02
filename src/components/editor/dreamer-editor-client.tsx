"use client";

import { AlertTriangleIcon, CheckCircle2Icon, ClockIcon, RadioIcon, SaveIcon } from "lucide-react";
import * as React from "react";

import { RichTextEditor } from "@/components/editor/rich-text-editor";
import { useOptionalToast } from "@/components/feedback/toast";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  createDreamerSync,
  type DreamerSyncHandle,
} from "@/lib/editor/dreamer-sync";

type ConflictState = {
  remoteRevision: number;
  remoteContent: string;
};

export function DreamerEditorClient({
  token,
  initialContent,
  initialRevision,
  expiresAt,
}: {
  token: string;
  initialContent: string;
  initialRevision: number;
  expiresAt: string;
}) {
  const toast = useOptionalToast();
  const [content, setContent] = React.useState(initialContent);
  const [revision, setRevision] = React.useState(initialRevision);
  const [saving, setSaving] = React.useState(false);
  const [syncState, setSyncState] = React.useState<"synced" | "saving" | "dirty" | "conflict">("synced");
  const [conflict, setConflict] = React.useState<ConflictState | null>(null);

  const contentRef = React.useRef(initialContent);
  const revisionRef = React.useRef(initialRevision);
  const dirtyRef = React.useRef(false);
  const syncRef = React.useRef<DreamerSyncHandle | null>(null);

  React.useEffect(() => {
    const handle = createDreamerSync({
      token,
      revision: revisionRef.current,
      getContent: () => contentRef.current,
      onRemote: ({ content: remoteContent, revision: remoteRevision }) => {
        if (remoteRevision <= revisionRef.current) return;
        // 本地有未保存修改时绝不静默覆盖，转为显式冲突提示由用户抉择。
        if (dirtyRef.current && remoteContent !== contentRef.current) {
          setConflict({ remoteRevision, remoteContent });
          setSyncState("conflict");
          return;
        }
        revisionRef.current = remoteRevision;
        setRevision(remoteRevision);
        if (remoteContent !== contentRef.current) {
          contentRef.current = remoteContent;
          setContent(remoteContent);
        }
        setSyncState("synced");
      },
    });
    syncRef.current = handle;
    return () => {
      handle.close();
      syncRef.current = null;
    };
  }, [token]);

  const persistToServer = React.useCallback(
    async (snapshot: string, overrideExpectedRevision?: number) => {
      setSaving(true);
      setSyncState("saving");
      try {
        const expectedRevision = overrideExpectedRevision ?? revisionRef.current;
        const response = await fetch(
          `/api/editor/dreamer-sessions/${encodeURIComponent(token)}`,
          {
            method: "PUT",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              content: snapshot,
              expectedRevision,
            }),
          },
        );
        const payload = (await response.json().catch(() => null)) as {
          ok?: boolean;
          data?: { session?: { revision: number; content: string } };
          error?: {
            code?: string;
            message?: string;
            current?: { revision: number; content: string };
          };
        } | null;

        if (response.status === 409 && payload?.error?.current) {
          setConflict({
            remoteRevision: payload.error.current.revision,
            remoteContent: payload.error.current.content,
          });
          setSyncState("conflict");
          toast?.info("检测到版本冲突", "本地正文已保留，请在顶部选择合并方式。");
          return;
        }

        if (!response.ok || !payload?.ok || !payload.data?.session) {
          toast?.error("同步保存失败", payload?.error?.message ?? "请稍后重试。");
          setSyncState("dirty");
          return;
        }

        const nextRev = payload.data.session.revision;
        revisionRef.current = nextRev;
        setRevision(nextRev);
        setConflict(null);

        // 仅使用服务端确认的权威 revision 广播，避免乐观版本号与服务端错位。
        syncRef.current?.publish(snapshot, nextRev);

        // 保存期间若用户继续输入，保持 dirty 状态以便下一轮防抖继续落库。
        if (contentRef.current === snapshot) {
          dirtyRef.current = false;
          setSyncState("synced");
        } else {
          dirtyRef.current = true;
          setSyncState("dirty");
        }
      } finally {
        setSaving(false);
      }
    },
    [token, toast],
  );

  React.useEffect(() => {
    if (syncState !== "dirty" || saving) return;
    const timer = window.setTimeout(() => {
      void persistToServer(contentRef.current);
    }, 800);
    return () => window.clearTimeout(timer);
  }, [content, syncState, saving, persistToServer]);

  function handleChange(next: string) {
    contentRef.current = next;
    dirtyRef.current = true;
    setContent(next);
    if (!conflict) setSyncState("dirty");
  }

  function handleAdoptRemote() {
    if (!conflict) return;
    revisionRef.current = conflict.remoteRevision;
    setRevision(conflict.remoteRevision);
    contentRef.current = conflict.remoteContent;
    dirtyRef.current = false;
    setContent(conflict.remoteContent);
    setConflict(null);
    setSyncState("synced");
  }

  function handleForceLocal() {
    if (!conflict) return;
    const targetRev = conflict.remoteRevision;
    setConflict(null);
    void persistToServer(contentRef.current, targetRev);
  }

  const remainingLabel = React.useMemo(() => {
    const ms = Math.max(0, new Date(expiresAt).getTime() - Date.now());
    const hours = Math.floor(ms / (60 * 60 * 1000));
    const minutes = Math.floor((ms % (60 * 60 * 1000)) / (60 * 1000));
    return `${hours} 小时 ${minutes} 分钟`;
  }, [expiresAt]);

  return (
    <div className="min-h-dvh bg-card text-foreground dark:bg-background">
      <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-3 border-b border-border/70 bg-card/95 px-4 backdrop-blur-md sm:px-6">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="text-sm font-semibold tracking-tight">DreamerEditor</span>
          <Badge variant="outline" className="gap-1 text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
            <RadioIcon className="size-3" aria-hidden />
            多标签同步 · Rev {revision}
          </Badge>
        </div>

        <div className="flex items-center gap-3">
          <span className="hidden items-center gap-1 text-xs text-muted-foreground sm:inline-flex">
            <ClockIcon className="size-3.5" aria-hidden />
            剩余 {remainingLabel}
          </span>

          <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
            <CheckCircle2Icon className="size-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden />
            {syncState === "saving"
              ? "同步中…"
              : syncState === "conflict"
                ? "存在冲突"
                : syncState === "dirty"
                  ? "待同步"
                  : "已同步"}
          </span>

          <Button
            type="button"
            size="sm"
            disabled={saving || Boolean(conflict)}
            onClick={() => void persistToServer(contentRef.current)}
          >
            <SaveIcon className="size-3.5" aria-hidden />
            立即同步
          </Button>
        </div>
      </header>

      {conflict ? (
        <div className="border-b border-amber-500/30 bg-amber-500/10 px-4 py-2.5 sm:px-6">
          <div className="mx-auto flex max-w-4xl flex-wrap items-center justify-between gap-2 text-xs">
            <span className="inline-flex items-center gap-1.5 font-medium text-amber-700 dark:text-amber-300">
              <AlertTriangleIcon className="size-4 shrink-0" aria-hidden />
              其他标签页已更新至 Rev {conflict.remoteRevision}，本地未保存修改已保护，请选择处理方式：
            </span>
            <div className="flex items-center gap-2">
              <Button type="button" size="xs" variant="outline" onClick={handleAdoptRemote}>
                采用远端最新
              </Button>
              <Button type="button" size="xs" onClick={handleForceLocal}>
                保留本地并覆盖
              </Button>
            </div>
          </div>
        </div>
      ) : null}

      <main className="mx-auto w-full max-w-4xl px-4 py-6 sm:px-6">
        <RichTextEditor
          value={content}
          onChange={handleChange}
          ariaLabel="DreamerEditor 正文"
          placeholder="在此专注撰写正文块，改动将实时同步到所有打开同一会话的标签页与抽屉"
          heightClassName="min-h-[72dvh]"
        />
      </main>
    </div>
  );
}
