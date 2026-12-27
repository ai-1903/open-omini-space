"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";

import { unlockButterflyLockAction } from "@/lib/actions/butterfly-lock";

/**
 * 解锁页那张表单 —— **它的样子是一个普通的后台口令界面**。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 伪装是站主 2026-09-12 定的，它承担着一件具体的事
 * ══════════════════════════════════════════════════════════════════════════
 *
 * `/dashboard/**` 下**所有人的请求**都会被送到这一页（那是需求：这个页面就是在
 * 后台自动跳转过去的）。于是问题变成：一个摸到后台的陌生人会看到什么？
 *
 *   ✗ 「本站已锁定，请输入恢复密钥」 —— 等于把「本站用什么姿势锁着」告诉他，
 *     而且「恢复密钥」四个字会引来对着它猜的人。
 *   ✓ 「需要输入密码」—— 他看到的是一张**普通到不值得多看一眼**的口令页。
 *
 * 所以这一页：**不套后台外壳、不显示任何和解锁有关的名词、不显示站点背景**，
 * 只有深灰底、白字、一个半透明的输入框。文案一律说「密码」。
 *
 * ⚠️ 这**不是**安全边界，只是不主动泄露。真正的边界是那串值本身：
 * 80 bit 的熵，而限流在 Server Action 里（见 `lib/actions/butterfly-lock.ts`）。
 *
 * ⚠️ 提交必须走 **Server Action**：解开的钥匙进的是那个进程的内存，
 * 在渲染里调它「会成功」但下一个请求又不认。
 */

export type ButterflyUnlockState = {
  /**
   * `hasRecoveryWrap` 为假 = 钥匙环里**连那一份包着的都没有**。
   * 那不是「等你来输」，是配置坏了。
   */
  hasRecoveryWrap: boolean;
  /** 站点名。伪装要靠它 —— 一张什么都不显示的口令页反而可疑。 */
  siteTitle: string;
};

export function ButterflyUnlock({ state }: { state: ButterflyUnlockState }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  function submit(formData: FormData) {
    setError(null);

    startTransition(async () => {
      const result = await unlockButterflyLockAction(formData);

      if (!result.ok) {
        setError(result.message);
        return;
      }

      /*
        ⚠️ 正常情况下**走不到这里** —— 服务端在成功那一支里 `redirect("/dashboard")`，
        那会直接变成一次导航（见 action 末尾那段为什么不让客户端来跳）。

        留着这一支是兜底：万一哪天那边改成返回结果而不是 redirect，
        至少不会停在这一页上不动。
      */
      setDone(true);
      router.refresh();
    });
  }

  /*
    ⚠️ 这一支**不能也伪装**。

    它是「钥匙环里那一份根本不在」—— 填什么都没用。装作一个正常的口令页，
    会让唯一能处理它的人（站长）一直对着它重试，而真正该做的是去翻备份。
    伪装是为了**不主动泄露**，不是为了骗自己人。
  */
  if (!state.hasRecoveryWrap) {
    return (
      <main className="flex min-h-dvh flex-col items-center justify-center bg-zinc-900 px-6 text-white">
        <div className="w-full max-w-sm space-y-3">
          <h1 className="text-base font-medium">本机无法打开站点数据</h1>
          <p className="text-sm leading-relaxed text-white/70">
            密钥库中不存在可恢复此项的凭据。此页的输入均无效，需从备份恢复。
          </p>
        </div>
      </main>
    );
  }

  return (
    <main className="flex min-h-dvh flex-col items-center justify-center bg-zinc-900 px-6 text-white">
      <div className="w-full max-w-xs space-y-6">
        {/* 站点名。一张什么都没有的口令页反而可疑，所以它要有。 */}
        <h1 className="text-center text-sm tracking-wide text-white/70">
          {state.siteTitle}
        </h1>

        <form action={submit} className="space-y-3">
          <label htmlFor="key" className="sr-only">
            密码
          </label>
          <input
            id="key"
            name="key"
            type="password"
            autoComplete="off"
            spellCheck={false}
            autoFocus
            required
            placeholder="密码"
            aria-label="密码"
            className="w-full rounded-lg border border-white/15 bg-white/10 px-3 py-2 text-sm text-white outline-none placeholder:text-white/40 focus:border-white/40"
          />

          {error && (
            <p className="text-xs leading-relaxed text-red-300">{error}</p>
          )}

          {done && (
            <p className="text-xs leading-relaxed text-white/70">
              正在进入…
            </p>
          )}

          <button
            type="submit"
            disabled={pending}
            className="w-full rounded-lg bg-white/15 py-2 text-sm text-white transition-colors hover:bg-white/25 disabled:opacity-50"
          >
            {pending ? "请稍候…" : "进入"}
          </button>
        </form>
      </div>
    </main>
  );
}
