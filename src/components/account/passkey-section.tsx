"use client";

import { startAuthentication, startRegistration } from "@simplewebauthn/browser";
import { FingerprintIcon } from "lucide-react";
import * as React from "react";

import { useModal } from "@/components/feedback/modal";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  describeFailure,
  finishPasskeyRegistration,
  listPasskeys,
  removePasskey,
  renamePasskey,
  startPasskeyAssertion,
  startPasskeyRegistration,
  type PasskeySummary,
  type StepUpProof,
} from "@/lib/account/mfa-api";

/**
 * Passkey 的登记与管理。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么要 `@simplewebauthn/browser`，不能自己写那层转换
 * ══════════════════════════════════════════════════════════════════════════
 * 浏览器原生的 `navigator.credentials` 交出的是 `ArrayBuffer`，而服务端认的是
 * base64url JSON。中间那层双向转换手写得出，但**错了没有症状** —— 验证失败只会
 * 报一句与根因无关的错，而人会去怀疑设备、怀疑指纹、怀疑浏览器。
 *
 * 库把那一层收走了，所以这里一次也不碰 `ArrayBuffer`。
 *
 * ── ⚠️ 登记之前可能要证明一次身份 ────────────────────────────────────────
 * 一条新凭据**不会过期** —— 拿到它就等于永久接管这个账号，而这一步的入口只是一
 * 个已登录会话。所以账号**已经有第二因素**时，服务端要求一次 step-up
 * （见 `api/identity/mfa/passkeys/registration/route.ts` 开头那段）。
 *
 * 两种证明看手边有什么，这里两条路都走：
 *   · 开着 TOTP —— 让他输一次验证码。
 *   · 只有 Passkey、没开 TOTP —— 用一把**已有的** Passkey 做一次断言。
 * 两样都没有（第一次开启）时不必证明，否则第一次就成了死锁。
 */

/** 把服务端给的时刻串成一句人话。**只用于显示**。 */
function when(value: string | null): string {
  if (value === null) return "从未使用";

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "时间不明";

  return date.toLocaleDateString();
}

export function PasskeySection({
  /** 这个账号开着 TOTP 没有。决定登记时用哪种证明。 */
  hasTotp,
  /** 已登记的凭据。**由服务端投影下来**，见 `account-security.tsx`。 */
  initial,
}: {
  hasTotp: boolean;
  initial: PasskeySummary[];
}) {
  const modal = useModal();

  /*
    ⚠️ 初值直接用服务端给的那一份，**不在挂载后再去问一次**。

    那样做会多出一段「先空着、再填上」的中间态，而这一块本来就拿得到答案；
    它还会让组件在 effect 里同步改状态，触发一轮多余的渲染。
    之后的每一次改动（登记、改名、移除）才由 `refresh()` 重新取。
  */
  const [passkeys, setPasskeys] = React.useState<PasskeySummary[]>(initial);
  const [busy, setBusy] = React.useState(false);
  const [message, setMessage] = React.useState<string | null>(null);

  /** 输验证码那一步的状态。只有 `hasTotp` 时才用得上。 */
  const [askingCode, setAskingCode] = React.useState(false);
  const [code, setCode] = React.useState("");

  /** 正在改名的凭据 id。改名在这一行里就地做，不弹窗 —— 弹窗那套扁平字段表达不了它。 */
  const [renaming, setRenaming] = React.useState<string | null>(null);
  const [nameDraft, setNameDraft] = React.useState("");

  const refresh = React.useCallback(async () => {
    const result = await listPasskeys();

    if (!result.ok) {
      setMessage(describeFailure(result.failure));
      return;
    }

    setPasskeys(result.data);
  }, []);

  /* ------------------------------------------------------------------ */
  /* 登记                                                                */
  /* ------------------------------------------------------------------ */

  /**
   * 把一次断言包装成 step-up 证明。
   *
   * ⚠️ 它必须在**用户按下去的那一次手势里**跑完 —— 浏览器要求断言与用户手势
   * 有直接关系，中间隔一次网络往返就会失败。所以先取挑战、再立刻 `startAuthentication`。
   */
  async function assertionProof(): Promise<StepUpProof | null> {
    const started = await startPasskeyAssertion();

    if (!started.ok) {
      setMessage(describeFailure(started.failure));
      return null;
    }

    try {
      const response = await startAuthentication({
        optionsJSON: started.data.options,
      });

      return { kind: "assertion", challenge: started.data.challenge, response };
    } catch {
      /*
        用户取消、或者设备上没有可用的凭据 —— 两种到这里同一个样子。
        **不报成错误**：取消是他自己的选择。
      */
      return null;
    }
  }

  /** 真的去登记。`stepUp` 由调用方备好（或明确为不需要）。 */
  async function register(stepUp?: StepUpProof): Promise<void> {
    setBusy(true);
    setMessage(null);

    const started = await startPasskeyRegistration();

    if (!started.ok) {
      setBusy(false);
      setMessage(describeFailure(started.failure));
      return;
    }

    let response: unknown;

    try {
      response = await startRegistration({ optionsJSON: started.data.options });
    } catch {
      setBusy(false);
      return;
    }

    const finished = await finishPasskeyRegistration({
      challenge: started.data.challenge,
      response,
      stepUp,
    });

    setBusy(false);

    if (!finished.ok) {
      setMessage(describeFailure(finished.failure));
      return;
    }

    await refresh();
  }

  async function beginRegistration(): Promise<void> {
    setMessage(null);

    /* 第一关：账号已经有第二因素时先证明一次身份。 */
    if (hasTotp) {
      setCode("");
      setAskingCode(true);
      return;
    }

    if (passkeys.length > 0) {
      const proof = await assertionProof();
      if (proof === null) return;
      await register(proof);
      return;
    }

    await register();
  }

  async function submitCode(): Promise<void> {
    const trimmed = code.trim();

    if (trimmed.length === 0) {
      setMessage("请输入验证器上显示的 6 位数字。");
      return;
    }

    setAskingCode(false);
    await register({ kind: "code", code: trimmed });
  }

  /* ------------------------------------------------------------------ */
  /* 改名与移除                                                          */
  /* ------------------------------------------------------------------ */

  async function saveName(id: string): Promise<void> {
    const trimmed = nameDraft.trim();

    if (trimmed.length === 0) {
      setMessage("名称不能为空。");
      return;
    }

    setBusy(true);
    setMessage(null);

    const result = await renamePasskey(id, trimmed);

    setBusy(false);

    if (!result.ok) {
      setMessage(describeFailure(result.failure));
      return;
    }

    setRenaming(null);
    await refresh();
  }

  async function remove(passkey: PasskeySummary): Promise<void> {
    const confirmed = await modal.confirm({
      variant: "warning",
      title: "移除这把 Passkey",
      /*
        措辞里不写设备限定语（站主 2026-10-13）：通行密钥可以跨设备同步
        （Apple 设备经 iCloud 钥匙串即是一例），移除之后，所有同步到该凭据的设备都
        不能再登录，而不止当初登记的一台。加上设备限定语会把后果说小，也会让用户
        以为其余设备仍然可用。

        提示本身要留：不说后果的话，人不知道点下去会发生什么。
      */
      description: `「${passkey.name}」移除之后，将无法再用该凭据登录本账号。`,
      primaryLabel: "移除",
      cancelLabel: "取消",
    });

    if (!confirmed) return;

    setBusy(true);
    setMessage(null);

    const result = await removePasskey(passkey.id);

    setBusy(false);

    if (!result.ok) {
      setMessage(describeFailure(result.failure));
      return;
    }

    await refresh();
  }

  /* ------------------------------------------------------------------ */

  return (
    <div className="space-y-3 rounded-xl border border-border/70 p-5">
      <div className="flex flex-wrap items-center gap-2">
        <FingerprintIcon aria-hidden className="size-4" />
        <span className="text-sm font-medium">Passkey</span>
        {passkeys.length > 0 ? (
          <Badge variant="outline">{passkeys.length} 个</Badge>
        ) : null}
      </div>

      <p className="text-xs leading-relaxed text-muted-foreground">
        使用设备的指纹、面容或安全密钥登录。
      </p>

      {passkeys.length === 0 ? (
        <p className="text-xs text-muted-foreground">还没有添加 Passkey。</p>
      ) : (
        <ul className="space-y-2">
          {passkeys.map((passkey) => (
            <li
              key={passkey.id}
              className="flex flex-wrap items-center gap-2 rounded-lg border border-border/70 px-3 py-2"
            >
              {renaming === passkey.id ? (
                <>
                  <Input
                    value={nameDraft}
                    onChange={(event) => setNameDraft(event.target.value)}
                    className="h-8 max-w-48"
                    autoFocus
                  />
                  <Button
                    size="sm"
                    disabled={busy}
                    onClick={() => void saveName(passkey.id)}
                  >
                    保存
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => setRenaming(null)}
                  >
                    取消
                  </Button>
                </>
              ) : (
                <>
                  <span className="text-sm">{passkey.name}</span>
                  {passkey.backedUp ? (
                    <Badge variant="outline">已同步</Badge>
                  ) : null}
                  <span className="text-xs text-muted-foreground">
                    {when(passkey.lastUsedAt)}用过
                  </span>
                  <span className="ml-auto flex gap-1">
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => {
                        setRenaming(passkey.id);
                        setNameDraft(passkey.name);
                      }}
                    >
                      改名
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={busy}
                      onClick={() => void remove(passkey)}
                    >
                      移除
                    </Button>
                  </span>
                </>
              )}
            </li>
          ))}
        </ul>
      )}

      {askingCode ? (
        <div className="space-y-2 rounded-lg border border-border/70 p-3">
          <p className="text-xs leading-relaxed text-muted-foreground">
            登记一把新 Passkey 等于给账号再加一条永久钥匙，所以需要先用验证器证明一次身份。
          </p>
          <div className="flex gap-2">
            <Input
              value={code}
              onChange={(event) => setCode(event.target.value)}
              placeholder="6 位数字"
              inputMode="numeric"
              autoComplete="one-time-code"
              className="h-8 max-w-32"
            />
            <Button size="sm" disabled={busy} onClick={() => void submitCode()}>
              继续
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setAskingCode(false)}>
              取消
            </Button>
          </div>
        </div>
      ) : (
        <Button
          size="sm"
          variant="outline"
          disabled={busy}
          onClick={() => void beginRegistration()}
        >
          {busy ? "添加中…" : "添加 Passkey"}
        </Button>
      )}

      {message !== null ? (
        <p className="text-xs leading-relaxed text-destructive">{message}</p>
      ) : null}
    </div>
  );
}
