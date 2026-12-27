import { AlertTriangleIcon } from "lucide-react";

import { IDENTITY_NAME } from "@/lib/brand";
import type { IdentityOverview } from "@/lib/identity/console/overview";
import { cn } from "@/lib/utils";

/**
 * 仪表盘的那块展示 —— 模式 + 一组数字 + 一组告警。
 *
 * 服务端组件，无状态、无交互：它拿到的就是 `getIdentityOverview()` 的返回值，
 * 一处计算、一处渲染，中间不再加工。数字与告警的判据全在服务层，这一层只负责摆。
 *
 * ⚠️ **它不渲染任何自己没有的东西。** 一格没数据时显示的是 `0` 或「—」，
 * 而不是一个占位假象 —— 一个填了假数字的仪表盘比一段说明更坏，因为假数字看起来
 * 像真的（`identity-placeholder.tsx` 存在的理由就是这个，这一页现在把它换掉了）。
 */

const MODE_LABEL = {
  hub: "主站（Hub）",
  spoke: "从站（Spoke）",
} as const;

export function IdentityOverviewPanel({
  overview,
}: {
  overview: IdentityOverview;
}) {
  const { mode, users, counts, recent, warnings } = overview;

  return (
    <div className="space-y-6">
      {/* ── 模式 ──────────────────────────────────────────────────────── */}
      <section className="bg-card rounded-xl border border-border/70 p-4">
        <p className="text-[11px] font-medium tracking-[0.08em] text-muted-foreground">
          当前模式
        </p>
        <p className="mt-1.5 text-lg font-medium">
          {mode.enabled ? MODE_LABEL[mode.role] : "关闭"}
        </p>
        <p className="mt-1 text-xs text-muted-foreground">
          {mode.enabled
            ? mode.role === "hub"
              ? "本站签发身份，其他产品与站点来本站验证。"
              : `本站不签发身份，委托给远端的${IDENTITY_NAME}。`
            : `${IDENTITY_NAME}未启用。前台与后台均按原有方式登录，没有应用接入。`}
        </p>
      </section>

      {/* ── 数字 ──────────────────────────────────────────────────────── */}
      <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat
          label="用户"
          value={users.total}
          hint={
            users.linked > 0
              ? `其中 ${users.linked} 个已绑定远端身份`
              : "尚无账号绑定远端身份"
          }
        />
        <Stat
          label="接入的应用"
          value={counts.clients}
          hint={`分属 ${counts.products} 个产品`}
        />
        <Stat
          label="互联密钥"
          value={counts.interkeys}
          /*
            「含已停用与已撤销」说的是**状态**的取值面，但它没回答「本站自身那条
            算不算」—— 而那正是被数错的那一项（见 `console/overview.ts` 那一段）。
            两个都要说，这一个数字才读得准。
          */
          hint="对外的连接总数。停用与已撤销的计入，本站自身不计入"
        />
        <Stat
          label="近 7 天授权"
          value={recent.authorizations}
          hint={`登录 ${recent.logins} 次`}
        />
      </section>

      {/* ── 近 7 天的失败 ─────────────────────────────────────────────── */}
      <section className="bg-card rounded-xl border border-border/70 p-4">
        <p className="text-[11px] font-medium tracking-[0.08em] text-muted-foreground">
          近 7 天失败
        </p>
        <p className="mt-1.5 text-lg font-medium tabular-nums">
          {recent.failures}
        </p>
        <p className="mt-1 text-xs text-muted-foreground">
          三类之和：握手失败、回调地址不匹配、授权码被重放。
        </p>
      </section>

      {/* ── 告警 ──────────────────────────────────────────────────────── */}
      <section className="space-y-3">
        <h2 className="text-[11px] font-medium tracking-[0.08em] text-muted-foreground">
          异常提示
        </h2>

        {warnings.length === 0 ? (
          /*
            空数组是**好消息**，所以这句话要说出来而不是留白。
            留白读起来像「这块还没做」，而它其实是「已经检查过了，没有问题」。
          */
          <p className="bg-card rounded-xl border border-dashed border-border/70 p-4 text-sm text-muted-foreground">
            没有发现异常。
          </p>
        ) : (
          <ul className="space-y-2">
            {warnings.map((warning) => (
              <li
                key={warning.code}
                className={cn(
                  "flex items-start gap-2.5 rounded-xl border p-4 text-sm",
                  // 告警一律是同一种颜色：这一页不说「哪个更严重」——
                  // 判据在服务层，而排序/分级一旦加进来就得解释，那不如先说清事实。
                  "border-[#9e6a03]/30 bg-[#9e6a03]/10 text-[#9e6a03] dark:border-[#d29922]/30 dark:bg-[#d29922]/10 dark:text-[#d29922]",
                )}
              >
                <AlertTriangleIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
                <span className="min-w-0">{warning.message}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

/**
 * 一格数字。
 *
 * `hint` 是**必需**的，不是可选装饰：一个孤零零的数字几乎总会被误读
 * （「互联密钥 3」—— 是 3 把能用，还是 3 把一共？）。要是某一格想不出该配什么
 * 说明，那多半说明这个数字本身不该单独摆在这里。
 */
function Stat({
  label,
  value,
  hint,
}: {
  label: string;
  value: number;
  hint: string;
}) {
  return (
    <div className="bg-card rounded-xl border border-border/70 p-4">
      <p className="text-[11px] font-medium tracking-[0.08em] text-muted-foreground">
        {label}
      </p>
      <p className="mt-1.5 text-2xl font-semibold tabular-nums">{value}</p>
      <p className="mt-1 text-xs text-muted-foreground">{hint}</p>
    </div>
  );
}
