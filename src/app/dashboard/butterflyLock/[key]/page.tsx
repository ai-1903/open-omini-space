import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { ButterflyUnlock } from "@/components/dashboard/butterfly-unlock";
import { hasMigrationGrant } from "@/lib/security/migration-grant";
import {
  ensureUnlockPath,
  getLockState,
  readMigrationPendingMarker,
} from "@/lib/services/settings-encryption";
import { getSiteConfig } from "@/lib/site-settings";

/**
 * 解锁页 —— `/dashboard/butterflyLock/<随机串>`。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  这一页**长得像一个普通的后台口令界面**（站主 2026-09-12 定）
 * ══════════════════════════════════════════════════════════════════════════
 *
 * `/dashboard/**` 下所有人的请求都会被送到这里，所以它必须**不主动泄露**
 * 「本站用什么姿势锁着」—— 深灰底、白字、一个提示「需要输入密码」的输入框。
 * 文案一律说「密码」，页面上不出现「恢复密钥」四个字。
 *
 * 它**不是**安全边界，只是不引人注意。真正的边界是那串值本身（80 bit），
 * 以及 Server Action 里的限流。
 *
 * ── 那个随机串是什么 ──────────────────────────────────────────────────────
 * 它让「不知道它的人」进不到这一页 —— 后台里除了这个地址，没有任何地方链接它，
 * 它也不进 sitemap（`site-routes.ts` 里标着 `private`）。
 *
 * ⚠️ 路径不对时**直接 404**，而不是渲染一句「路径不对」—— 后者等于告诉对方
 * 「这里有一个口令页，只是你串写错了」。
 *
 * ── 为什么不要求登录 ──────────────────────────────────────────────────────
 * 它更像 macOS 的「文件保险箱」：开机时验一次，而那一次不需要你先能登进系统。
 * 而且**必须**这样：锁定时登录页要读验证码密钥（密文），根本读不出来 ——
 * 要求登录会把「站点被锁了一夜、管理员会话过期」变成一块砖。
 */

export const metadata: Metadata = { title: "登录" };

export default async function ButterflyUnlockPage(
  props: PageProps<"/dashboard/butterflyLock/[key]">,
) {
  const { key } = await props.params;

  // 串不对就当这个地址不存在。
  if (key !== (await ensureUnlockPath())) notFound();

  const state = await getLockState();

  /*
    ⚠️ `getSiteConfig()` 在锁定时**读得出来**，这是有意的：它读的是**公开**设置
    （`getPublicSettings`，不走解密），而且自己带兜底 —— 库读不到时它会退回默认值
    而不是抛。伪装需要站点名，而这是唯一一条锁定时安全的路。

    ⚠️ 别在这里改成 `getSettingValue(...)` 之类的读法：那一条会解密，
    而锁定的定义就是解不了密。
  */
  const config = await getSiteConfig();

  /*
    第三种情形：没锁，但库还没迁完，而且手上无「刚解锁」凭据。

    更新页需要凭据；凭据过期或被别的进程用掉之后，更新页会把
    管理员送回此处。若此处照旧显示「现在不需要登录」，他就卡在两页之间来回 ——
    所以本支照样渲染输入框：再证明一次持有恢复密钥，换取一枚新凭据。

    条件是三条同时成立（未锁定 + 标记为真 + 无凭据）。少任何一条都会改变
    下面该正常分支的行为 —— 书签、手拼地址、或者刚解锁过的人不该看到输入框。
  */
  const reproveForMigration =
    state.kind !== "locked" &&
    (await readMigrationPendingMarker()) === true &&
    !(await hasMigrationGrant());

  /*
    没锁、也无待迁的时候走到此处，只可能是有人存了书签，或者手工拼了该地址。
    ⚠️ 这时**不显示输入框**：一个「填了也没用」的框会让人以为站点坏了。
  */
  if (state.kind !== "locked" && !reproveForMigration) {
    return (
      <main className="flex min-h-dvh flex-col items-center justify-center bg-zinc-900 px-6 text-white">
        <div className="w-full max-w-xs space-y-3 text-center">
          <h1 className="text-sm text-white/70">{config.title}</h1>
          <p className="text-xs leading-relaxed text-white/50">
            现在不需要登录。
          </p>
        </div>
      </main>
    );
  }

  /*
    `hasRecoveryWrap` 只在「锁定」该支里存在（未锁定时钥匙已在内存里，该字段
    无意义）。重新证明本支必然处于「钥匙刚打开过」的状态，所以按真传：组件
    该句「钥匙环里无恢复密钥包的该份」不该出现在本条路径上。
  */
  const hasRecoveryWrap = state.kind === "locked" ? state.hasRecoveryWrap : true;

  return (
    <ButterflyUnlock state={{ hasRecoveryWrap, siteTitle: config.title }} />
  );
}
