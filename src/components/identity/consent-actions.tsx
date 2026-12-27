"use client";

import * as React from "react";

import { decideConsentAction } from "@/lib/actions/identity";

/*
  同意页上那两个按钮（允许 / 拒绝）。

  ══════════════════════════════════════════════════════════════════════════
  ⚠️ 为什么这里是客户端组件，而不是一个 `<form action={serverAction}>`
  ══════════════════════════════════════════════════════════════════════════

  2026-09-13 站主实测撞到：点「允许」之后**没有登录**；手动刷新才报
  「这次登录的临时凭据已经失效了」。而库里那一次是**成功的** ——

      code    created 18:35:05.898 → consumed 18:35:12.924   ← 换令牌成功
      session                                  18:35:13.948   ← 会话也建了

  也就是**服务端一切都对**，只是那个会话 cookie 没落到浏览器里。

  根因：那个 action 最后 `redirect()` 到回调地址，而 Server Action 里的
  `redirect()` 走的是**客户端导航**（App Router 发一个 RSC fetch）。
  回调是一个 route handler，它靠 `Set-Cookie` 把会话种下去 —— 那次 fetch
  把响应交给了路由器，**cookie 没被浏览器收下**。于是路由器把 `/` 渲染出来，
  而人还是没登录。紧接着手动刷新 = 第二次命中回调（码已被消费）→ 报错。

  📌 **一个 OAuth 回调必须被当作整页导航去访问。** 这条规矩项目里早写过
  （`lib/binding-prompt.ts` 的 `FEDERATION_LOGIN_PATH` 那段：「点『好』时要用
  **整页跳转**（`window.location.assign`），不能用 `router.push`」）——
  这次是把它漏在了同意页上。

  ── 所以 action 只**返回**目标地址，由这里 `window.location.assign` ──────
  三条出口（允许、拒绝、出错）一律如此。这个页面是一次性的屏幕，
  从它离开的每一种方式都该是一次真正的页面跳转。
*/

export function ConsentActions({
  /** 授权参数，原样带回服务端（那边会**重新校验**一遍，篡改没有意义）。 */
  params,
}: {
  params: Array<[string, string]>;
}) {
  const [pending, startTransition] = React.useTransition();
  const [message, setMessage] = React.useState<string | null>(null);

  function submit(decision: "approve" | "deny") {
    const formData = new FormData();
    for (const [key, value] of params) formData.set(key, value);
    formData.set("decision", decision);

    startTransition(async () => {
      const result = await decideConsentAction(formData);

      if ("redirectTo" in result) {
        // ★ 整页跳转，不是 `router.push` —— 理由见文件头。
        window.location.assign(result.redirectTo);
        return;
      }

      setMessage(result.message);
    });
  }

  return (
    <div className="mt-7">
      {message ? (
        <p
          role="alert"
          className="mb-3 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive"
        >
          {message}
        </p>
      ) : null}

      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <button
          type="button"
          disabled={pending}
          onClick={() => submit("deny")}
          className="rounded-lg border border-border px-4 py-2 text-sm hover:bg-muted/60 disabled:opacity-50"
        >
          拒绝
        </button>
        <button
          type="button"
          disabled={pending}
          onClick={() => submit("approve")}
          className="rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:opacity-90 disabled:opacity-50"
        >
          {pending ? "处理中…" : "允许"}
        </button>
      </div>
    </div>
  );
}
