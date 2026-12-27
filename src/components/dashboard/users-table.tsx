"use client";

import Link from "next/link";
import * as React from "react";

import { UserRowActions } from "@/components/dashboard/user-row-actions";
import { UserSecurityBadges } from "@/components/dashboard/user-security-badges";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { ROLE_LABELS } from "@/lib/auth/role-labels";
import { USER_STATUS_META, type UserStatusMeta } from "@/lib/auth/user-status";
import type { UserRole, UserStatus } from "@/lib/db/schema";
import type { UserSecuritySignals } from "@/lib/identity/console/user-security";

/**
 * 用户管理那张表。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么它是客户端组件，而数据在服务端取
 * ══════════════════════════════════════════════════════════════════════════
 * 只为一件事：**筛选框**。一个纯本地的输入不可能在服务端做（每敲一个字都要往返，
 * 而列表本身只有几十行）。所以页面（Server Component）把两个来源的数据取好、合成
 * 一张扁平的表交给这里，筛选与渲染留在这边。
 *
 * ⚠️ 数据是**服务端合成好的**，不是这里去取的：
 *
 *   - 用户行来自 `lib/services/users.ts`（`users` 表的主人）；
 *   - 三个安全信号来自 `lib/identity/console/user-security.ts`（`identity_*`
 *     只有那一边能碰）。
 *
 * 这个组件两边都不 import —— 它只认下面这个 `UserTableRow` 形状。那正是
 * `pnpm check:identity` 那条边界希望看到的：界面层不知道数据住在哪张表上。
 *
 * ── 为什么时间已经格式化好了 ────────────────────────────────────────────
 * `formatDateTime()`（`lib/time.ts`）要读站点的时区设置，而那是服务端的活。
 * 传一个 ISO 串过来在这里格式化的话，服务器时区与访客时区不一致时就会显示错的时刻
 * —— 而「最后登录时间」正是那种错了也不明显的东西。
 */

/** 一行。时间字段已经是**给人看的字符串**。 */
export type UserTableRow = {
  id: string;
  uid: number;
  username: string;
  nickname: string;
  email: string;
  role: UserRole;
  status: UserStatus;
  hasPassword: boolean;
  lastLoginAt: string | null;
  signals: UserSecuritySignals;
};

/**
 * 状态到胶囊样式的映射。
 *
 * 色调语义登记在 `USER_STATUS_META` 的 `tone` 上（该是唯一一份），此处只把
 * tone 翻成该组件库已有的该几个 variant。不在此处写状态名 —— 写状态名的话
 * 枚举加一档时此处会静默落进 default，而 default 是「正常」的样子。
 *
 * 停用与封禁共用 destructive：两者对用户都是「进不来」，真正区分的字在标签上
 * （「已停用」与「已封禁」）。再拆一档颜色无语义收益，只会多一个要维护的映射。
 */
const STATUS_BADGE: Record<
  UserStatusMeta["tone"],
  { variant: "secondary" | "outline" | "destructive"; className?: string }
> = {
  normal: { variant: "secondary" },
  pending: { variant: "outline" },
  warning: { variant: "destructive" },
  danger: { variant: "destructive" },
  muted: { variant: "outline", className: "text-muted-foreground" },
};

/** 非正常状态的该枚胶囊。标签、说明与颜色都从登记表来。 */
function UserStatusBadge({ status }: { status: UserStatus }) {
  const meta = USER_STATUS_META[status];
  const badge = STATUS_BADGE[meta.tone];

  return (
    <Badge
      variant={badge.variant}
      className={badge.className}
      title={meta.description}
    >
      {meta.label}
    </Badge>
  );
}

export function UsersTable({
  rows,
  identityLive,
}: {
  rows: readonly UserTableRow[];
  /** 站点开没开统一身份。没开时那一列（不区分人）整个不显示。 */
  identityLive: boolean;
}) {
  const [query, setQuery] = React.useState("");

  const filtered = React.useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (needle === "") return rows;

    return rows.filter((row) =>
      /*
        匹配用户名 / 昵称 / 邮箱 / uid 四个。

        ⚠️ **没有邮箱之外的身份字段可以搜** —— 而邮箱**将来可能被加密**
        （站主 2026-09-12 交代的蝴蝶锁方向），那时它就没法这样模糊匹配了。
        到那一天要改的是这里和服务层那条读路径，`lib/services/users.ts` 的
        `AdminUserRow` 上面那段写着该往哪看。
      */
      [
        row.username,
        row.nickname,
        row.email,
        String(row.uid),
      ].some((field) => field.toLowerCase().includes(needle)),
    );
  }, [rows, query]);

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3">
        <Input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="按用户名、昵称、邮箱或 UID 筛选"
          className="max-w-sm"
          aria-label="筛选用户"
        />
        <span className="text-xs text-muted-foreground tabular-nums">
          {filtered.length} / {rows.length}
        </span>
      </div>

      {filtered.length === 0 ? (
        <p className="bg-card rounded-xl border border-dashed border-border/70 px-4 py-10 text-center text-sm text-muted-foreground">
          {rows.length === 0
            ? "站点还没有账号。前往「新建用户」创建第一个账号。"
            : "没有符合筛选条件的账号。"}
        </p>
      ) : (
        <div className="bg-card overflow-x-auto rounded-xl border border-border/70">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>用户</TableHead>
                <TableHead>邮箱</TableHead>
                <TableHead>角色</TableHead>
                <TableHead>登录凭据</TableHead>
                <TableHead>最后登录</TableHead>
                <TableHead>
                  {/* 操作列。表头留空是惯例 —— 「操作」两个字占一列宽，不添信息。 */}
                  <span className="sr-only">操作</span>
                </TableHead>
              </TableRow>
            </TableHeader>

            <TableBody>
              {filtered.map((row) => (
                <TableRow key={row.id}>
                  <TableCell>
                    {/*
                      用户名是进编辑页最自然的入口（表格里最靠左那一列），
                      而省略号菜单里也有一个「编辑资料」—— 两处都留着的理由写在
                      `user-row-actions.tsx` 的文件头。
                    */}
                    <Link
                      href={`/dashboard/users/manage/${row.uid}/edit`}
                      className="font-medium hover:underline"
                    >
                      {row.nickname}
                    </Link>
                    <span className="mt-0.5 flex items-center gap-2 text-xs text-muted-foreground">
                      <span>@{row.username}</span>
                      <span className="tabular-nums">#{row.uid}</span>
                      {/*
                        状态只在**不正常**的时候出现。全站默认都是 `active`，
                        为它单开一列会让整张表多出一列一样的字 —— 而那正是
                        「异常值淹没在正常值里」的成因。

                        ⚠️ 标签与说明取自 `USER_STATUS_META`（五档全在那一张表里）。
                        以前这里是「suspended ? 已停用 : 待确认」两档，于是
                        `banned` / `deleted` 会显示成「待确认」—— 一个已经封禁的
                        账号在管理员眼里像「还差一步确认」，而那一步并不存在。
                      */}
                      {row.status !== "active" ? (
                        <UserStatusBadge status={row.status} />
                      ) : null}
                    </span>
                  </TableCell>

                  <TableCell className="text-muted-foreground">
                    {row.email}
                  </TableCell>

                  <TableCell>{ROLE_LABELS[row.role]}</TableCell>

                  <TableCell>
                    <UserSecurityBadges
                      signals={row.signals}
                      identityLive={identityLive}
                    />
                  </TableCell>

                  <TableCell className="text-muted-foreground tabular-nums">
                    {row.lastLoginAt ?? "从未"}
                  </TableCell>

                  <TableCell className="text-right">
                    <UserRowActions
                      userId={row.id}
                      uid={row.uid}
                      name={row.nickname}
                      hasPassword={row.hasPassword}
                      passkeyCount={row.signals.passkeyCount}
                      hasTotpCredential={
                        row.signals.totpEnabled || row.signals.totpPending
                      }
                    />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </div>
  );
}
