import Link from "next/link";

import { SsoButton } from "@/components/auth/sso-button";
import { unlinkIdentityAction } from "@/lib/actions/identity";
import { requireUser } from "@/lib/auth/guard";
import { IDENTITY_NAME } from "@/lib/brand";
import {
  getBindingLink,
  getBindingTarget,
  type BindingLink,
} from "@/lib/identity/binding";
import { isIdpLive } from "@/lib/identity/mode";
import { resolveSsoEntry } from "@/lib/identity/sso-entry";
import { getCommittedSettingValue } from "@/lib/services/settings";

/*
  账户设置里的「统一身份」那一块 —— 绑了什么、没绑的话怎么绑、绑错了怎么解。

  ══════════════════════════════════════════════════════════════════════════
  它替换掉的那块占位，理由已经过期了
  ══════════════════════════════════════════════════════════════════════════
  `settings/page.tsx` 原来在这里放着一张占位卡，写着

      「差的是入口：绑定要走一次远端登录，而那条路径要和登录流程的第二因素
        校验一起改 —— 那件事已经报备给冰糖……硬接一个入口进去，会和那次改动
        撞在同一个函数上。」

  那句话在写下的时候是对的，但现在**已经不成立**：那条链路（`federation/login`
  → `/authorize` → 同意页 → 回调）2026-09-13 已经打通并且真机跑过，
  而自调用那条路现在也能走。所以这里换成真的东西。

  ⚠️ **一行硬编码都没有。** 绑定到哪台、按钮上写什么名字、点了去哪，
  全部来自服务端：`getBindingTarget()` / `SsoButton` / `resolveSsoEntry()`。
  这一块是**用户中心**，而它展示的是**身份中心**的状态 —— 两个模块，
  中间隔着一层接口（那正是站主说的「身份中心在未来需要解耦」）。

  四种状态，且四者在界面上互不相同

    1. 身份中心未启用：整块不渲染，SsoButton 的说明见该文件
    2. 未绑定，或绑定的目标与当前目标不一致：说明加「使用 XX 登录」按钮
    3. 已绑定（从站模式）：绑到哪台、何时绑的、解绑
    4. 已绑定（主站模式）：只说明已关联，不提供解绑

  第 2 条的括号为有意保留：绑过一台旧身份中心与从未绑定过，在界面上必须分得开。
  站点更换身份中心之后，前者的 `identity_links` 中仍保留旧记录，
  而 `isBoundTo(userId, 新目标)` 已不成立，只写「未绑定」会让人以为记录丢失。
*/

/*
  ⚠️ **它自己取当前登录的人，不收 props。**

  与 `account-security.tsx` 同一个做法、同一条理由：这一页手里的那个投影
  （`AccountProfile`）刻意只带 `uid` 与 `role`，**不带内部 uuid**，而绑定相关的
  函数要的是 `user_id`（uuid）。与其为了这一块往投影里塞一个内部标识，
  不如用现成的 `requireUser("site")` —— 它返回的 `Actor` 本来就带
  `{ id, uid, role }`，那是一个**已有的**稳定接口。

  于是这一块**天然只对本人渲染**（`requireUser` 没登录就抛），与第二因素
  面板完全一致。调用方（`settings/page.tsx`）只在本人才渲染它。
*/
export async function AccountIdentity() {
  /*
    ⚠️ `requireUser` 返回的是 `ActionResult<Actor>`，不是 `Actor` —— 要拆一层。

    这里 `!auth.ok` 正常走不到（调用方只在本人才渲染它），但**不留一个
    `auth.data!.id` 那样的断言**：一个还没登录的人直接命中这一块时，
    返回 null 比抛一个 TypeError 好得多。
  */
  const auth = await requireUser("site");
  if (!auth.ok) return null;

  const target = await getBindingTarget();

  // 1. 身份中心没开 —— 这一块整个不存在。不摆一个「即将推出」的灰块。
  if (!target) return null;

  const [link, displayName, entry] = await Promise.all([
    getBindingLink(auth.data.id),
    getCommittedSettingValue<string>("identity.branding.displayName", "iCe ID"),
    resolveSsoEntry(),
  ]);

  const boundToCurrent = link !== null && link.issuer === target;

  /*
    主站模式下不渲染解绑入口（站主 2026-10-11 定）。

    主站模式下绑定的对象是本站，身份源即本机。此时解绑会使本人立即回到
    必须绑定的状态（`getBindingTarget()` 仍返回本站，而 `isBoundTo` 不再成立），
    即该操作无可交付的结果。既然不提供该操作，也就无需解释其后果。

    尚未绑定的情形仍然照常渲染：主站模式下绑到本站仍属一次真实操作。

    判据用 `isIdpLive()`（`enabled && role === "hub"`），与身份中心是否对外
    服务同一条件，避免就地再拼一次条件而分叉。
  */
  if (boundToCurrent && (await isIdpLive())) {
    return (
      <section className="rounded-xl border border-border/70 p-5">
        <h2 className="text-sm font-semibold tracking-tight">统一身份</h2>
        <p className="mt-1 text-xs text-muted-foreground">
          已关联{IDENTITY_NAME}的账号，可用于登录本站。
        </p>
      </section>
    );
  }

  return (
    <section className="rounded-xl border border-border/70 p-5">
      <h2 className="text-sm font-semibold tracking-tight">统一身份</h2>
      <p className="mt-1 text-xs text-muted-foreground">
        关联{IDENTITY_NAME}的账号，用它登录本站。
      </p>

      <div className="mt-4">
        {boundToCurrent ? (
          <Bound link={link} />
        ) : (
          <Unbound stale={link} entry={entry} displayName={displayName} />
        )}
      </div>
    </section>
  );
}

/* -------------------------------------------------------------------------- */

/** 绑好了。 */
function Bound({ link }: { link: BindingLink }) {
  return (
    <div className="space-y-3">
      <div className="rounded-lg border border-border/70 bg-muted/30 p-3">
        <p className="text-xs font-medium">已绑定</p>
        {/*
          ⚠️ 显示的是 **issuer 原文**，不加「某某身份中心」这类包装。
          换过身份中心的站长要能一眼看出绑的是哪一台 —— 那正是这一行存在的
          全部理由，而任何包装都会让两个不同的 issuer 看起来一样。
        */}
        <p className="mt-1 break-all font-mono text-[11px] text-muted-foreground">
          {link.issuer}
        </p>
        {link.lastLoginAt ? (
          <p className="mt-1 text-xs text-muted-foreground">
            最近一次用它登录：{link.lastLoginAt.toLocaleString("zh-CN")}
          </p>
        ) : null}
      </div>

      {/*
        用 `<details>` 而不是一个裸按钮：解绑不该是一下就点到的东西。
        这个页面没有客户端 JS 的确认框，而 `<details>` 是纯 HTML 的
        两步操作 —— 与「输入用户名才放行」那类确认同一个用意，
        只是代价小得多（解绑本身可逆：再登一次就绑回来了）。
      */}
      <details className="text-xs">
        <summary className="cursor-pointer text-muted-foreground hover:text-foreground">
          解绑
        </summary>

        <div className="mt-2 space-y-2 rounded-lg border border-destructive/30 bg-destructive/5 p-3">
          {/*
            ⚠️ **这一句必须说。** 解绑之后，`getBindingTarget()` 仍然返回本站自己，
            而 `isBoundTo` 不再成立 —— 也就是说这个人会**立刻回到「必须绑定」的状态**
            （前台会弹那张不可关闭的窗）。不告诉他的话，他点完发现「又要我绑」，
            只会以为按钮坏了。

            📌 从站模式下绑的是远端那一台，解绑之后同样需要重新绑一次 —— 两种情况
            共用这一句，所以措辞不指定具体是哪一台。
          */}
          <p className="leading-relaxed text-muted-foreground">
            解绑后需要重新绑定，才能继续用它登录。要换一个账号，直接登录那个账号即可。
          </p>

          <form action={unlinkIdentityAction}>
            <button
              type="submit"
              className="rounded-md border border-destructive/40 px-2.5 py-1 text-xs font-medium text-destructive transition-colors hover:bg-destructive/10"
            >
              确认解绑
            </button>
          </form>
        </div>
      </details>
    </div>
  );
}

/** 还没绑，或者绑的是一台旧的。 */
function Unbound({
  stale,
  entry,
  displayName,
}: {
  /** 绑过、但绑的不是当前这台。`null` = 从来没绑过。 */
  stale: BindingLink | null;
  entry: Awaited<ReturnType<typeof resolveSsoEntry>>;
  displayName: string;
}) {
  return (
    <div className="space-y-3">
      {/*
        ⚠️ 这一支就是「绑过一台旧的」—— 它必须与「从来没绑过」长得不一样。
        只显示「未绑定」的话，用户会觉得「我明明绑过，怎么没了」。
      */}
      {stale ? (
        <p className="rounded-lg border border-dashed border-border/70 p-3 text-xs leading-relaxed text-muted-foreground">
          你还绑着另一台{IDENTITY_NAME}（
          <span className="break-all font-mono">{stale.issuer}</span>
          ）。要换成当前这一台，在下面登一次即可。会覆盖掉旧的那条。
        </p>
      ) : (
        <p className="text-xs leading-relaxed text-muted-foreground">
          还没有绑定。绑定之后，你可以用{IDENTITY_NAME}的账号登录本站。
        </p>
      )}

      {/*
        ⚠️ **三种状态，逐个说清** —— 不能让 `SsoButton` 自己返回 `null` 而这里
        静悄悄地留一片空白（那个分支原先就是靠这一条兜住的）。

          · `null`   —— 这台站此刻走不通这条路（比如主站模式但自调用没建起来）。
          · `inline` —— 主站开着「登录窗本身就是身份表单」。**这一条不是走不通**，
                        而是根本没有可绑的东西：那种模式下站内那个登录窗校验的
                        就是本站的口令，也就是身份中心自己那份凭据。一个人要是
                        能登进这一页，他本来就带着这个身份中心的账号。
          · 其余      —— 摆按钮。
      */}
      {entry ? (
        entry.kind === "inline" ? (
          <p className="text-xs leading-relaxed text-muted-foreground">
            本站就是{IDENTITY_NAME}，你登录时用的已经是它的账号，没有需要绑定的东西。
          </p>
        ) : (
          <SsoButton entry={entry} displayName={displayName} />
        )
      ) : (
        <p className="text-xs text-muted-foreground">
          统一身份登录此刻不可用，请联系站长。
        </p>
      )}

      <p className="text-[11px] leading-relaxed text-muted-foreground">
        想了解这里会发生什么，可以看{" "}
        <Link
          href="/dashboard/identity"
          className="underline underline-offset-2 hover:no-underline"
        >
          {IDENTITY_NAME}
        </Link>
        。
      </p>
    </div>
  );
}
