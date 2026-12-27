import type { Metadata } from "next";

import { IdentityPager } from "@/components/dashboard/identity-pager";
import { SessionRevokeButton } from "@/components/dashboard/identity-session-actions";
import { redirectToLogin, requireEditor } from "@/lib/auth/guard";
import { IDENTITY_NAME } from "@/lib/brand";
import { listIdentitySessions } from "@/lib/identity/console/sessions";
import { getTimeContext } from "@/lib/site-settings";
import { formatDateTime } from "@/lib/time";

export const metadata: Metadata = { title: `会话与设备 · ${IDENTITY_NAME}` };

const PAGE_SIZE = 50;

const KIND_LABEL = {
  access: "访问令牌",
  refresh: "刷新令牌",
  id: "身份令牌",
} as const;

/**
 * 会话与设备。
 *
 * ── 一行是**一个令牌**，不是一个设备 ────────────────────────────────────
 * 站内没有 devices 表，能回答「谁在哪登录着」的只有 `identity_tokens`。代价是同一个
 * 会话会有三条（access / refresh / id），而**撤销的粒度就是这一行** —— 撤了 access
 * 不等于退出那个设备。这条不只写在服务层（见 `console/sessions.ts` 文件头），也得让
 * 站主在这一页上看出来，否则他会撤完发现那个应用几分钟后又活了，以为是撤销失效。
 * 所以「类型」必须是一列，撤销弹窗里还要再说一遍。
 */
export default async function IdentitySessionsPage(
  props: PageProps<"/dashboard/identity/security/sessions">,
) {
  const auth = await requireEditor();
  if (!auth.ok) redirectToLogin();

  const params = await props.searchParams;
  const requested = typeof params.page === "string" ? Number(params.page) : 1;
  const page =
    Number.isFinite(requested) && requested >= 1 ? Math.trunc(requested) : 1;

  const [{ items, total }, time] = await Promise.all([
    listIdentitySessions({ page, pageSize: PAGE_SIZE }),
    getTimeContext(),
  ]);

  return (
    <div className="w-full max-w-5xl space-y-6">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">会话与设备</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          {IDENTITY_NAME}签发过的令牌。令牌撤销后立即失效。
        </p>
      </header>

      {items.length === 0 ? (
        <p className="bg-card rounded-xl border border-dashed border-border/70 p-6 text-sm text-muted-foreground">
          {total === 0
            ? `还没有任何令牌。用户通过${IDENTITY_NAME}登录后，此处将出现记录。`
            : "当前页无内容。"}
        </p>
      ) : (
        <div className="bg-card overflow-x-auto rounded-xl border border-border/70">
          <table className="w-full text-sm">
            <thead className="border-b border-border/60 bg-muted/40 text-left text-xs text-muted-foreground">
              <tr>
                <th className="px-3 py-2 font-medium">用户</th>
                <th className="px-3 py-2 font-medium">应用</th>
                <th className="px-3 py-2 font-medium">类型</th>
                <th className="px-3 py-2 font-medium">签发</th>
                <th className="px-3 py-2 font-medium">到期</th>
                <th className="px-3 py-2 font-medium">状态</th>
                <th className="px-3 py-2" />
              </tr>
            </thead>

            <tbody>
              {items.map((session) => {
                const revoked = session.revokedAt !== null;
                const subject = `${session.userLabel} · ${
                  session.clientName ?? session.clientId
                }`;

                return (
                  <tr
                    key={session.id}
                    className="border-b border-border/40 last:border-0"
                  >
                    <td className="px-3 py-2">{session.userLabel}</td>

                    {/*
                      应用名查不到时显示 clientId 本身，而不是留空 —— 那种行说明这个
                      client 已经不在 `identity_clients` 里了，而那恰恰是站长需要看见
                      的情况（一个已经不在的应用仍然握着令牌）。
                    */}
                    <td className="px-3 py-2">
                      {session.clientName ?? (
                        <span className="font-mono text-xs text-muted-foreground">
                          {session.clientId}
                        </span>
                      )}
                    </td>

                    <td className="px-3 py-2 text-muted-foreground">
                      {KIND_LABEL[session.kind]}
                    </td>

                    <td className="px-3 py-2 text-muted-foreground tabular-nums">
                      {formatDateTime(session.createdAt, time)}
                    </td>

                    <td className="px-3 py-2 text-muted-foreground tabular-nums">
                      {formatDateTime(session.expiresAt, time)}
                    </td>

                    {/*
                      「有效」用的是 `session.active`（服务层按 `isTokenUsable` 算的），
                      而不是在这里拿 `expiresAt` 比一次当前时间 —— 后者会与 OIDC 端点
                      的判据分叉，症状是「后台说有效、接口却拒绝」。
                    */}
                    <td className="px-3 py-2">
                      {revoked ? (
                        <span title={session.revokedReason ?? undefined}>
                          已撤销
                        </span>
                      ) : session.active ? (
                        <span>有效</span>
                      ) : (
                        <span className="text-muted-foreground">已过期</span>
                      )}
                    </td>

                    <td className="px-3 py-2 text-right">
                      {/*
                        已撤销的不再渲染按钮：再点一次什么都不会发生（服务层保留最初
                        那条理由、也不会重复记事件），而一个点得动却不做事的按钮，
                        比一个不存在的按钮更让人困惑。
                      */}
                      {revoked ? null : (
                        <SessionRevokeButton
                          id={session.id}
                          kind={session.kind}
                          subject={subject}
                        />
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <IdentityPager
        basePath="/dashboard/identity/security/sessions"
        page={page}
        pageSize={PAGE_SIZE}
        total={total}
      />
    </div>
  );
}
