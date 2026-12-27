import type { Metadata } from "next";

import { IdentityMode } from "@/components/dashboard/identity-mode";
import { redirectToLogin, requireEditor } from "@/lib/auth/guard";
import { IDENTITY_NAME } from "@/lib/brand";
import { getIdentityMode } from "@/lib/identity/console/mode";
import { isIdpLive } from "@/lib/identity/mode";
import { describeSelfHosting } from "@/lib/identity/self-hosting";

/**
 * 运行模式 —— 关闭 / 主站 / 从站。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它为什么在**控制台**里，而不是在设置的「统一身份中心」那一组里
 * ══════════════════════════════════════════════════════════════════════════
 * 契约（`console-service-api.md` §13）原先写的是「走 `BESPOKE_PANELS`」—— 也就是做
 * 成设置页里的一块专有面板。实际落地时冰糖把它注册成了**没有 section** 的两项，
 * 并在注册表里把定性写明了：**「注册了、界面在别处」**。
 *
 * 那样反而更对：设置系统那一组回答的是「叫什么、长什么样」，而这一项回答的是
 * 「开不开、以什么身份开」—— 它是那个组其余各项的**前提**（身份中心关着时，
 * 基础文本与外观设计配了也没人读）。
 *
 * 📌 所以这一页是**真页面**，不是像「基础文本」那样的指路卡片：设置里没有、
 * 也不该有它的第二份表单。
 *
 * ⚠️ 这一页的难点不在控件上，在**说实话**上：这个开关今天还没有任何代码按它分流。
 * 那段说明写在 `components/dashboard/identity-mode.tsx` 里，改这一页之前先读它。
 */
export const metadata: Metadata = { title: `运行模式 · ${IDENTITY_NAME}` };

export default async function IdentityModePage() {
  const auth = await requireEditor();
  if (!auth.ok) redirectToLogin();

  /*
    两件事一起取：模式本身，以及本站自调用那一套的状态。

    后者是**保存时会受影响的东西** —— 切到主站会自动建它，而它坏掉的样子
    （两半不是同一个 secret）必须在这一页就看得到，否则站长会以为「保存成功了，
    那就没问题」。
  */
  const [mode, selfHosting, idpLive] = await Promise.all([
    getIdentityMode(),
    describeSelfHosting(),
    isIdpLive(),
  ]);

  return (
    <div className="mx-auto w-full max-w-3xl space-y-8">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">运行模式</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          {IDENTITY_NAME}是否启用及其运行身份。此项为该组其余各项的前提。
        </p>
      </header>

      <IdentityMode mode={mode} selfHosting={selfHosting} idpLive={idpLive} />
    </div>
  );
}
