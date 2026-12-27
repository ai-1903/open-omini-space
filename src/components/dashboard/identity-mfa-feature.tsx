"use client";

import { TriangleAlertIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import * as React from "react";

import { useToast } from "@/components/feedback/toast";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { setMfaFeatureAction } from "@/lib/actions/identity-console";
import type { MfaFeatureId } from "@/lib/identity/console/mfa-features";

/**
 * 第二因素的一个**总开关** —— 双重验证那一页与 Passkey 那一页共用这一块。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  这一页最要紧的不是那个开关，是**说清关掉它意味着什么**
 * ══════════════════════════════════════════════════════════════════════════
 *
 * 站主 2026-09-13 定的语义是「**全站不再要求，含已经开了的人**（凭据保留）」。
 *
 * ⚠️ 这与人第一眼看到「关闭双重验证」时的猜测**很可能不一样** —— 多数人会以为
 * 那只影响「能不能新开」。所以下面那段说明是这一页的**必要部分**，不是装饰：
 * 关掉的那一刻，每一个开着它的账号都退回只靠口令。
 *
 * 📌 与 `identity-mode.tsx` 那条教训同源：**一个看起来像总开关、实际只管一半的
 * 开关，比没有这个开关更坏** —— 站长会以为自己已经处理好了。
 *
 * ── 为什么做成「改完点保存」而不是即时生效 ──────────────────────────────
 * 与这一组其余页面一致（模式那一页也是选完点保存）。而且这是一次
 * **降低全站安全等级**的动作，多一步确认是合适的。
 *
 * ── 保存后 `router.refresh()` ───────────────────────────────────────────
 * 不是 `revalidatePath` —— 身份中心这十几页都是动态渲染，
 * 而 `revalidatePath` 在这里什么都不做（见 `actions/identity-console.ts` 头部）。
 */
export function IdentityMfaFeature({
  feature,
  label,
  description,
  onCopy,
  offCopy,
  enabled,
}: {
  feature: MfaFeatureId;
  label: string;
  /** 开着的状态下，这一枚第二因素是干什么的。 */
  description: string;
  /** 关掉之后会发生什么 —— **必须具体**，见上面那段。 */
  onCopy: string;
  offCopy?: string;
  enabled: boolean;
}) {
  const toast = useToast();
  const router = useRouter();

  const [value, setValue] = React.useState(enabled);
  const [pending, setPending] = React.useState(false);

  const dirty = value !== enabled;

  async function save() {
    setPending(true);

    const result = await setMfaFeatureAction({ feature, enabled: value });

    setPending(false);

    if (!result.ok) {
      toast.error(result.message);
      return;
    }

    toast.success(value ? `已启用${label}。` : `已停用${label}。`);
    router.refresh();
  }

  return (
    <div className="space-y-6">
      <div className="bg-card flex items-start justify-between gap-4 rounded-xl border border-border/70 p-4">
        <div className="min-w-0">
          <Label htmlFor={`mfa-feature-${feature}`}>启用{label}</Label>
          <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
            {description}
          </p>
        </div>

        <Switch
          id={`mfa-feature-${feature}`}
          checked={value}
          onCheckedChange={setValue}
          className="mt-0.5"
        />
      </div>

      {/*
        ⚠️ 这一段在**停用时**才显示，而且用语义色「警告」——
        它是这一页存在的理由：把「关闭」这件事的真实后果说出来。
      */}
      {!value ? (
        <div className="flex items-start gap-2.5 rounded-xl border border-warning/30 bg-warning/10 p-4 text-sm">
          <TriangleAlertIcon
            className="mt-0.5 size-4 shrink-0 text-warning"
            aria-hidden
          />
          <p className="min-w-0 leading-relaxed">{offCopy ?? onCopy}</p>
        </div>
      ) : null}

      {value ? (
        <p className="text-xs leading-relaxed text-muted-foreground">{onCopy}</p>
      ) : null}

      <div className="flex flex-wrap items-center gap-3">
        <Button onClick={() => void save()} disabled={!dirty || pending}>
          {pending ? "保存中…" : "保存"}
        </Button>

        {dirty ? (
          <span className="text-xs text-muted-foreground">
            尚未保存。当前选择为「{value ? "启用" : "停用"}」。
          </span>
        ) : (
          <span className="text-xs text-muted-foreground">与已保存的一致。</span>
        )}
      </div>
    </div>
  );
}
