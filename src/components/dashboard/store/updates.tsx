"use client";
import { useState } from "react";
import { releaseNotes } from "@/app/dashboard/store/updates/notes";
import { Button } from "@/components/ui/button";
import { useToast } from "@/components/feedback/toast";
import { formatBytes } from "@/lib/format";
import { Icon } from "./shared";
type Row = {
  id: string;
  name: string;
  icon?: string;
  version: string;
  previous: string;
  size?: number;
};
export function UpdateList({ items }: { items: Row[] }) {
  const [open, setOpen] = useState("");
  const [notes, setNotes] = useState<Record<string, string>>({});
  const toast = useToast();
  const explain = () =>
    toast.error("当前管理器不支持从商店更新，请在管理器中操作。");
  async function toggle(id: string) {
    if (open === id) return setOpen("");
    setOpen(id);
    if (notes[id]) return;
    setNotes((old) => ({ ...old, [id]: "正在载入…" }));
    const result = await releaseNotes(id).catch(() => null);
    setNotes((old) => ({ ...old, [id]: result ?? "" }));
  }
  return (
    <>
      <div className="flex items-center justify-between">
        <h2 className="text-xl font-semibold">有 {items.length} 个可用更新</h2>
        <Button disabled={!items.length} onClick={explain}>
          全部更新
        </Button>
      </div>
      <div className="divide-y rounded-2xl bg-card px-5">
        {items.map((a) => (
          <div key={a.id} className="py-4">
            <div className="flex items-center gap-3">
              <button
                className="flex min-w-0 flex-1 items-center gap-4 text-left"
                aria-expanded={open === a.id}
                onClick={() => toggle(a.id)}
              >
                <Icon src={a.icon} />
                <span>
                  <strong>{a.name}</strong>
                  <span className="block text-sm text-muted-foreground tabular-nums">
                    {a.previous} → {a.version}
                    {a.size != null && " · " + formatBytes(a.size)}
                  </span>
                </span>
              </button>
              <Button onClick={explain}>更新</Button>
            </div>
            {open === a.id && (
              <p
                role="status"
                className="mt-3 whitespace-pre-line pl-18 text-sm"
              >
                {notes[a.id] || "无法载入更新说明，请重试。"}
              </p>
            )}
          </div>
        ))}
      </div>
    </>
  );
}
