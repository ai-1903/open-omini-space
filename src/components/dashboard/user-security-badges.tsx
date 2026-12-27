import { Badge } from "@/components/ui/badge";
import type { UserSecuritySignals } from "@/lib/identity/console/user-security";
import { cn } from "@/lib/utils";

/**
 * 用户列表里那三个「开了没有」的胶囊：统一身份 · Passkey · 双重验证。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么是**空心**胶囊，而不是实心的
 * ══════════════════════════════════════════════════════════════════════════
 * 站主要的是「类似 GitHub 的空心胶囊语义颜色」。这一列里**大多数格子是灰的**
 * （没开第二因素的人永远比开了的多），实心色会让一整列灰底块压过表里真正的信息
 * —— 姓名、邮箱、角色。空心只留一圈描边，于是「有颜色」这件事本身就是信号。
 *
 * ── 为什么颜色之外还有一个小圆点 ────────────────────────────────────────
 * 「开 / 关」靠颜色区分对色觉障碍不友好，而这是**安全状态**——读错它的代价不是
 * 难看，是「以为这个人开了双重验证」。圆点是第二重冗余，`title` 是第三重
 * （「已登记 2 枚」这类细节也放在那里）。
 *
 * ⚠️ 颜色用的是 Tailwind 的具名色阶（`emerald` / `amber`），不是主题 token——
 * 因为这个组件要表达的是「语义固定」的三档状态，而 `--primary` 之类的主题色是
 * 随站点外观变的：一个站长把主色调成红色，就不该让「已启用」看起来像警告。
 */

const TONE = {
  /** 已启用。 */
  on: "border-emerald-600/40 text-emerald-700 dark:border-emerald-500/40 dark:text-emerald-400",
  /** 开了一半（TOTP 生成过密钥、没验过码）。 */
  pending:
    "border-amber-600/40 text-amber-700 dark:border-amber-500/40 dark:text-amber-400",
  /** 没开。整列里最常见的那一档，所以要**安静**。 */
  off: "border-border text-muted-foreground",
} as const;

const DOT = {
  on: "bg-emerald-600 dark:bg-emerald-500",
  pending: "bg-amber-600 dark:bg-amber-500",
  off: "bg-muted-foreground/50",
} as const;

type Tone = keyof typeof TONE;

function SecurityBadge({
  label,
  tone,
  hint,
}: {
  label: string;
  tone: Tone;
  hint: string;
}) {
  return (
    <Badge
      variant="outline"
      className={cn("gap-1.5 font-normal", TONE[tone])}
      /*
        `title` 而不是 Tooltip 组件：这是一张有很多行的表，悬浮弹层在这里是
        噪音 —— 而原生的 title 已经够回答「这个灰的到底是什么意思」。
      */
      title={hint}
    >
      <span aria-hidden className={cn("size-1.5 rounded-full", DOT[tone])} />
      {label}
    </Badge>
  );
}

/**
 * 三个胶囊。
 *
 * ── ⚠️ 「统一身份」这一个，站点没开就**整格不显示** ─────────────────────
 * 站主 2026-09-12 定的判据：「站点已开启统一身份，且该用户已关联统一身份。
 * **站点没开启则全部不显示**」。
 *
 * 这条不是美观问题：一个从没用过统一身份的站点上，一整列「未关联」是一句
 * 无意义的话 —— 它描述的是一件**这个站根本做不到的事**，读的人却会以为
 * 「这些人还没去关联」。所以那个胶囊只在 `identityLive` 为真时出现。
 *
 * 📌 `identityLive` 由页面用 `isIdpLive()` 算好传进来（`lib/identity/mode.ts`），
 * 不在这里读设置 —— 一页读一次就够，而每行读一次会让列表页多出 N 次查询。
 */
export function UserSecurityBadges({
  signals,
  identityLive,
}: {
  signals: UserSecuritySignals;
  identityLive: boolean;
}) {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {identityLive ? (
        <SecurityBadge
          label="统一身份"
          tone={signals.identityLinked ? "on" : "off"}
          hint={
            signals.identityLinked
              ? "已关联统一身份，可用于登录本站。"
              : "尚未关联统一身份，登录本站使用账号自身的凭据。"
          }
        />
      ) : null}

      <SecurityBadge
        label="Passkey"
        tone={signals.passkeyCount > 0 ? "on" : "off"}
        hint={
          signals.passkeyCount > 0
            ? `已登记 ${signals.passkeyCount} 枚 Passkey。`
            : "尚未登记 Passkey。"
        }
      />

      <SecurityBadge
        label="双重验证"
        tone={signals.totpEnabled ? "on" : signals.totpPending ? "pending" : "off"}
        hint={
          signals.totpEnabled
            ? "已启用双重验证（验证器 App）。"
            : signals.totpPending
              ? "已生成密钥，尚未验证。"
              : "尚未启用双重验证。"
        }
      />
    </div>
  );
}
