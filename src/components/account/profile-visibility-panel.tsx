"use client";

import { useRouter } from "next/navigation";
import * as React from "react";

import { useToast } from "@/components/feedback/toast";
import { Switch } from "@/components/ui/switch";
import { setProfileVisibilityAction } from "@/lib/actions/account";

/**
 * 「主页上公不公开」那两个开关。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 它们是显示偏好，**不是访问控制**
 * ══════════════════════════════════════════════════════════════════════════
 * 关掉之后那些评论在各自的文章页上照样公开可读 —— 变的只是**主页上**要不要把它们
 * 列出来。服务端那两份取数函数不看这两个开关（探针钉着这一条）。
 *
 * 所以这里的说法必须是「不在主页上列出」，不能写成「别人看不到你的评论」——
 * 后者是一句做不到的承诺，而人会据此决定要不要说某句话。
 *
 * ── 为什么两个开关各自独立写 ────────────────────────────────────────────
 * Action 的 `patch` 只写传进来的键。所以这里一次只送一个 —— 送两个的话，
 * 「我刚改的这一项」与「另一项现在的值」会在同一次写入里，而后者是我这边的一份
 * 可能过期的快照。
 */
export function ProfileVisibilityPanel({
  initial,
}: {
  initial: { comments: boolean; likes: boolean };
}) {
  const toast = useToast();
  const router = useRouter();

  const [value, setValue] = React.useState(initial);
  const [busy, setBusy] = React.useState(false);

  async function save(patch: { comments?: boolean; likes?: boolean }) {
    setBusy(true);

    const result = await setProfileVisibilityAction(patch);

    setBusy(false);

    if (!result.ok) {
      toast.error(result.message);
      return;
    }

    setValue(result.data);
    // 服务端那一份变了，重新取一次 RSC 载荷。
    router.refresh();
  }

  return (
    <div className="space-y-4 rounded-xl border border-border/70 p-5">
      <div>
        <h2 className="text-base font-medium">隐私与数据</h2>
        <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
          主页列出以下内容。关闭后内容保持公开，仅不再列于主页。
        </p>
      </div>

      <div className="flex items-start gap-3">
        <Switch
          id="profile-show-comments"
          checked={value.comments}
          disabled={busy}
          onCheckedChange={(next) => void save({ comments: next })}
          className="mt-0.5"
        />
        <label htmlFor="profile-show-comments" className="text-sm">
          在主页上列出我的评论
        </label>
      </div>

      <div className="flex items-start gap-3">
        <Switch
          id="profile-show-likes"
          checked={value.likes}
          disabled={busy}
          onCheckedChange={(next) => void save({ likes: next })}
          className="mt-0.5"
        />
        <label htmlFor="profile-show-likes" className="text-sm">
          在主页上列出我赞过的内容
        </label>
      </div>
    </div>
  );
}
