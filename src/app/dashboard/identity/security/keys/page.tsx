import { ArrowRightIcon } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";

import { Badge } from "@/components/ui/badge";
import { IdentitySelfHosting } from "@/components/dashboard/identity-self-hosting";
import { redirectToLogin, requireEditor } from "@/lib/auth/guard";
import { IDENTITY_NAME } from "@/lib/brand";
import { getIdentityMode } from "@/lib/identity/console/mode";
import { getFederation } from "@/lib/identity/federation";
import { describeSelfHosting } from "@/lib/identity/self-hosting";

/**
 * 密钥管理。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  这一页上有**两种完全不同的密钥**，别混
 * ══════════════════════════════════════════════════════════════════════════
 *
 * | 谁 | 方向 | 是什么 |
 * |---|---|---|
 * | **本站自身** | `outbound`，`remote_issuer` = **本站自己** | 本站作为**客户端**时的凭据。自调用走 OIDC（站主拍板 A） |
 * | **从站连主站** | `outbound`，`remote_issuer` = **别人的地址** | 本站委托给远端身份中心时的凭据 |
 *
 * 两者靠 `remote_issuer` 区分，而它们的生命周期、能做什么、坏了怎么修**都不一样** ——
 * 所以这一页把本站自身那条**置顶**（它锁着、不可删），把联邦那条放在下面并链去
 * 「站点互联」页。
 *
 * ── 这一页最重要的一件事 ────────────────────────────────────────────────
 * 不是「有几把密钥」，而是**本站自身那条的两半是不是同一个 secret**
 * （哈希在 `identity_clients`、密文在 `identity_interkeys`）。
 * 不一致时本站自己的登录会一直失败，而症状看不出是密钥的问题 ——
 * 所以那一屏的处理写得比别处重。详见 `identity-self-hosting.tsx`。
 */

export const metadata: Metadata = { title: `密钥管理 · ${IDENTITY_NAME}` };

export default async function IdentityKeysPage() {
  const auth = await requireEditor();
  if (!auth.ok) redirectToLogin();

  const [selfHosting, federation, mode] = await Promise.all([
    describeSelfHosting(),
    getFederation(),
    getIdentityMode(),
  ]);

  /*
    这一页随模式换形态，是 spec 第二节那张表明写的：

    | 模式 | 密钥管理页 |
    |---|---|
    | 关闭 | 不显示 |
    | 主站 | 本站自身那条置顶 + 锁定；可轮换 |
    | 从站 | 不持有发证密钥 —— 凭据在「站点互联」 |

    ⚠️ 用的是**工作副本**（`getIdentityMode()`，经 `console/mode.ts`）而不是
    `isIdpLive()`。两个判据在这里会不一样：后台该显示站主**即将保存**的那一态，
    而对外那七条地址走的是已发布版本。选错哪一个都不会报错 —— 只是站长会看到
    一个与端点实际行为对不上的页面。分辨它们的理由写在 `lib/identity/mode.ts` 头部。
  */
  const isIssuer = mode.enabled && mode.role === "hub";

  return (
    <div className="mx-auto w-full max-w-3xl space-y-8">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">密钥管理</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          站点自身的凭据，以及连接远端{IDENTITY_NAME}所用的一对。
        </p>
      </header>

      {/*
        ══════════════════════════════════════════════════════════════════════
        「本站自身」那一块**只在主站模式下显示**
        ══════════════════════════════════════════════════════════════════════
        关闭：没有身份中心，谈不上「本站自身的凭据」。
        从站：本站**不发证**，那套密钥在职责上不存在（spec 第三节「从站不持有自己也
        当发证方的那套密钥」）。

        ⚠️ 从站这一档里没有直接 `return null`，而是说明了「库里可能还留着上一次当
        主站时建的那套」。理由是：切到从站**不会删**那三行数据（删了的话切回主站
        就要重新建，而 `rotateSelfSecret` 那套「两半必须一致」的约束会白折腾一遍）。
        于是「这一页不显示它」与「它不在库里」是两件事 —— 不说清楚，站长会以为
        切一次从站就把密钥删了。
      */}
      {isIssuer ? (
        <section className="space-y-3">
          <h2 className="text-[11px] font-medium tracking-[0.08em] text-muted-foreground">
            站点自身
          </h2>

          <IdentitySelfHosting state={selfHosting} />
        </section>
      ) : (
        <section className="space-y-3">
          <h2 className="text-[11px] font-medium tracking-[0.08em] text-muted-foreground">
            站点自身
          </h2>

          <div className="bg-card rounded-xl border border-dashed border-border/70 p-5">
            <p className="text-sm font-medium">
              {mode.enabled
                ? "从站不持有发证密钥"
                : `${IDENTITY_NAME}还没有启用`}
            </p>

            <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
              {mode.enabled ? (
                <>
                  站点当前委托给远端{IDENTITY_NAME}，不再签发凭据，故此区块不显示。
                  连接远端所用的一对凭据见下，管理入口在「站点互联」。
                </>
              ) : (
                <>
                  停用时，站点既不对外签发凭据，也没有需要在此管理的密钥。
                  启用主站或改为从站后，此区块将出现对应内容。
                </>
              )}
            </p>

            {mode.enabled && selfHosting.provisioned ? (
              <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
                 站点上一次作为主站时创建的凭据
                （产品、应用、互联密钥）仍然保留。切换至从站不会删除；
                切回主站时直接复用。
              </p>
            ) : null}

            {!mode.enabled ? (
              <Link
                href="/dashboard/identity/general/mode"
                className="mt-3 inline-flex items-center gap-1 text-xs text-muted-foreground underline underline-offset-2 hover:no-underline"
              >
                去运行模式
                <ArrowRightIcon aria-hidden className="size-3" />
              </Link>
            ) : null}
          </div>
        </section>
      )}

      <section className="space-y-3">
        <h2 className="text-[11px] font-medium tracking-[0.08em] text-muted-foreground">
          连接远端{IDENTITY_NAME}
        </h2>

        {federation ? (
          <div className="bg-card rounded-xl border border-border/70 p-5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-medium">{federation.label}</span>
              <Badge variant="secondary">已连接</Badge>
            </div>

            <dl className="mt-3 space-y-2 text-xs">
              <div className="flex items-center gap-2">
                <dt className="text-muted-foreground">主站</dt>
                <dd className="truncate font-mono">{federation.issuer}</dd>
              </div>
              <div className="flex items-center gap-2">
                <dt className="text-muted-foreground">App ID</dt>
                <dd className="truncate font-mono">{federation.clientId}</dd>
              </div>
            </dl>

            <p className="mt-3 text-xs leading-relaxed text-muted-foreground">
              连接后
              <strong className="font-medium">不再在此管理密钥</strong>。
              轮换由主站发起。断开或测试连通性在「站点互联」。
            </p>

            <Link
              href="/dashboard/identity/interkeys"
              className="mt-3 inline-flex items-center gap-1 text-xs text-muted-foreground underline underline-offset-2 hover:no-underline"
            >
              去站点互联
              <ArrowRightIcon aria-hidden className="size-3" />
            </Link>
          </div>
        ) : (
          <div className="bg-card rounded-xl border border-dashed border-border/70 p-5">
            <p className="text-sm font-medium">还没有连接远端{IDENTITY_NAME}</p>
            <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
              {isIssuer ? (
                <>
                  站点当前即为{IDENTITY_NAME}（主站模式）。委托给另一台时，
                  在「站点互联」填写主站地址与凭据。
                </>
              ) : (
                <>
                  「运行模式」已选择从站，但远端尚未连接。决定登录是否跳转的是
                  此项配置，而非运行模式。当前切换到从站不产生效果。
                  在「站点互联」填写主站地址与凭据。
                </>
              )}
            </p>

            <Link
              href="/dashboard/identity/interkeys"
              className="mt-3 inline-flex items-center gap-1 text-xs text-muted-foreground underline underline-offset-2 hover:no-underline"
            >
              去站点互联
              <ArrowRightIcon aria-hidden className="size-3" />
            </Link>
          </div>
        )}
      </section>
    </div>
  );
}
