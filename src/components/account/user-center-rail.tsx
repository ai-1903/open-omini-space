import Link from "next/link";
import { ArrowLeftIcon } from "lucide-react";

import { AccountAvatar } from "@/components/account/account-avatar";
import { AccountNav } from "@/components/account/account-nav";
import { getAccountProfile, getOwnAccountDetails } from "@/lib/account/profile";
import { requireUser } from "@/lib/auth/guard";
import { resolveAvatarUploadHint } from "@/lib/services/media-policy";

/**
 * 用户中心的左侧那一栏：**返回入口 + 身份 + 纵向导航**。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  版式照 Apple 账户那一页（站主 2026-09-19 给的参考图）
 * ══════════════════════════════════════════════════════════════════════════
 * 左栏窄、右栏宽；左栏从上到下是「返回到主页」「头像与名字」「导航列表」。
 * 这个组件只画左栏，右栏由各个子页自己给 —— 四个子页的左栏是同一份。
 *
 * ── 「返回」为什么在这一栏的最上面 ────────────────────────────────────────
 * 站主点名要它，而它要去的地方是**自己的公开主页**（`/account/id/<uid>`）——
 * 那是「别人看到的那个人」，与自己这一套管理界面是两件事。放在整个用户中心的
 * 最上方，是因为它对四个子页都成立。
 *
 * ⚠️ 地址里带 uid：那是**公开主页**的地址形态（它本来就按 uid 取）。
 * 用户中心自己不带 uid，两件事别混。
 */
export async function UserCenterRail() {
  const auth = await requireUser();

  if (!auth.ok) return null;

  const [profile, details, avatarHint] = await Promise.all([
    getAccountProfile(auth.data.uid),
    getOwnAccountDetails(),
    resolveAvatarUploadHint(),
  ]);

  const nickname = profile?.nickname ?? "";
  const email = details?.email ?? null;

  return (
    <aside className="space-y-6">
      <Link
        href={`/account/id/${auth.data.uid}`}
        className="inline-flex items-center gap-1.5 text-xs text-muted-foreground transition-colors hover:text-foreground"
      >
        <ArrowLeftIcon aria-hidden className="size-3.5" />
        返回我的主页
      </Link>

      <div className="flex items-center gap-3">
        {/*
          ⚠️ 上传上限与格式由 `resolveAvatarUploadHint()` 从**设置**里读，不写死。

          站主在「文件 - 媒体管理」里能改头像那一档。写死一个「2 MB」的话，他改过
          设置之后界面说的与服务器判的就不是一回事 —— 而那种不一致本地看不出来。
        */}
        <AccountAvatar
          avatarUrl={profile?.avatarUrl ?? null}
          nickname={nickname}
          hint={avatarHint}
        />

        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <p className="truncate text-sm font-medium">{nickname}</p>
          </div>
          {email === null ? null : (
            <p className="truncate text-xs text-muted-foreground">
              {email}
            </p>
          )}
        </div>
      </div>

      <nav aria-label="用户中心">
        <AccountNav variant="sidebar" />
      </nav>
    </aside>
  );
}
