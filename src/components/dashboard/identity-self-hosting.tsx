"use client";

import { AlertTriangleIcon, CheckIcon, RefreshCwIcon, ShieldCheckIcon } from "lucide-react";
import { useRouter } from "next/navigation";

import { useModal } from "@/components/feedback/modal";
import { useToast } from "@/components/feedback/toast";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { CopyButton } from "@/components/ui/copy-button";
import {
  provisionSelfHostingAction,
  rotateSelfSecretAction,
} from "@/lib/actions/identity-console";
import { IDENTITY_NAME } from "@/lib/brand";
import type { SelfHostingState } from "@/lib/identity/self-hosting";

/**
 * 「本站自身」那条 —— 密钥管理页的置顶项。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  这一块真正要回答的问题只有一个：**那两半是不是同一个 secret**
 * ══════════════════════════════════════════════════════════════════════════
 * 站主拍板选了 A（自调用走 OIDC），于是本站**既是 IdP 又是自己的第一个客户端**，
 * 同一条 secret 有两份存法：
 *
 *   `identity_clients` 的 `is_system` 行 → **哈希**（作为 IdP 时验证）
 *   `identity_interkeys` 的 `outbound` 行 → **密文**（作为客户端时出示）
 *
 * 两处不一致时（轮换做到一半失败、有人手工动过一边、换了 SYSTEM_KEY 导致密文
 * 解不开），从站登录会**一直失败**，而症状看不出是密钥的问题。
 *
 * **所以这个页面存在的意义就是让那件事看得见。** 数字和按钮都是次要的 ——
 * `secretsMatch === false` 那一屏才是它真正的工作。
 *
 * ── 为什么没有「注入本站用户中心」按钮 ──────────────────────────────────
 * 站主原话里那是两件事（轮换 + 注入），但物理上它**是一个动作的两半**：
 * 写哈希与写密文必须在同一个事务里，中途停下就是上面那个坏状态。
 * 所以「注入」不是可选的第二步，也就没有按钮 —— 轮换那一下就是注入。
 */

export function IdentitySelfHosting({ state }: { state: SelfHostingState }) {
  const toast = useToast();
  const modal = useModal();
  const router = useRouter();

  async function provision() {
    const result = await provisionSelfHostingAction();

    if (!result.ok) {
      toast.error(result.message);
      return;
    }

    router.refresh();

    if (!result.data.created) {
      toast.success("本站自调用已配置完成，未作改动。");
      return;
    }

    if (result.data.clientSecret) {
      await showSecretOnce(result.data.clientSecret, "本站自调用已建立");
    } else {
      toast.success("本站自调用已建立。");
    }
  }

  async function showSecretOnce(secret: string, title: string) {
    await modal.open({
      size: "md",
      variant: "info",
      title,
      description:
        "本站作为客户端使用的 client secret。仅显示一次，关闭后无法再次查看。",
      content: (
        <div className="space-y-2">
          <div className="flex items-start gap-2">
            <code className="min-w-0 flex-1 break-all rounded-lg border border-border/70 bg-muted/50 p-3 font-mono text-xs">
              {secret}
            </code>
            <CopyButton value={secret} label="复制密钥" withText />
          </div>
        </div>
      ),
      primaryLabel: "我已保存",
    });
  }

  async function rotate() {
    /*
      ⚠️ 确认与「展示新密钥」**分成两步**，不能把后者写进 `onPrimary`。
      `ModalProvider` 一次只持有一个弹窗，`open()` 会把还开着的那个结算成 cancel
      并把 resolver 换成新的 —— 写在回调里的话，新弹窗会被那句 primary 立刻结算掉，
      一闪而过。而那正是「只显示一次」的那一次。
    */
    const confirmed = await modal.confirm({
      variant: "warning",
      title: "轮换本站自身的密钥？",
      description:
        "两处凭据将一并更换。旧密钥立即失效；本站自身的登录将在下一次请求时使用新密钥。",
      primaryLabel: "轮换",
    });

    if (!confirmed) return;

    const result = await rotateSelfSecretAction();
    if (!result.ok) {
      toast.error(result.message);
      return;
    }

    router.refresh();
    await showSecretOnce(result.data.clientSecret, "新的密钥，请保存");
  }

  /* ----------------------------- 还没配过 ------------------------------ */
  if (!state.provisioned) {
    return (
      <div className="bg-card rounded-xl border border-dashed border-border/70 p-5">
        <p className="text-sm font-medium">本站自身的自调用尚未建立</p>
        <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
          启用主站模式时将自动建立。
          建立完成之前，本站用户中心无法连接{IDENTITY_NAME}。
        </p>

        <p className="mt-2 text-xs text-muted-foreground">
          也可以在本页直接建立。先建立再到「运行模式」启用主站，不会重复建立。
        </p>

        <Button size="sm" className="mt-4" onClick={() => void provision()}>
          建立本站自调用
        </Button>
      </div>
    );
  }

  /* ------------------------------ 配好了 ------------------------------- */
  const healthy = state.secretsMatch === true;

  return (
    <div
      className={
        healthy
          ? "bg-card rounded-xl border border-border/70 p-5"
          : "rounded-xl border border-dashed border-destructive/50 bg-destructive/5 p-5"
      }
    >
      <div className="flex flex-wrap items-center gap-2">
        <ShieldCheckIcon
          aria-hidden
          className={
            healthy
              ? "size-4 shrink-0 text-muted-foreground"
              : "size-4 shrink-0 text-destructive"
          }
        />

        <span className="text-sm font-medium">本站（个人空间）</span>
        <Badge variant="secondary">锁定</Badge>

        {/* 两半一致 / 不一致 —— 这一页最要紧的一个判断。 */}
        {healthy ? (
          <Badge variant="outline" className="gap-1">
            <CheckIcon aria-hidden className="size-3" />
            密钥两处一致
          </Badge>
        ) : (
          <Badge variant="destructive" className="gap-1">
            <AlertTriangleIcon aria-hidden className="size-3" />
            密钥两处不一致
          </Badge>
        )}
      </div>

      {!healthy ? (
        <div className="mt-3 space-y-1.5 text-xs leading-relaxed">
          <p className="font-medium text-destructive">
            本站作为 IdP 保存的哈希与作为客户端出示的密文不是同一个 secret。
          </p>
          <p className="text-muted-foreground">
            本站自身的登录将持续失败。
            <strong className="font-medium">轮换密钥可将两处一并修复。</strong>
          </p>
        </div>
      ) : (
        <p className="mt-3 text-xs leading-relaxed text-muted-foreground">
          本站既是{IDENTITY_NAME}，也是自身的第一个客户端。
          本凭据以哈希（验证）与密文（出示）两种形式保存，当前为同一个 secret。
        </p>
      )}

      <dl className="mt-4 grid gap-2 text-xs sm:grid-cols-2">
        <div className="flex items-center gap-2">
          <dt className="text-muted-foreground">App ID</dt>
          <dd className="flex min-w-0 items-center gap-1">
            <code className="truncate font-mono">{state.clientId}</code>
            {state.clientId ? (
              <CopyButton value={state.clientId} label="复制 App ID" />
            ) : null}
          </dd>
        </div>
      </dl>

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <Button size="sm" variant="outline" onClick={() => void rotate()}>
          <RefreshCwIcon className="size-4" />
          轮换密钥
        </Button>

        <span className="text-xs text-muted-foreground">
          轮换将同时更新两处凭据。
        </span>
      </div>

      {/*
        站主原话里「轮换」与「一键注入」听起来是两步，所以这里明说它们是一步 ——
        否则站长会在这页上找一个不存在的按钮。
      */}
      <p className="mt-3 text-xs leading-relaxed text-muted-foreground">
        本页没有单独的「注入本站用户中心」按钮：
        注入与写入哈希须同时完成，中途停止将导致不一致状态。
      </p>
    </div>
  );
}
