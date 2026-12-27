import { InfoIcon, ShieldAlertIcon } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";

import { Badge } from "@/components/ui/badge";
import { redirectToLogin, requireEditor } from "@/lib/auth/guard";
import { IDENTITY_NAME } from "@/lib/brand";
import { orphanedScopes, scopeUsage } from "@/lib/identity/console/scopes";
import { listScopes } from "@/lib/identity/scopes";

/**
 * 作用域与权限 —— **只读**。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么这一页不能增删 scope
 * ══════════════════════════════════════════════════════════════════════════
 * 我原本提议建一张 `identity_scopes` 表（理由：「删之前要能问有没人在用」）。
 * 冰糖驳回了，理由比我的强：**scope 的语义由服务端代码决定，不是一个字符串标签。**
 *
 * `openid` 意味着「给我一个身份标识」、`profile` 意味着「给我昵称头像」—— 那是
 * **代码行为**。站长在后台建一个 `admin` scope，同意页会告诉用户「这个应用想要
 * admin 权限」，而**没有任何代码检查它**。那是一个**空承诺**，比没有这个页面更坏：
 * 它让用户以为自己拒绝掉了什么。
 *
 * 于是「删除前要能问有没人在用」这个问题**在正确的形态下根本不存在** ——
 * scope 不可删。这一页因此只回答另一个问题：**谁在用它**。
 *
 * 所以要加一个 scope，得动 `lib/identity/scopes.ts`、重新部署，**并且同时把端点里
 * 对应的行为实现掉** —— 只加注册表那一行的话，它会出现在同意页上、被写进令牌的
 * `scopes`，而没有任何端点会因为它多给哪怕一个字段。
 *
 * 这一页面上必须写清楚这件事，否则站长会找半天「在哪加」。下面那段提示就是干这个的。
 */

export const metadata: Metadata = { title: `作用域与权限 · ${IDENTITY_NAME}` };

export default async function IdentityScopesPage() {
  const auth = await requireEditor();
  if (!auth.ok) redirectToLogin();

  const scopes = listScopes();
  const [usage, orphaned] = await Promise.all([scopeUsage(), orphanedScopes()]);

  const usageByScope = new Map(usage.map((entry) => [entry.scopeId, entry.clients]));

  return (
    <div className="mx-auto w-full max-w-3xl space-y-8">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">作用域与权限</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          接入方能申请的每一项权限，以及各权限在同意页上向用户展示的说明。
        </p>
      </header>

      {/* 站长会来这里找「在哪加一个」，所以这句话要摆在最前面，而不是藏在页脚。 */}
      <div className="flex items-start gap-3 rounded-xl border border-border/70 bg-muted/30 p-4">
        <InfoIcon
          aria-hidden
          className="mt-0.5 size-4 shrink-0 text-muted-foreground"
        />
        <p className="text-xs leading-relaxed text-muted-foreground">
          权限由服务端代码定义，<strong className="font-medium">不能在此增删</strong>。
          每项权限对应读取相关字段的代码。新增权限需修改代码并重新部署，
          无法在本表中添加。本页展示权限清单与登记应用。
        </p>
      </div>

      {/*
        ⚠️ 这条只有在**真的出问题时**才出现：库里存着一个代码已经不认的 scope。

        它值得一个醒目的位置，因为它的症状是「某个应用的授权请求一直失败」，
        而**这一页之外没有任何地方看得出来** —— 那个 scope 在同意页上不会显示、
        在注册表里查不到，只有把库和代码对起来才看得到。
      */}
      {orphaned.length > 0 ? (
        <div className="rounded-xl border border-dashed border-[#9e6a03]/40 bg-[#9e6a03]/5 p-4 dark:border-[#d29922]/40 dark:bg-[#d29922]/5">
          <p className="flex items-center gap-2 text-sm font-medium text-[#9e6a03] dark:text-[#d29922]">
            <ShieldAlertIcon aria-hidden className="size-4 shrink-0" />
            有 {orphaned.length} 项权限未在代码中定义
          </p>
          <ul className="mt-2 space-y-1 text-xs text-muted-foreground">
            {orphaned.map((entry) => (
              <li key={entry.scopeId}>
                <code className="font-mono">{entry.scopeId}</code>。登记应用：{" "}
                {entry.clients.map((client) => client.name).join("、")}。
                此类应用的授权请求将因本项失败。
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <ul className="space-y-3">
        {scopes.map((scope) => {
          const clients = usageByScope.get(scope.id) ?? [];

          return (
            <li
              key={scope.id}
              className="bg-card rounded-xl border border-border/70 p-4"
            >
              <div className="flex flex-wrap items-center gap-2">
                <code className="font-mono text-sm font-medium">{scope.id}</code>

                {scope.sensitive ? (
                  <Badge variant="outline">敏感</Badge>
                ) : null}

                {scope.defaultGranted ? (
                  <Badge variant="secondary">默认勾选</Badge>
                ) : null}
              </div>

              <p className="mt-2 text-sm">{scope.label}</p>
              <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                {scope.description}
              </p>

              {/*
                ⚠️ 措辞是「**登记**」不是「**在用**」，两者是真的不一样：
                `allowed_scopes` 说的是这个应用**有权要**什么，用户实际同意过什么
                在 `identity_consents` 里。写成「N 个应用在用」会被读成
                「N 个应用已经拿到了这个权限」，而那是另一件事。
              */}
              <p className="mt-3 text-xs text-muted-foreground">
                {clients.length === 0 ? (
                  "还没有应用登记此项。"
                ) : (
                  <>
                    {clients.length} 个应用登记此项：
                    {clients.map((client, index) => (
                      <span key={client.id}>
                        {index > 0 ? "、" : " "}
                        <Link
                          href="/dashboard/identity/apps/clients"
                          className="underline underline-offset-2 hover:no-underline"
                        >
                          {client.name}
                        </Link>
                      </span>
                    ))}
                  </>
                )}
              </p>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
