"use client";

import { CheckCircle2Icon, Loader2Icon, SendIcon } from "lucide-react";
import Link from "next/link";
import * as React from "react";
import { useActionState } from "react";
import { useFormStatus } from "react-dom";

import { LinkerCard, type LinkerCardData } from "@/components/site/linker-card";
import { Button } from "@/components/ui/button";
import { ColorField } from "@/components/ui/color-field";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  probeApplicantLinkAction,
  submitLinkerApplicationAction,
} from "@/lib/actions/linker";
import {
  checkDescription,
  checkIconUrl,
  checkLinkUrl,
  checkName,
} from "@/lib/linker";
import { cn } from "@/lib/utils";

/**
 * 友链申请表单。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  前端的校验只是反馈，闸在服务端
 * ══════════════════════════════════════════════════════════════════════════
 * 参考实现把校验**整段写在浏览器里**（`js/inCheck.js`），因此绕过浏览器就没有校验。
 * 我们这边判定在服务端，这里做的只是「让填错的人当场知道」。
 *
 * ⚠️ 两边必须是同一组规则 —— 前端说「可以提交」而服务端拒绝，是这类表单最常见的
 * 坏体验。所以这里不自己写一份判定，而是 import `lib/linker/rules.ts` 里那几个
 * **纯函数**：服务端跑的是同一批函数，只是它另外还拿着库里的域名规则。
 * 那个模块零依赖（不带 `server-only`），所以客户端引它是正当的。
 *
 * ── 时机是失焦，不是每次击键 ────────────────────────────────────────────
 * 一边打字一边报「不能为空」，等于在人还没写完时就指出他写错了。所以每个字段
 * **失焦之后**才开始判，提交时则全部判一遍。
 */

/**
 * 表单提交完的返回值 —— 服务端 Action 那一个的返回类型。
 *
 * 从函数上取而不是手写一份：手写的那一份会漂移，而漂移的表现是「服务端多返回了
 * 一个字段，前端看不见」这种谁都不会注意到的丢失。
 */
type FormState = Awaited<
  ReturnType<typeof submitLinkerApplicationAction>
> | null;

/** 有客户端判定的那四个字段。`accentColor` 不在其中 —— 服务端对它不作校验。 */
const CHECKED_FIELDS = ["name", "url", "description", "iconUrl"] as const;
type CheckedField = (typeof CHECKED_FIELDS)[number];

/**
 * 连通预检的状态。
 *
 * ⚠️ 与校验是两件事，所以不复用 `errorOf()` 那一套：那几个说的是「你哪里填错了」，
 * 这一个说的是「我们替你看了一眼那个站」。`refused` 尤其要分开 —— 它说的是
 * **我们不去连这个地址**（不是 https、指向内网、太频繁），而不是它不通。
 */
type ProbeState =
  | "idle"
  | "checking"
  | "online"
  | "offline"
  | "unknown"
  | "refused";

const VALIDATORS: Record<CheckedField, (value: string) => string | null> = {
  name: checkName,
  url: checkLinkUrl,
  description: checkDescription,
  iconUrl: checkIconUrl,
};

function readField(formData: FormData, key: string): string {
  const value = formData.get(key);
  return typeof value === "string" ? value : "";
}

/*
  ⚠️ 这个函数写在**模块作用域**，不是组件里。

  `useActionState` 拿到的函数每次渲染都换一个新的话，React 会在每次渲染时重新挂接
  一次 action。它靠闭包拿不到任何东西（数据全在 FormData 里），所以没有理由写在
  组件内。
*/
async function submit(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  return submitLinkerApplicationAction({
    name: readField(formData, "name"),
    url: readField(formData, "url"),
    description: readField(formData, "description"),
    iconUrl: readField(formData, "iconUrl"),
    accentColor: readField(formData, "accentColor"),
  });
}

/**
 * 把取色器的十六进制值加一档不透明度，拼成存进库的那个格式。
 *
 * 存储格式是 `R G B / A`（参考实现如此，我们的字段原样存原样给）。取色器只认
 * `#rrggbb`，所以这一层转换必须做，而且**只在这里做一次** —— 卡片那边反过来解析
 * 同一个格式（`linker-card.tsx` 的 `parseAccentColor`），两边合起来才是一个闭环。
 *
 * 取色器没给过值时返回空串：一个访客没选过颜色，就不该替他挑一个。
 */
function serializeAccent(hex: string, alphaPercent: number): string {
  if (!/^#[0-9a-f]{6}$/i.test(hex)) return "";

  const channels = [1, 3, 5].map((offset) =>
    Number.parseInt(hex.slice(offset, offset + 2), 16),
  );

  return `${channels.join(" ")} / ${Math.round(alphaPercent) / 100}`;
}

/** 字段的稳定 id —— 提交失败之后要靠它把焦点送回第一个出错的地方。 */
function fieldId(field: CheckedField): string {
  return `linker-apply-${field}`;
}

/**
 * 申请表单。
 *
 * `indexHref` 为展示页地址（按模板 `linker.index` 找到的已发布页面）。站主尚未
 * 建立展示页时值为 `null`，提交成功后的返回按钮不渲染，避免给出会 404 的入口。
 */
export function LinkerApplyForm({
  indexHref,
}: {
  indexHref: string | null;
}) {
  const [values, setValues] = React.useState<Record<CheckedField, string>>({
    name: "",
    url: "",
    description: "",
    iconUrl: "",
  });
  const [touched, setTouched] = React.useState<
    Partial<Record<CheckedField, boolean>>
  >({});
  const [accentHex, setAccentHex] = React.useState("");
  const [accentAlpha, setAccentAlpha] = React.useState(40);

  /*
    ⚠️ 预检**只有一个状态**，而不是每个字段一个。

    它眼下只挂在地址那一栏上，而且它讲的是一件事（那个站通不通），
    不是四条各自独立的判定 —— 做成一张表反而是给将来留一个会走样的形状。
  */
  const [probe, setProbe] = React.useState<ProbeState>("idle");
  const [probeNote, setProbeNote] = React.useState("");

  const [state, formAction] = useActionState(submit, null);

  const accentColor = serializeAccent(accentHex, accentAlpha);

  const clientErrors = React.useMemo(() => {
    const errors: Partial<Record<CheckedField, string>> = {};
    for (const field of CHECKED_FIELDS) {
      errors[field] = VALIDATORS[field](values[field]) ?? undefined;
    }
    return errors;
  }, [values]);

  const serverErrors =
    state && !state.ok ? (state.fieldErrors ?? {}) : undefined;

  /** 一个字段此刻该显示哪句话：服务端的优先，其次才是还没失焦就不显示的本地说法。 */
  function errorOf(field: CheckedField): string | null {
    const fromServer = serverErrors?.[field]?.[0];
    if (fromServer) return fromServer;

    return touched[field] ? (clientErrors[field] ?? null) : null;
  }

  function update(field: CheckedField, value: string) {
    setValues((previous) => ({ ...previous, [field]: value }));
  }

  function blur(field: CheckedField) {
    setTouched((previous) => ({ ...previous, [field]: true }));
  }

  /**
   * 地址填完之后替他测一次。
   *
   * ⚠️ **拿不到结论时什么都不说**，不弹「检测失败」—— 那是我们的问题，不是他的，
   * 而一句红字会让他去改一个其实没问题的地址。
   *
   * ⚠️ 它**不写进 `errors`**，因此不参与提交时的整表判定。测不通照样交得上去，
   * 由站主在后台定夺：对方的防火墙挡了我们的探测、那一刻网络抖了、站点只在
   * 某些地区可达 —— 这些都不该由我们替他判成「不能提交」。
   */
  async function checkLink(url: string): Promise<void> {
    if (url.trim() === "") {
      setProbe("idle");
      return;
    }

    setProbe("checking");
    setProbeNote("");

    const result = await probeApplicantLinkAction(url);

    if (!result.ok) {
      setProbe("idle");
      return;
    }

    const verdict = result.data;

    if (!verdict.ok) {
      setProbe("refused");
      setProbeNote(verdict.message);
      return;
    }

    setProbe(verdict.reachability);
    setProbeNote(
      verdict.reachability === "online"
        ? `可以访问（${verdict.latencyMs} 毫秒）`
        : "",
    );
  }

  /*
    提交失败之后把焦点送到第一个出错的字段。

    没有这一步的话，人在页面上看到的是一句总括的「有几项需要修改」，而**出错的那一
    个输入框可能在屏幕外** —— 尤其这个表单在小屏上是排在预览卡片下面的。焦点跳过去
    顺带把它滚进视野，读屏也会念出那一条错误。
  */
  React.useEffect(() => {
    if (!state || state.ok) return;

    const first = CHECKED_FIELDS.find((field) =>
      Boolean(state.fieldErrors?.[field]?.[0]),
    );
    if (!first) return;

    document.getElementById(fieldId(first))?.focus();
  }, [state]);

  if (state?.ok && state.data.submitted) {
    return <Submitted indexHref={indexHref} />;
  }

  /*
    预览用的那一份数据。

    名称空着时给一句占位 —— 一张完全没有文字的空卡片看不出「这里将来会长成什么样」，
    而那正是这块预览的用处。其余字段空就是空，卡片自己会收好（描述是空串就不渲染
    那一段，强调色解析不出来就不染色）。
  */
  const preview: LinkerCardData = {
    name: values.name || "你的站点",
    url: values.url,
    description: values.description,
    iconUrl: values.iconUrl || null,
    accentColor: accentColor || null,
    // 还没提交、自然也还没探测过 —— 这一档画成「未知」，不画成「失联」。
    reachability: "unknown",
    latencyMs: null,
  };

  return (
    <div className="flex flex-col gap-8 lg:grid lg:grid-cols-[minmax(0,1fr)_20rem] lg:items-start lg:gap-12">
      {/*
        预览排在表单**前面**，所以窄屏上是「先看见卡片长什么样，再填表」——
        参考实现也是这个顺序（它用 `order: -1` 达到同样的效果）。宽屏上才挪到右栏。
      */}
      <aside className="lg:sticky lg:top-24 lg:order-2">
        <p className="mb-3 text-xs text-muted-foreground">卡片预览</p>
        <LinkerCard link={preview} />
      </aside>

      <form
        action={formAction}
        className="flex flex-col gap-6 lg:order-1"
        onSubmit={() => {
          // 提交时把每个字段都判一遍：没失焦过的不该因此漏掉。
          setTouched(
            Object.fromEntries(CHECKED_FIELDS.map((field) => [field, true])),
          );
        }}
      >
        <FormField
          id={fieldId("name")}
          label="站点名称"
          description="50 字节以内，约 16 个汉字。"
          error={errorOf("name") ?? undefined}
        >
          <Input
            id={fieldId("name")}
            name="name"
            value={values.name}
            onChange={(event) => update("name", event.target.value)}
            onBlur={() => blur("name")}
            aria-invalid={Boolean(errorOf("name"))}
            aria-describedby={
              [
                `${fieldId("name")}-description`,
                errorOf("name") ? `${fieldId("name")}-error` : null,
              ]
                .filter(Boolean)
                .join(" ")
            }
            autoComplete="off"
          />
        </FormField>

        <div className="space-y-2">
          <FormField
            id={fieldId("url")}
            label="站点链接"
            description="以 https:// 开头，指向站点根，不要带路径。"
            error={errorOf("url") ?? undefined}
          >
            <Input
              id={fieldId("url")}
              name="url"
              type="url"
              inputMode="url"
              placeholder="https://example.com"
              value={values.url}
              onChange={(event) => update("url", event.target.value)}
              /*
                与校验同在失焦时触发，目的不同：校验确认输入结束，
                预检确认地址已定。不在 onChange 中触发，避免每次键入
                都发出请求并消耗匿名入口限额。
              */
              onBlur={(event) => {
                blur("url");
                void checkLink(event.target.value);
              }}
              aria-invalid={Boolean(errorOf("url"))}
              aria-describedby={
                [
                  `${fieldId("url")}-description`,
                  errorOf("url") ? `${fieldId("url")}-error` : null,
                ]
                  .filter(Boolean)
                  .join(" ")
              }
              autoComplete="off"
            />
          </FormField>
          <ProbeNote state={probe} note={probeNote} />
        </div>

        <FormField
          id={fieldId("description")}
          label="站点描述"
          description="170 字节以内。可以留空。"
          error={errorOf("description") ?? undefined}
          multiline
        >
          <Textarea
            id={fieldId("description")}
            name="description"
            rows={3}
            value={values.description}
            onChange={(event) => update("description", event.target.value)}
            onBlur={() => blur("description")}
            aria-invalid={Boolean(errorOf("description"))}
            aria-describedby={
              [
                `${fieldId("description")}-description`,
                errorOf("description") ? `${fieldId("description")}-error` : null,
              ]
                .filter(Boolean)
                .join(" ")
            }
          />
        </FormField>

        <FormField
          id={fieldId("iconUrl")}
          label="图标地址"
          description="以 https:// 开头，以 .jpg / .jpeg / .png / .svg / .webp 结尾。可以留空。"
          error={errorOf("iconUrl") ?? undefined}
        >
          <Input
            id={fieldId("iconUrl")}
            name="iconUrl"
            type="url"
            inputMode="url"
            placeholder="https://example.com/icon.png"
            value={values.iconUrl}
            onChange={(event) => update("iconUrl", event.target.value)}
            onBlur={() => blur("iconUrl")}
            aria-invalid={Boolean(errorOf("iconUrl"))}
            aria-describedby={
              [
                `${fieldId("iconUrl")}-description`,
                errorOf("iconUrl") ? `${fieldId("iconUrl")}-error` : null,
              ]
                .filter(Boolean)
                .join(" ")
            }
            autoComplete="off"
          />
        </FormField>

        {/*
          强调色。

          ⚠️ 它是**访客自己站点的品牌色**，所以该由访客定 —— 站主在后台也能改，
          但那是他同意之后的事，不是他单方面裁定。

          `ColorField` 是本站既有的那个控件（取色器 + 十六进制文本框），它本身
          不带 `name`；真正提交的是下面那个隐藏字段，装的是 `R G B / A`。
        */}
        <div className="flex flex-col gap-2">
          <ColorField
            id="linker-apply-accent"
            label="卡片强调色"
            value={accentHex}
            onChange={setAccentHex}
          />

          <div className="flex items-center gap-3">
            <Label
              htmlFor="linker-apply-accent-alpha"
              className="shrink-0 text-xs font-normal text-muted-foreground"
            >
              不透明度
            </Label>
            <input
              id="linker-apply-accent-alpha"
              type="range"
              min={0}
              max={100}
              step={5}
              value={accentAlpha}
              onChange={(event) =>
                setAccentAlpha(Number(event.target.value))
              }
              className="h-1.5 w-full max-w-40 cursor-pointer appearance-none rounded-full bg-muted accent-primary"
            />
            <span className="w-10 shrink-0 text-right text-xs tabular-nums text-muted-foreground">
              {accentAlpha}%
            </span>
          </div>

          <p className="text-xs text-muted-foreground">
            不选也可以 —— 卡片会跟着本站的配色走。
          </p>

          <input type="hidden" name="accentColor" value={accentColor} />
        </div>

        {/* 总括那一句。字段级的话由每个输入框下面那一行负责。 */}
        {state && !state.ok ? (
          <p role="alert" className="text-sm text-caution">
            {state.message}
          </p>
        ) : null}

        <SubmitButton />
      </form>
    </div>
  );
}

/**
 * 预检结果那一行。
 *
 * ⚠️ **它永远不阻止提交。** 测不通也照样能提交 —— 由站主在后台定夺。
 * 一个「测不通就不让提交」的实现会挡掉一批真的能用的站（对方的防火墙挡了我们的
 * 探测、那一刻网络抖了、站点只能在某些地区访问）。
 *
 * ⚠️ **`idle` 什么都不渲染。** 还没填地址、或者预检自己出了问题，都不该在表单上
 * 留下一句话 —— 后者是我们的问题，不该让提交方看见。
 */
function ProbeNote({ state, note }: { state: ProbeState; note: string }) {
  if (state === "idle") return null;

  if (state === "checking") {
    return <p className="text-xs text-muted-foreground">正在检测…</p>;
  }

  if (state === "refused") {
    return <p className="text-xs text-destructive">{note}</p>;
  }

  /*
    ⚠️ 三档的说法各不相同，而**「未知」不能说成「打不开」** ——
    超时与 4xx/5xx 说明不了任何事（见 `lib/linker/connectivity.ts`）。
    把不知道说成打不开，会让提交方去改一个其实没问题的地址。
  */
  const text = {
    online: `地址可以访问。${note}`,
    offline: "地址暂时无法访问。仍然可以提交，由站主确认。",
    unknown: "未能确认地址状态。仍然可以提交。",
  }[state];

  return (
    <p
      className={cn(
        "text-xs",
        state === "online" ? "text-success" : "text-muted-foreground",
      )}
    >
      {text}
    </p>
  );
}

/**
 * 提交按钮。
 *
 * 单独一个组件是必须的：`useFormStatus` 读的是**最近的祖先 `<form>`** 的状态，
 * 写在表单组件自己身体里拿到的一直是初始值。
 */
function SubmitButton() {
  const { pending } = useFormStatus();

  return (
    <Button type="submit" disabled={pending} className="w-full sm:w-auto">
      {pending ? (
        <Loader2Icon aria-hidden className="animate-spin motion-reduce:animate-none" />
      ) : (
        <SendIcon aria-hidden />
      )}
      {pending ? "正在提交" : "提交申请"}
    </Button>
  );
}

/**
 * 提交成功之后。
 *
 * `indexHref` 为 `null` 表示站主尚未建立展示页。此时不渲染返回按钮：返回不存在
 * 的地址，比停留在本页更让人困惑。
 */
function Submitted({ indexHref }: { indexHref: string | null }) {
  return (
    <div className="rounded-2xl border border-border/60 px-6 py-14 text-center">
      <CheckCircle2Icon aria-hidden className="mx-auto size-8 text-success" />

      {/*
        ⚠️ 只说「已提交」，不说「这条以前有没有」。

        服务端刻意不在成功响应里区分「新进来的」与「早就有了」—— 那两句话的差别本身
        是一个出口：能逐一来试的人可以借它问出「这个站在你们的友链里面吗」，而那是
        站主还没审核过的信息。这里也不要自己补一句更具体的话。
      */}
      <p className="mt-4 text-sm text-muted-foreground">
        申请已提交，等待站主审核。
      </p>

      {indexHref === null ? null : (
        /*
          Base UI 使用 `render`，Radix 使用 `asChild`（全项目统一采用前者）。
          `nativeButton={false}` 声明底层不渲染 `<button>`；省略时会给 `<a>`
          附上按钮的按键与角色属性。
        */
        <Button
          variant="outline"
          nativeButton={false}
          render={<Link href={indexHref} />}
          className="mt-6"
        >
          返回友链列表
        </Button>
      )}
    </div>
  );
}
