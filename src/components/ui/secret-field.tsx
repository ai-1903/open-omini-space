"use client";

import { KeyRoundIcon, TrashIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import * as React from "react";

import { useModal } from "@/components/feedback/modal";
import { useToast } from "@/components/feedback/toast";
import { Input } from "@/components/ui/input";
import { FormField } from "@/components/ui/form-field";
import { clearSettingSecretAction } from "@/lib/actions/settings";

/**
 * 只写字段：密码框 + 一个「重置密钥」按钮。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  输入框**永远是空的**，那不是 bug
 * ══════════════════════════════════════════════════════════════════════════
 * 存进去的值不回显，所以这里看不到它。能让它保持「看不见但知道有没有」的是下面那行
 * 状态提示（`hasStoredValue`），而那个布尔值是服务端单独传下来的 —— 它从值推不出来。
 *
 * ── 这个空框只有**一个**含义：不修改 ──────────────────────────────────────
 * 提交时留空 = 别动它。没有第二种解释，因为「清空」根本不走表单 —— 它由下面那个
 * 按钮经一个**独立**的动作完成。
 *
 * 这两件事挤进同一个提交的话，就得额外带一个隐藏字段才分得开（都是空框），而那是个
 * 绕路：两条语义不同的路本来就不该共用一个提交。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  重置为什么是「弹窗确认 + 即时生效」，而不是「标记一下、等保存」
 * ══════════════════════════════════════════════════════════════════════════
 * 站主定的。两个理由：
 *
 *   1. **它是个危险动作**，不该跟着一次普通保存顺带发生。保存那一栏的预期是「把我改的
 *      存上」，而不是「顺便把一个我没碰过的密钥删了」。
 *   2. **弹窗给它一个反悔的窗口。** 标记成「保存后清除」的话，站主可能已经忘了自己
 *      标过，然后在半小时后的一次无关保存里把它抹掉 —— 而且没有任何提示。
 *
 * ── 弹窗用全站的 `useModal` ──────────────────────────────────────────────
 * 这里原先用的是 `ui/alert-dialog` 那套原语，而**全站别处没有一个人用它** —— 弹窗体系
 * 是 `components/feedback/modal.tsx`（当年那次「弹窗体系与仪表盘重构」定下来的）。
 * 站主 2026-09-11 指出这一点：不要重复造轮子。
 *
 * 所以这里换成 `modal.confirm({ variant: "warning" })` —— 那一档的语义正是「主要按钮
 * 是破坏性的」，与「重置」相符。顺带白拿两样东西：焦点陷阱与 Esc 的行为与全站一致，
 * 以及一个已经写好的、只在必要处才出现的二次按钮槽位。
 */
export function SecretField({
  id,
  name,
  label,
  hint,
  value,
  hasStoredValue,
  onChange,
}: {
  id: string;
  /** 设置键。表单字段名与重置动作的入参都是它。 */
  name: string;
  label: string;
  hint?: string;
  /** 正在输入的新值。**初始永远是空串。** */
  value: string;
  /** 服务端是否已有存下的值。只用来显示提示，不承载那个值本身。 */
  hasStoredValue: boolean;
  onChange: (value: string) => void;
}) {
  const toast = useToast();
  const modal = useModal();
  const router = useRouter();

  const [pending, setPending] = React.useState(false);

  const clear = async () => {
    const confirmed = await modal.confirm({
      size: "sm",
      variant: "warning",
      title: "重置此密钥？",
      description:
        "清空之后，这一家验证服务会立刻不可用，直到你填入新的密钥。这一步无法撤销。",
      primaryLabel: "确认重置",
      cancelLabel: "取消",
    });

    if (!confirmed) return;

    setPending(true);
    try {
      const result = await clearSettingSecretAction(name);

      if (result.ok) {
        toast.success("密钥已重置");
        /*
          让服务端重新渲染这一页。

          `clearSettingSecretAction` 里调了 `revalidatePath`，但直接调用 server action
          时客户端手里的那棵 React 树不会自己更新 —— 没有这一句，状态提示会停在
          「已有密钥」，而库里其实已经空了。
        */
        router.refresh();
      } else {
        toast.error("重置失败", result.message);
      }
    } finally {
      setPending(false);
    }
  };

  return (
    <FormField id={id} label={label} description={hint}>
      <div className="flex items-center gap-2">
        <Input
          id={id}
          name={name}
          type="password"
          autoComplete="off"
          // 密码管理器不该把站点密钥当成登录口令存下来。
          data-1p-ignore
          aria-describedby={hint ? `${id}-description` : undefined}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          placeholder={hasStoredValue ? "已设置（留空表示不修改）" : "尚未设置"}
        />

        <button
          /*
            `type="button"` 不能省：它在保存表单里，默认值是 `submit` ——
            点一下会把整个设置表单提交掉，而那不是这个按钮的意思。
          */
          type="button"
          disabled={!hasStoredValue || pending}
          onClick={() => void clear()}
          className="flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md px-2.5 py-1.5 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:pointer-events-none disabled:opacity-40"
        >
          <TrashIcon className="size-3.5" />
          {pending ? "正在重置…" : "重置密钥"}
        </button>
      </div>

      <p className="mt-1.5 flex items-center gap-1 text-[11px] text-muted-foreground">
        <KeyRoundIcon className="size-3" />
        {hasStoredValue
          ? "已有密钥。留空保存不会改动它。"
          : "还没有设置密钥。"}
      </p>
    </FormField>
  );
}
