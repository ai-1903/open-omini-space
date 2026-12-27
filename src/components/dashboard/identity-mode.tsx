"use client";

import {
  AlertTriangleIcon,
  CheckIcon,
  CircleDashedIcon,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import * as React from "react";

import { useModal } from "@/components/feedback/modal";
import { useToast } from "@/components/feedback/toast";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { RadioField } from "@/components/ui/radio-field";
import { Switch } from "@/components/ui/switch";
import { setIdentityModeAction } from "@/lib/actions/identity-console";
import { IDENTITY_NAME } from "@/lib/brand";
import type { IdentityMode, IdentityRole } from "@/lib/identity/console/mode";
import type { SelfHostingState } from "@/lib/identity/self-hosting";

/**
 * 「运行模式」—— 关闭 / 主站 / 从站。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  这一页最要紧的**不是**那个三选一，而是下面那段「它现在真正做了什么」
 * ══════════════════════════════════════════════════════════════════════════
 * 写这个组件时（2026-09-12）实测：`identity.mode.enabled` / `.role` 全仓只有
 * **仪表盘**在读，用来显示几个字。`app/api/identity/oauth/**` 六个端点里 `mode`
 * 零命中，登录路径不判、密钥管理页不判。也就是说 —— **关着模式，`/authorize`
 * 照样发授权码**。
 *
 * 而「是不是从站」的实际判据是 `getFederation()`（站点互联里配没配远端），
 * **不是**这个开关。
 *
 * 所以这个页面有一个很容易掉进去的坑：**它看起来像一个总开关，实际不是。**
 * 站长切到「主站」、看见保存成功，会合理地以为身份中心这就生效了 —— 而它没有。
 * 那一屏如果不说这件事，就是在替一个没实现的功能背书。
 *
 * 因此下面分成两块：
 *
 *   - `已生效` —— 这个动作**真的**做完的事（写设置、记审计、建自调用三件套）；
 *   - `还没生效` —— 明确列出今天哪些地方不读它。
 *
 * 等分流那一轮做完，把「还没生效」那块删掉即可 —— 它的存在本身就是一个待办。
 *
 * ── 为什么保存后是 `router.refresh()` ───────────────────────────────────
 * 不是 `revalidatePath`：身份中心这十几页都是动态渲染，`revalidatePath` 在这里
 * 什么都不做（见 `lib/actions/identity-console.ts` 头部那段）。那一套里真正起作用
 * 的是 `refresh()` 重新取一次 RSC 载荷。
 */

type Choice = "off" | "hub" | "spoke";

/** 三种可选状态 → 存进去的那两个字段。 */
const CHOICES = {
  off: { enabled: false, role: "hub" },
  hub: { enabled: true, role: "hub" },
  spoke: { enabled: true, role: "spoke" },
} as const satisfies Record<Choice, { enabled: boolean; role: IdentityRole }>;

/**
 * 反向：库里那两个字段 → 界面上那一格。
 *
 * ⚠️ `enabled: false` 时**不看 `role`**，一律显示「关闭」。`role` 在关闭状态下是
 * 没有意义的（注册表里那一项的说明就是这么写的：「仅在上面那项开启时有效」），
 * 而界面若按它显示，会出现「role 存着 spoke、显示却是从站」这种读起来自相矛盾的状态。
 */
function choiceOf(mode: IdentityMode): Choice {
  if (!mode.enabled) return "off";
  return mode.role === "spoke" ? "spoke" : "hub";
}

const OPTIONS = [
  {
    value: "off",
    label: "关闭",
    description: "不启用统一身份验证。此为默认状态。",
  },
  {
    value: "hub",
    label: "主站（Hub）",
    description:
      `本站作为${IDENTITY_NAME}。保存时将自动建立（或补齐）本站自身的产品、应用与互联密钥。`,
  },
  {
    value: "spoke",
    label: "从站（Spoke）",
    description:
      `委托给另一台${IDENTITY_NAME}。凭据在「站点互联」中配置，本站不再持有自身作为签发方的密钥。`,
  },
] as const;

export function IdentityMode({
  mode,
  selfHosting,
  idpLive,
}: {
  mode: IdentityMode;
  selfHosting: SelfHostingState;
  /**
   * 那七条对外地址**此刻**通不通（`isIdpLive()` 的结果）。
   *
   * ⚠️ 它是**已发布版本**算出来的，而上面那个三选一是**工作副本** —— 两者在开发模式
   * 开着、有一份还没应用的改动时会不一样。这正是要让站长看见的差别，
   * 所以分开传进来，不在这个组件里自己算。
   */
  idpLive: boolean;
}) {
  const toast = useToast();
  const modal = useModal();
  const router = useRouter();

  const saved = choiceOf(mode);
  const [choice, setChoice] = React.useState<Choice>(saved);
  const [pending, setPending] = React.useState(false);

  /*
    「登录窗即身份表单」——与上面那个三选一**用同一个保存按钮**。

    ⚠️ 它是**受控的、和 radio 一起提交**，而不是各存各的：这一页只有一个保存
    按钮，两个控件要是各走各的写入路径，站主就得分清「我刚才是哪一项没保存」——
    而那种困惑在界面上看不出来（两个控件都显示着新值）。

    📌 初值取库里那一份。切到「关闭」或「从站」时它**不被清空**：那两种模式下
    它不生效（判定在 `lib/sso-entry.ts`），但这不等于站主想丢掉自己的选择 ——
    去从站那边转一圈回来，值还在。
  */
  const [inlineLogin, setInlineLogin] = React.useState(mode.inlineLogin);

  const dirty = choice !== saved || inlineLogin !== mode.inlineLogin;

  async function save() {
    const target = { ...CHOICES[choice], inlineLogin };

    /*
      切到从站是一次**破坏性操作**（spec 第二节）：它会改变全站登录方式，
      要把原有的本地账号带进绑定迁移流程。所以先确认。

      ⚠️ 这个弹窗**不是安全边界**，只是一次确认 —— 真正的强制在服务端（`requireEditor`
      与写路径本身）。与 `admin-login.tsx` 那条「前端显示不是安全边界」同理。
    */
    if (choice === "spoke" && saved !== "spoke") {
      const confirmed = await modal.confirm({
        variant: "warning",
        title: "切换到从站模式？",
        description:
          `全站登录方式将改为委托给远端${IDENTITY_NAME}：未绑定的账号将在下次登录后开始缓冲期倒计时，已绑定的账号不受影响。`,
        primaryLabel: "切换",
      });

      if (!confirmed) return;
    }

    setPending(true);

    const result = await setIdentityModeAction(target);

    setPending(false);

    if (!result.ok) {
      toast.error(result.message);
      return;
    }

    router.refresh();

    /*
      ⚠️ 只在**模式真的变了**的时候说「已切到主站」这类话。

      保存按钮是两项一起提交的，所以「只动了『登录窗即身份表单』那一个勾」也会
      走到这里。那时说一句「已切到主站」是假的 —— 站主会以为自己刚才改了模式。
    */
    if (choice !== saved) {
      if (choice === "hub") {
        toast.success(
          selfHosting.provisioned
            ? "已切换至主站。本站自调用已配置完成，未重复建立。"
            : "已切换至主站。本站自调用已建立。",
        );
        return;
      }

      toast.success(choice === "off" ? `已关闭${IDENTITY_NAME}。` : "已切换至从站。");
      return;
    }

    toast.success(
      inlineLogin ? "已改为登录窗即身份表单。" : "已恢复为独立的登录按钮。",
    );
  }

  return (
    <div className="space-y-6">
      <RadioField
        id="identity-mode"
        name="identity-mode"
        label="当前模式"
        options={OPTIONS.map((option) => ({ ...option }))}
        value={choice}
        onChange={(value) => setChoice(value as Choice)}
      />

      {/*
        选中项的**当下状态**。三选一本身不携带任何事实 —— 它只说明想干什么，
        下面这块才说明现在是什么样。
      */}
      {choice === "hub" ? <HubState state={selfHosting} /> : null}
      {choice === "spoke" ? <SpokeState issuer={mode.spokeIssuer} /> : null}

      {/*
        ── 登录窗即身份表单 ────────────────────────────────────────────────

        ⚠️ 只在主站下摆出来。从站的凭据在远端那台，本站没有可校验的口令，
        所以这一项在那边没有意义 —— 摆出来就是一个「改了不生效」的开关。
        （判定那一层也拦了一道，见 `lib/sso-entry.ts`；两处都要，因为界面上的
        藏只是一层呈现，真正决定行为的必须是代码。）

        ⚠️ **它不是「要不要启用身份中心」，是「那一趟往返要不要」** —— 说明里
        必须把这层意思写出来，否则站主会把它读成「登录方式」而与上面那个三选一
        混起来。
      */}
      {choice === "hub" ? (
        <div className="bg-card rounded-xl border border-border/70 p-4">
          {/*
            ⚠️ 用项目那个 `Switch`，不用原生 checkbox，也不用 `ui/row-checkbox.tsx`。

            前者是「布尔设置项」在别处的长相（`settings-section-form.tsx` 里
            `control: "boolean"` 那一支），后者是「多选列表里的一行」。这一项
            就是一个布尔设置，长得该跟别处一致 —— 而它在设置系统里的注册项
            (`identity.mode.inlineLogin`) 将来若被摆上设置页，那边也是这个 Switch。

            📌 它**不带 `name`**：这一项的写入不走表单，而是与上面那个三选一
            一起交给 `setIdentityModeAction`（见下面 `save()`）。
          */}
          <div className="flex items-start justify-between gap-4">
            <div className="min-w-0 space-y-1">
              <Label htmlFor="identity-inline-login" className="text-sm font-medium">
                登录窗即身份表单
              </Label>
              <p className="text-xs leading-relaxed text-muted-foreground">
                {`启用后，站内的登录窗直接呈现${IDENTITY_NAME}的登录与注册表单，不再显示「使用${IDENTITY_NAME}登录」按钮。`}
                {`主站模式下该按钮会先跳转至本站的授权端点并再次要求输入密码；启用本项可省去该次往返。本项不影响从站模式，也不影响已登录的账号。`}
              </p>
            </div>

            <Switch
              id="identity-inline-login"
              checked={inlineLogin}
              onCheckedChange={setInlineLogin}
              className="mt-0.5"
            />
          </div>
        </div>
      ) : null}

      <div className="flex flex-wrap items-center gap-3">
        <Button onClick={() => void save()} disabled={!dirty || pending}>
          {pending ? "保存中…" : "保存"}
        </Button>

        {dirty ? (
          <span className="text-xs text-muted-foreground">
            尚未保存。当前选择为「{OPTIONS.find((o) => o.value === choice)?.label}」。
          </span>
        ) : (
          <span className="text-xs text-muted-foreground">
            与已保存的一致。
          </span>
        )}
      </div>

      <WhatItDoes idpLive={idpLive} />
    </div>
  );
}

/** 主站选中时：三件套齐不齐。 */
function HubState({ state }: { state: SelfHostingState }) {
  if (state.provisioned && state.secretsMatch !== false) {
    return (
      <div className="flex items-start gap-2 text-xs leading-relaxed text-muted-foreground">
        <CheckIcon aria-hidden className="mt-0.5 size-3.5 shrink-0" />
        <span>
          本站自身的产品、应用与互联密钥已建立（App ID{" "}
          <code className="font-mono">{state.clientId}</code>）。
          保存不会重复建立。
          <Link
            href="/dashboard/identity/security/keys"
            className="ml-1 underline underline-offset-2 hover:no-underline"
          >
            密钥管理
          </Link>
        </span>
      </div>
    );
  }

  if (state.provisioned && state.secretsMatch === false) {
    return (
      <div className="flex items-start gap-2 text-xs leading-relaxed text-destructive">
        <AlertTriangleIcon aria-hidden className="mt-0.5 size-3.5 shrink-0" />
        <span>
          三件套已齐全，但密钥的两半不是同一个 secret。
          本站自身的登录将持续失败。保存不会修复此项。
          <Link
            href="/dashboard/identity/security/keys"
            className="ml-1 underline underline-offset-2 hover:no-underline"
          >
            去密钥管理轮换
          </Link>
        </span>
      </div>
    );
  }

  return (
    <div className="flex items-start gap-2 text-xs leading-relaxed text-muted-foreground">
      <CircleDashedIcon aria-hidden className="mt-0.5 size-3.5 shrink-0" />
      <span>
        本站自身的三件套尚未建立。保存时将自动建立。
      </span>
    </div>
  );
}

/** 从站选中时：远端连没连。 */
function SpokeState({ issuer }: { issuer: string | null }) {
  if (issuer) {
    return (
      <div className="flex items-start gap-2 text-xs leading-relaxed text-muted-foreground">
        <CheckIcon aria-hidden className="mt-0.5 size-3.5 shrink-0" />
        <span>
          已连接一台远端{IDENTITY_NAME}（<code className="font-mono">{issuer}</code>）。
          <Link
            href="/dashboard/identity/interkeys"
            className="ml-1 underline underline-offset-2 hover:no-underline"
          >
            站点互联
          </Link>
        </span>
      </div>
    );
  }

  return (
    <div className="flex items-start gap-2 text-xs leading-relaxed text-muted-foreground">
      <AlertTriangleIcon aria-hidden className="mt-0.5 size-3.5 shrink-0" />
      <span>
        尚未连接远端。判定是否作为从站的依据为「站点互联」中是否已配置远端，而非模式开关。未连接远端时，即使模式已保存为从站，也不会产生实际效果。
        <Link
          href="/dashboard/identity/interkeys"
          className="ml-1 underline underline-offset-2 hover:no-underline"
        >
          前往配置
        </Link>
      </span>
    </div>
  );
}

/**
 * 这个开关**现在真的会做什么**。
 *
 * 📌 这一块原来是两段：「保存会真的做完的三件事」+「**但今天还没有代码按模式分流**」。
 * 后一段在 `lib/identity/mode.ts` 落地之后**已经不成立**，所以删掉了。
 *
 * 删得掉是因为它当初被写成了一条**待办**（原注释：「等分流那一轮做完，把「还没生效」
 * 那块删掉即可 —— 它的存在本身就是一个待办」）。留着它的坏处与它当初防的那个一样：
 * 一段宣称「还做不到」的文案，方向是把**能做**的事说成做不了 —— 站长会据此不去接，
 * 或者去找一个不存在的理由。
 *
 * ── 最后那一段是**仍然成立**的那一条 ────────────────────────────────────
 * 「是不是从站」的判据至今仍是「站点互联里配没配远端」，不是这个开关。
 * 它没被删掉，因为它是真的 —— 而它与上面那七条地址的关系要讲清楚，否则站长会以为
 * 选了「从站」就等于连上了远端。
 */
function WhatItDoes({ idpLive }: { idpLive: boolean }) {
  return (
    <div className="bg-card space-y-3 rounded-xl border border-dashed border-border/70 p-4">
      <div className="space-y-1.5">
        <p className="text-xs font-medium">保存后将执行以下三项操作</p>

        <ul className="space-y-1 text-xs leading-relaxed text-muted-foreground">
          <li>· 写入「启用{IDENTITY_NAME}」与「角色」两项设置。</li>
          <li>
            · 切换至主站时，自动建立（或补齐）本站自身的产品、应用与互联密钥。
          </li>
          <li>· 写入一条「统一身份模式切换」审计记录，可在「安全 → 审计日志」中查询。</li>
        </ul>
      </div>

      <div className="space-y-1.5 border-t border-border/70 pt-3">
        <p className="text-xs font-medium">
          启用与停用直接决定七个对外地址是否可达
        </p>

        <ul className="space-y-1 text-xs leading-relaxed text-muted-foreground">
          <li>
            · 授权 / 换令牌 / 用户信息 / 内省 / 撤销。停用时一律返回 404，
            而非 OAuth 错误：端点不存在。
          </li>
          <li>
            · <code className="font-mono">/.well-known/openid-configuration</code> 与{" "}
            <code className="font-mono">/.well-known/jwks.json</code>。同样返回 404。
          </li>
          <li>
            · 仅「主站」对外签发凭据。从站不持有签发密钥，
            因此在从站模式下七个端点同样停用。
          </li>
        </ul>

        <p
          className={
            idpLive
              ? "text-xs font-medium text-[#1a7f37] dark:text-[#3fb950]"
              : "text-xs font-medium text-muted-foreground"
          }
        >
          此刻对外：{idpLive ? "已启用（正以主站身份签发）" : "已停用（七个地址均返回 404）"}
        </p>
      </div>

      <div className="space-y-1.5 border-t border-border/70 pt-3">
        <p className="text-xs font-medium text-[#9e6a03] dark:text-[#d29922]">
           另有一项不受此开关影响
        </p>

        <p className="text-xs leading-relaxed text-muted-foreground">
          是否作为从站的判据仍为「站点互联」中是否已配置远端，而非本页所选的模式。
          账号绑定的缓冲期倒计时与远端登录跳转均依据该配置。
          因此选择「从站」而未连接远端时不会产生效果：模式已保存，但登录不会跳转至远端。
          如需连接，请在「站点互联」中配置。
        </p>
      </div>
    </div>
  );
}
