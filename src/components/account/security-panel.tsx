"use client";

import { ShieldCheckIcon, TriangleAlertIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { QRCodeSVG } from "qrcode.react";
import * as React from "react";

import { useModal } from "@/components/feedback/modal";
import { useToast } from "@/components/feedback/toast";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { CopyButton } from "@/components/ui/copy-button";
import { Input } from "@/components/ui/input";
import {
  confirmTotpEnrollment,
  describeFailure,
  disableTotp,
  regenerateRecoveryCodes,
  startTotpEnrollment,
  type MfaResult,
  type PasskeySummary,
  type TotpEnrollment,
} from "@/lib/account/mfa-api";
import { PasskeySection } from "./passkey-section";

/**
 * 「账户安全」—— 第二因素。
 *
 * ⚠️ 这是**前台**那一页（`/account/.../settings`）。后台那两页按站主口径**不做**。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  站主定的「严格」模式，以及它给界面带来的**一条硬要求**
 * ══════════════════════════════════════════════════════════════════════════
 * 站主选的是「一枚凭据都验不过 → **拒绝登录**」。它的后果是：丢了手机 = 账号丢失，
 * 因为「进后台重置 2FA」本身要先过 2FA（死循环）。冰糖为此要做一条宿主机脚本
 * （`pnpm mfa:reset`）当退路，但那**不是用户自己能走的路**。
 *
 * 所以在界面上，**恢复码剩余数量是必须显眼的** —— 严格模式下它是用户唯一的自救工具，
 * 而且用完就没有了。这一条不是排版偏好，是那个选择的直接推论。
 *
 * ── 一次性值都不进这张面板的常驻状态 ────────────────────────────────────
 * 密钥、`otpauth://` 链接、恢复码：库里存的分别是密文与散列，**读不回来**。
 * 所以它们只在「刚刚生成」的那一瞬间出现在弹窗里，关掉就没有第二次。
 */

export type SecuritySummary = {
  totpEnabled: boolean;
  /** 生成过密钥但还没验过码 —— 界面要能看出「上一次没开完」。 */
  totpPending: boolean;
  recoveryCodesRemaining: number;
  passkeys: number;
  /** 已登记的凭据。取数在服务端做，这里只拿结果（见 `account-security.tsx`）。 */
  passkeyList: PasskeySummary[];
};

export function SecurityPanel({ summary }: { summary: SecuritySummary }) {
  return (
    <section className="space-y-6">
      <header>
        <h2 className="text-lg font-semibold tracking-tight">账户安全</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          开启后，登录时在密码之外再验证一次。
        </p>
      </header>

      <TotpSection summary={summary} />
      <PasskeySection
        hasTotp={summary.totpEnabled}
        initial={summary.passkeyList}
      />
    </section>
  );
}

/* -------------------------------------------------------------------------- */
/* 双重验证（TOTP）                                                            */
/* -------------------------------------------------------------------------- */

/**
 * 「其他设备已退出登录」那句话 —— 开与关双重验证之后都可能要说。
 *
 * 服务端在成功之后会作废该账号**除了当前浏览器以外**的会话，返回撤掉了几条。
 *
 * ⚠️ **一条都没有时返回 `null`，不返回一句套话。** 说「其他设备已退出登录」
 * 而其实一台都没有，是一句看起来像确认、实际什么也没发生的话；它会稀释掉
 * 真正有事时的那一句。调用方按自己的场合决定要不要给一个替代说法。
 */
function revokedNotice(revoked: number): string | null {
  if (revoked <= 0) return null;

  return `其他设备上的 ${revoked} 处登录已退出，本机保持登录。`;
}

function TotpSection({ summary }: { summary: SecuritySummary }) {
  const toast = useToast();
  const modal = useModal();
  const router = useRouter();

  const [enrollment, setEnrollment] = React.useState<TotpEnrollment | null>(null);
  const [busy, setBusy] = React.useState(false);

  /*
    ⚠️ 一次只允许一个弹窗（`ModalProvider` 的性质）。

    所以「显示恢复码」**不能**写在某个确认弹窗的 `onPrimary` 里 —— `open()` 会把还
    开着的那一个结算成 cancel，新的那个会被立刻结算掉，一闪而过。
    正确形状是：先 `await` 完前一个，再开下一个。
  */
  async function showRecoveryCodesOnce(
    codes: string[],
    title: string,
    notice?: string,
  ) {
    await modal.open({
      size: "md",
      variant: "info",
      title,
      description:
        "以下恢复码只显示这一次。请抄录或存入密码管理器。手机丢失时，可用恢复码登录。",
      content: (
        <>
          <ul className="grid grid-cols-2 gap-2">
            {codes.map((code) => (
              <li
                key={code}
                className="rounded-lg border border-border/70 bg-muted/50 p-2 text-center font-mono text-xs"
              >
                {code}
              </li>
            ))}
          </ul>
          {notice ? (
            <p className="mt-3 text-xs leading-relaxed text-muted-foreground">
              {notice}
            </p>
          ) : null}
        </>
      ),
      primaryLabel: "我已保存",
    });
  }

  /** 统一处理「失败 → 一句人话」，并把成功之后的重取收在一处。 */
  async function run<T>(
    action: () => Promise<MfaResult<T>>,
    onSuccess: (data: T) => Promise<void> | void,
  ) {
    setBusy(true);
    const result = await action();
    setBusy(false);

    if (!result.ok) {
      toast.error(describeFailure(result.failure));
      return;
    }

    await onSuccess(result.data);
    // 服务端那一份状态变了，重新取一次 RSC 载荷。**不是 `revalidatePath`** ——
    // 这些页面都是动态渲染，那个调用什么也不会做。
    router.refresh();
  }

  /* --------------------------- 还没开启：开户 --------------------------- */

  if (!summary.totpEnabled) {
    return (
      <div className="space-y-4 rounded-xl border border-border/70 p-5">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-medium">双重验证</span>
          <Badge variant="outline">未开启</Badge>
        </div>

        {summary.totpPending ? (
          <p className="flex items-start gap-2 text-xs leading-relaxed text-[#9e6a03] dark:text-[#d29922]">
            <TriangleAlertIcon aria-hidden className="mt-0.5 size-3.5 shrink-0" />
            <span>
              上一次设置未完成。继续设置会生成新的密钥。
            </span>
          </p>
        ) : null}

        {enrollment ? (
          <EnrollmentWizard
            enrollment={enrollment}
            busy={busy}
            onCancel={() => setEnrollment(null)}
            onConfirm={(code) =>
              run(
                () => confirmTotpEnrollment(code),
                async ({ recoveryCodes, revokedSessions }) => {
                  setEnrollment(null);
                  await showRecoveryCodesOnce(
                    recoveryCodes,
                    "双重验证已开启",
                    revokedNotice(revokedSessions) ?? undefined,
                  );
                },
              )
            }
          />
        ) : (
          <>
            <p className="text-xs leading-relaxed text-muted-foreground">
              开启后，登录时需输入验证器应用生成的 6 位验证码。
            </p>

            <Button
              size="sm"
              disabled={busy}
              onClick={() =>
                void run(startTotpEnrollment, (data) => setEnrollment(data))
              }
            >
              {busy ? "正在生成…" : "开启双重验证"}
            </Button>
          </>
        )}
      </div>
    );
  }

  /* ---------------------------- 已开启：管理 ---------------------------- */

  return (
    <div className="space-y-4 rounded-xl border border-border/70 p-5">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-medium">双重验证</span>
        <Badge variant="secondary" className="gap-1">
          <ShieldCheckIcon aria-hidden className="size-3" />
          已开启
        </Badge>
      </div>

      {/*
        ⚠️ 这一行是站主「严格」口径的直接推论，不是装饰。

        严格模式下（一枚凭据都验不过就拒绝登录），**恢复码是唯一的自救工具**，
        而它用完就没。所以剩余数量必须一眼看得见 —— 而「0 枚」要更醒目，
        因为那意味着**现在丢了手机就进不来了**。
      */}
      <p
        className={
          summary.recoveryCodesRemaining === 0
            ? "text-xs font-medium text-destructive"
            : "text-xs text-muted-foreground"
        }
      >
        剩余 <strong className="font-semibold">{summary.recoveryCodesRemaining}</strong> 个恢复码
        {summary.recoveryCodesRemaining === 0
          ? "。请重新生成。"
          : "。手机丢失时，可用恢复码登录。"}
      </p>

      <ManageAction
        label="重新生成恢复码"
        hint="生成一批新的恢复码，此前的全部失效。"
        busy={busy}
        renderInput={(value, setValue) => (
          <Input
            value={value}
            onChange={(event) => setValue(event.target.value)}
            inputMode="text"
            autoComplete="one-time-code"
            placeholder="验证器上的 6 位数，或一枚恢复码"
          />
        )}
        onSubmit={(code) =>
          run(
            () => regenerateRecoveryCodes(code),
            ({ recoveryCodes }) =>
              showRecoveryCodesOnce(recoveryCodes, "新的恢复码"),
          )
        }
      />

      <ManageAction
        label="关闭双重验证"
        hint="关闭后，登录时只验证密码。"
        destructive
        busy={busy}
        renderInput={(value, setValue) => (
          <Input
            value={value}
            onChange={(event) => setValue(event.target.value)}
            inputMode="text"
            autoComplete="one-time-code"
            placeholder="验证器上的 6 位数，或一枚恢复码"
          />
        )}
        onSubmit={(code) =>
          run(
            () => disableTotp(code),
            ({ revokedSessions }) => {
              toast.success(
                "双重验证已关闭",
                revokedNotice(revokedSessions) ?? "本机保持登录。",
              );
            },
          )
        }
      />
    </div>
  );
}

/* -------------------------------------------------------------------------- */

/**
 * 两个管理动作共用的外壳：一个按钮 → 展开一个输入框 + 提交。
 *
 * 做成一个组件是因为它们的形状**逐字一样**，只差文案与动作 —— 写两遍的话，
 * 「输入框什么时候清空」「失败之后还展不展开」这类细节迟早会两处不一致。
 */
function ManageAction({
  label,
  hint,
  destructive = false,
  busy,
  renderInput,
  onSubmit,
}: {
  label: string;
  hint: string;
  destructive?: boolean;
  busy: boolean;
  renderInput: (
    value: string,
    setValue: (next: string) => void,
  ) => React.ReactNode;
  onSubmit: (code: string) => Promise<void>;
}) {
  const [open, setOpen] = React.useState(false);
  const [value, setValue] = React.useState("");

  if (!open) {
    return (
      <div className="flex flex-wrap items-center gap-2">
        <Button
          size="sm"
          variant={destructive ? "outline" : "outline"}
          className={destructive ? "text-destructive" : undefined}
          onClick={() => setOpen(true)}
        >
          {label}
        </Button>
        <span className="text-xs text-muted-foreground">{hint}</span>
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <p className="text-xs text-muted-foreground">
        {label}之前要现场证明一次身份。{hint}
      </p>

      <div className="flex flex-wrap items-center gap-2">
        <div className="min-w-56 flex-1">{renderInput(value, setValue)}</div>

        <Button
          size="sm"
          variant={destructive ? "destructive" : "default"}
          disabled={busy || value.trim() === ""}
          onClick={() => void onSubmit(value.trim()).then(() => setValue(""))}
        >
          {busy ? "处理中…" : "确认"}
        </Button>

        <Button
          size="sm"
          variant="ghost"
          onClick={() => {
            setOpen(false);
            setValue("");
          }}
        >
          取消
        </Button>
      </div>
    </div>
  );
}

/** 开户向导：二维码 + 手动密钥 + 确认码。 */
function EnrollmentWizard({
  enrollment,
  busy,
  onCancel,
  onConfirm,
}: {
  enrollment: TotpEnrollment;
  busy: boolean;
  onCancel: () => void;
  onConfirm: (code: string) => void;
}) {
  const [code, setCode] = React.useState("");

  return (
    <div className="space-y-4 border-t border-border/70 pt-4">
      <p className="text-xs leading-relaxed text-muted-foreground">
        使用验证器应用扫描下方二维码。无法扫描时，请手动输入右侧的密钥。
      </p>

      <div className="flex flex-wrap items-start gap-5">
        <div className="rounded-xl border border-border/70 bg-white p-3">
          {/* 二维码的底色必须是白的 —— 深色主题下透明底会让部分验证器扫不出来。 */}
          <QRCodeSVG value={enrollment.otpauthUri} size={148} />
        </div>

        <div className="min-w-0 flex-1 space-y-2">
          <p className="text-[11px] tracking-[0.08em] text-muted-foreground">
            手动输入的密钥
          </p>
          <div className="flex items-start gap-2">
            <code className="min-w-0 flex-1 break-all rounded-lg border border-border/70 bg-muted/50 p-3 font-mono text-xs">
              {enrollment.formattedSecret}
            </code>
            <CopyButton value={enrollment.secret} label="复制密钥" withText />
          </div>
        </div>
      </div>

      <div className="space-y-2">
        <p className="text-xs text-muted-foreground">
          填入验证器显示的 6 位数，把这一步走完：
        </p>

        <div className="flex flex-wrap items-center gap-2">
          <Input
            value={code}
            onChange={(event) => setCode(event.target.value)}
            inputMode="numeric"
            autoComplete="one-time-code"
            placeholder="6 位数"
            className="max-w-40"
          />

          <Button
            size="sm"
            disabled={busy || code.trim() === ""}
            onClick={() => onConfirm(code.trim())}
          >
            {busy ? "正在验证…" : "确认并开启"}
          </Button>

          <Button size="sm" variant="ghost" onClick={onCancel}>
            取消
          </Button>
        </div>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Passkey                                                                     */
/* -------------------------------------------------------------------------- */

/*
  ⚠️ 面板本体在 `./passkey-section.tsx` —— 它是**独立一个文件**，因为它要用
  `@simplewebauthn/browser`，而那个包只该进这一个客户端的边界。
  上面已经 import 进来了，这里不再转出。
*/
