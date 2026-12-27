import type { Metadata } from "next";

import { ConsentRevokeButton } from "@/components/dashboard/identity-consent-actions";
import { IdentityPager } from "@/components/dashboard/identity-pager";
import { redirectToLogin, requireEditor } from "@/lib/auth/guard";
import { IDENTITY_NAME } from "@/lib/brand";
import { listConsents } from "@/lib/identity/console/consents";
import { getTimeContext } from "@/lib/site-settings";
import { formatDateTime } from "@/lib/time";

export const metadata: Metadata = { title: `授权记录 · ${IDENTITY_NAME}` };

const PAGE_SIZE = 50;

/**
 * 授权记录 —— 谁授权了哪个应用。
 *
 * ── 已撤销的**不隐藏** ──────────────────────────────────────────────────
 * 列表默认返回全部，含已撤销的。一个只显示有效授权的页面回答不了「这个人什么时候
 * 给过它权限、后来又收了没有」—— 而那是站主来这一页最常要问的。所以撤销过的那几条
 * 留在原地，只是标出来。
 *
 * ⚠️ `identity_consents` 上有一条**部分**唯一索引：`(user_id, client_id)` 只在
 * `revoked_at IS NULL` 时唯一。所以同一个人对同一个应用可以有多行 —— 撤销再授权就
 * 是两行历史，这是有意的，不是重复数据。
 */
export default async function IdentityConsentsPage(
  props: PageProps<"/dashboard/identity/apps/consents">,
) {
  const auth = await requireEditor();
  if (!auth.ok) redirectToLogin();

  const params = await props.searchParams;
  const requested = typeof params.page === "string" ? Number(params.page) : 1;
  const page =
    Number.isFinite(requested) && requested >= 1 ? Math.trunc(requested) : 1;

  const [{ items, total }, time] = await Promise.all([
    listConsents({ page, pageSize: PAGE_SIZE }),
    getTimeContext(),
  ]);

  return (
    <div className="w-full max-w-5xl space-y-6">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">授权记录</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          哪个用户授权了哪个应用。撤销授权将连带撤销该用户在此应用下的全部令牌。
        </p>
      </header>

      {items.length === 0 ? (
        <p className="rounded-xl border border-dashed border-border/70 bg-card p-6 text-sm text-muted-foreground">
          {total === 0
            ? "还没有授权记录。用户首次通过某个应用授权时将生成一条记录。"
            : "当前页无内容。"}
        </p>
      ) : (
        <div className="bg-card overflow-x-auto rounded-xl border border-border/70">
          <table className="w-full text-sm">
            <thead className="border-b border-border/60 bg-muted/40 text-left text-xs text-muted-foreground">
              <tr>
                <th className="px-3 py-2 font-medium">用户</th>
                <th className="px-3 py-2 font-medium">应用</th>
                <th className="px-3 py-2 font-medium">授权范围</th>
                <th className="px-3 py-2 font-medium">授权时间</th>
                <th className="px-3 py-2 font-medium">状态</th>
                <th className="px-3 py-2" />
              </tr>
            </thead>

            <tbody>
              {items.map((consent) => {
                const revoked = consent.revokedAt !== null;
                const subject = `${consent.userLabel} · ${
                  consent.clientName ?? consent.clientId
                }`;

                return (
                  <tr
                    key={consent.id}
                    className="border-b border-border/40 last:border-0"
                  >
                    <td className="px-3 py-2">{consent.userLabel}</td>

                    <td className="px-3 py-2">
                      {consent.clientName ?? (
                        <span className="font-mono text-xs text-muted-foreground">
                          {consent.clientId}
                        </span>
                      )}
                      {/*
                        产品名是跨两层 join 来的，可能为 null（应用没挂产品）。
                        null 时整行不渲染，而不是显示一个空的破折号 ——
                        那会让「这个应用不属于任何产品」看起来像查询缺了一列。
                      */}
                      {consent.productName ? (
                        <span className="mt-0.5 block text-xs text-muted-foreground">
                          {consent.productName}
                        </span>
                      ) : null}
                    </td>

                    <td className="px-3 py-2">
                      {consent.scopes.length === 0 ? (
                        <span className="text-muted-foreground">—</span>
                      ) : (
                        <span className="flex flex-wrap gap-1">
                          {consent.scopes.map((scope) => (
                            <code
                              key={scope}
                              className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground"
                            >
                              {scope}
                            </code>
                          ))}
                        </span>
                      )}
                    </td>

                    <td className="px-3 py-2 text-muted-foreground tabular-nums">
                      {formatDateTime(consent.grantedAt, time)}
                    </td>

                    <td className="px-3 py-2">
                      {revoked ? (
                        <span className="text-muted-foreground">
                          已撤销
                          {consent.revokedAt
                            ? ` · ${formatDateTime(consent.revokedAt, time)}`
                            : ""}
                        </span>
                      ) : (
                        <span>有效</span>
                      )}
                    </td>

                    <td className="px-3 py-2 text-right">
                      {/* 已撤销的不再渲染按钮 —— 与「会话与设备」同一条理由：
                          一个点得动却不做事的按钮比没有按钮更让人困惑。 */}
                      {revoked ? null : (
                        <ConsentRevokeButton id={consent.id} subject={subject} />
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
        basePath="/dashboard/identity/apps/consents"
        page={page}
        pageSize={PAGE_SIZE}
        total={total}
      />
    </div>
  );
}
