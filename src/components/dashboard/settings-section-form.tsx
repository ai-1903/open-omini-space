"use client";

import { HammerIcon } from "lucide-react";
import * as React from "react";
import { useActionState } from "react";
import { useFormStatus } from "react-dom";

import { MediaListField } from "@/components/dashboard/media-list-field";
import { NumberSlider } from "@/components/dashboard/number-slider";
import { StepsSlider } from "@/components/dashboard/steps-slider";
import { useToast } from "@/components/feedback/toast";
import { IdentityAppearancePanel } from "@/components/identity/identity-appearance-panel";
import { Button } from "@/components/ui/button";
import { AppearancePageFormContext } from "@/components/settings/appearance-page-form";
import { InlineMultiPicker } from "@/components/ui/inline-picker";
import {
  LoadingPreview,
  readPreviewValues,
} from "@/components/dashboard/loading-preview";
import { Card, CardContent } from "@/components/ui/card";
import { ColorPickerButton } from "@/components/ui/color-picker";
import { ImageField } from "@/components/ui/image-field";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioField } from "@/components/ui/radio-field";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { SortableListField } from "@/components/ui/sortable-list-field";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { TimezoneField } from "@/components/ui/timezone-field";
import {
  saveSettingsAction,
  type SettingsFormState,
} from "@/lib/actions/settings";
import type { SiteSetting } from "@/lib/db/schema";
import { settingsBlockAnchor } from "@/lib/search/settings-anchor";
import { coverPresetValues } from "@/lib/settings/covers";
import {
  SECRET_CONTROLS,
  blocksForSection,
  conditionHolds,
  type SelectOption,
  type SettingDescriptor,
} from "@/lib/settings/registry";
import { SecretField } from "@/components/ui/secret-field";
import { cn } from "@/lib/utils";

/**
 * The fields of one settings module, rendered entirely from the registry.
 *
 * Every control, label, help text, and default comes from a
 * `SettingDescriptor`. Nothing here knows the name of a single setting, so
 * adding one is a change to `lib/settings/registry.ts` and nothing else.
 *
 * A note on the controlled inputs: these are Base UI `FieldControl`s, and an
 * earlier version passed `defaultValue`. When the server data changed after a
 * save, that flipped the default and triggered "changing the default value
 * state of an uncontrolled FieldControl". Holding the initial value in local
 * state once on mount and driving the inputs from it decouples them from the
 * server refresh and removes the warning.
 */

type FieldValue = string | boolean | string[];

/** The value a control should show, as the string a form submits. */
function toFormString(descriptor: SettingDescriptor, value: unknown): string {
  if (value === null || value === undefined) return "";
  if (descriptor.control === "json") return JSON.stringify(value, null, 2);
  return String(value);
}

function initialValues(
  descriptors: readonly SettingDescriptor[],
  settings: readonly SiteSetting[],
  presetValues?: Record<string, FieldValue>,
): Record<string, FieldValue> {
  const byKey = new Map(settings.map((setting) => [setting.key, setting]));
  const values: Record<string, FieldValue> = {};

  for (const descriptor of descriptors) {
    // `custom` renders no input, so it contributes no form value.
    if (descriptor.control === "custom") continue;

    /*
      ════════════════════════════════════════════════════════════════════════
        只写控件：**永远给空串**，绝不把库里的值放进来
      ════════════════════════════════════════════════════════════════════════
      这是「密钥不进浏览器」的四道保证里的第一道。这个组件是**客户端组件**，它收到的
      props 与它的 state 都会被序列化进 HTML —— 这里若放真值，密钥就跟着出去了，
      而输入框做成 `type="password"` 只是把它显示成圆点，值仍然在文档里（复制、
      查看源代码、RSC 载荷都能拿到）。

      空串同时表达「不修改」—— 保存那一步会跳过它。
    */
    if (SECRET_CONTROLS.has(descriptor.control)) {
      values[descriptor.key] = "";
      continue;
    }

    // A missing row falls back to the registry default, so the page still shows
    // something sensible on a database that has not been seeded.
    const stored = byKey.get(descriptor.key)?.value;

    /*
      被代码钉死的项不看库里一行。

      理由见 `SettingDescriptor.locked`：库里的值与生效值是两件事，而界面要显示的是
      生效值。少了本句，一台从正式版换到内测版的机器上，库里存着站主当年设为关的
      false，界面就会显示成关 —— 而开关按不动，人也改不回来。
    */
    const value = descriptor.locked
      ? descriptor.default
      : stored === undefined
        ? descriptor.default
        : stored;

    if (descriptor.control === "checkbox-list") {
      // Only strings survive. A value written by an older build, or by hand,
      // may hold something else — dropping it is better than rendering a
      // checkbox that can never be unchecked.
      values[descriptor.key] = Array.isArray(value)
        ? value.filter((item): item is string => typeof item === "string")
        : [];
      continue;
    }

    /*
      有序列表：**保住顺序**，并丢掉认不出的项。

      与上面那个有一处不同 —— 这一种顺带滤掉「已经不在 `constraints.options` 里」的
      值，而那是**必需的**：它的选项在代码里（例如验证提供方目录），所以这里认得出哪个
      合法。库里留着一个已删除提供方的 id 时，不滤掉会让校验层拒绝整个提交 ——
      而症状是「设置页保存不了」，指向的是一个早就删掉的东西。

      注意**不排序、不去重**：顺序就是值本身（第一项是默认首选），任何整理都是在篡改
      存下来的意图。
    */
    if (descriptor.control === "sortable-list") {
      const allowed = new Set(
        (descriptor.constraints?.options ?? []).map((option) => option.value),
      );

      values[descriptor.key] = Array.isArray(value)
        ? value
            .filter((item): item is string => typeof item === "string")
            .filter((item) => allowed.size === 0 || allowed.has(item))
        : [];
      continue;
    }

    /*
      有形状的那一个：走收敛函数而不是 `String(value)`。

      收敛而不是直接信任，理由与 `checkbox-list` 那条一样 —— 库里可能存着旧版本写的、
      或者被人手工改坏的值，而一个 `{ mode: undefined }` 流进单选组只会渲染出一个三档
      全不选的状态，看起来像「还没配」而不是「配坏了」。
    */
    if (descriptor.control === "media-list") {
      values[descriptor.key] = coverPresetValues(value);
      continue;
    }

    values[descriptor.key] =
      descriptor.control === "boolean"
        ? Boolean(value)
        : toFormString(descriptor, value);
  }

  /*
    不在本页渲染、只参与 `visibleWhen` 求值的值。

    主题详情页把「切换主题」一项从表单里拿掉，而其余各项的显隐条件仍引用该键；
    缺少初始值时条件一律不成立，整页会变成空白。此处只补草稿，不生成控件，也不参与
    提交 —— 存值保持原样，服务端对未提交的键本就跳过。
  */
  return { ...values, ...presetValues };
}

export function SettingsSectionForm({
  descriptors,
  settings,
  dynamicOptions,
  serverZone,
  secretsSet = [],
  previewKind,
  presetValues,
}: {
  descriptors: readonly SettingDescriptor[];
  settings: readonly SiteSetting[];
  /**
   * 目前**已经有存下值**的只写字段的键名。
   *
   * 只传键名，绝不传值 —— 这个组件的 props 会被序列化进 HTML。它唯一的用途是让输入框
   * 能显示「已设置 / 尚未设置」。
   *
   * 注意服务端页在把 `settings` 交给这里之前，**已经**把 `secret` 控件的值抹成了空串，
   * 所以那份 props 里也没有真值可泄露。这个清单是那一步之外额外的信息：值被抹掉之后，
   * 界面仍然需要知道「它本来是有的」。
   */
  secretsSet?: readonly string[];
  /**
   * 服务器时区，由服务端页面读好递下来。
   *
   * 客户端拿不到它 —— `Intl.DateTimeFormat().resolvedOptions().timeZone` 在浏览器里
   * 给的是**访客**的时区。而「跟随服务器时区」这句话如果要落到实处，就得说出服务器
   * 到底在哪个时区，所以这一个值必须从服务端来。
   */
  serverZone: string;
  /**
   * 选项来自数据库、而不是来自注册表的设置项，按 key 传进来。
   *
   * 只有 `checkbox-list` 会用到：一个 `select` 的可选项是产品决定的事实（浅色/深色/
   * 跟随系统），写在注册表里就够了；而「有哪些分类可选」是站点的数据，注册表不可能知道。
   * 注册表给出这个控件**是什么**，这里给出它**有哪些选项**。
   */
  dynamicOptions?: Record<string, readonly SelectOption[]>;
  /**
   * 这一组要不要带一块**实时预览**，带哪一种。
   *
   * ⚠️ 传的是**字符串**，不是组件、也不是渲染函数。
   *
   * 预览要跟着草稿走，而草稿状态活在这个组件里面 —— 所以它只能在这里渲染。
   * 传函数横跨不了 RSC 边界（服务端页面到客户端组件），传元素又拿不到草稿。
   * 传一个字符串，由这里自己按它挑，是唯一同时成立的做法。
   *
   * 于是那一组设置**照旧走通用渲染器**，不必为了一块预览把整组重写一遍 ——
   * 这与「外观 → 主题」那种整页专属面板是不同的取舍：那里每一项本身就不是
   * 一个控件对一个键。
   */
  previewKind?: "loading" | "identity-authorize";
  /**
   * 只进草稿、不渲染控件的初值。
   *
   * 主题详情页据此把被排除的键（`appearance.theme`）留给 `visibleWhen` 求值：筛掉
   * 控件不等于让条件失明。键不能出现在本页渲染的描述符里，否则会多出一个重复控件。
   */
  presetValues?: Record<string, FieldValue>;
}) {
  const toast = useToast();
  const pageForm = React.useContext(AppearancePageFormContext);

  const [state, formAction, pending] = useActionState<SettingsFormState, FormData>(
    saveSettingsAction,
    null,
  );

  const [values, setValues] = React.useState(() =>
    initialValues(descriptors, settings, presetValues),
  );

  /*
    哪些只写字段**已经有值**。只用来显示「已设置 / 尚未设置」。

    ── 这里不再有 willClear 那一套 ──────────────────────────────────────────
    曾经有过：一个记录「保存后清除」的 state，配合一个隐藏信号字段。站主把重置改成
    「弹窗确认 + 即时生效」之后它就没有存在的理由了 —— 现在没有任何「待生效」的状态，
    重置在点确认的那一刻就完成了，不需要在两次保存之间被记住。
  */
  const secrets = React.useMemo(() => new Set(secretsSet), [secretsSet]);

  /*
    描述符放进 ref，供下面那个 effect 读。

    ── 为什么不直接写进依赖数组 ────────────────────────────────────────────
    `descriptors` 是服务端每次渲染新建的数组，**引用每次都不同**。放进依赖数组会让
    那个 effect 每次渲染都重跑（它靠 `handled` ref 才没有重复弹 toast），而且 React 会
    报一条「依赖数组的长度在两个渲染之间变了」的警告 —— 那条是我造成的噪音，而噪音会
    让真正的问题被忽略。用 ref 读「最新的值」、依赖保持 `[state, toast]`：那个 effect
    真正关心的是 **state 变了**，描述符只是它顺手要用的一份当前数据。

    ── 为什么同步写在 effect 里，而不是渲染期间 ────────────────────────────
    渲染期间写 ref 会被 `react-hooks/refs` 拦下，而且那个规则是对的：并发渲染下一次
    渲染可能被丢弃，写进去的值就脏了。

    同步的 effect **声明在下面那个之前**，所以同一次提交里它先跑 —— 等到读它的那个
    effect 执行时，ref 里已经是这一次渲染的值。这个顺序由声明位置保证，是确定的。
  */
  const descriptorsRef = React.useRef(descriptors);

  React.useEffect(() => {
    descriptorsRef.current = descriptors;
  }, [descriptors]);

  // Report the outcome once per state object. A ref remembers the last one
  // handled, so a re-render cannot fire a second toast for the same result.
  const handled = React.useRef<SettingsFormState>(null);

  React.useEffect(() => {
    if (state === handled.current) return;
    handled.current = state;
    if (!state) return;

    const savedKeys = new Set(state.ok ? state.data.key.split(",") : state.savedKeys);
    if (savedKeys.size > 0) {
      setValues((previous) => {
        const next = { ...previous };
        let changed = false;

        for (const descriptor of descriptorsRef.current) {
          if (savedKeys.has(descriptor.key) && SECRET_CONTROLS.has(descriptor.control) && next[descriptor.key] !== "") {
            next[descriptor.key] = "";
            changed = true;
          }
        }

        return changed ? next : previous;
      });
    }

    if (state.ok) toast.success("设置已保存");
    else toast.error(savedKeys.size > 0 ? "部分设置未保存" : "保存失败", state.message);
  }, [state, toast]);

  const fieldErrors = pageForm?.errors ?? (state && !state.ok ? state.fieldErrors : undefined);

  const setValue = (key: string, value: FieldValue) =>
    setValues((previous) => ({ ...previous, [key]: value }));

  /*
   * `custom` controls are excluded, not rendered as a fallback. They have no
   * generic HTML representation, and before this filter existed they fell
   * through to the text-input branch and showed up as an empty box — a field
   * that looks editable, submits nothing the action will accept, and silently
   * does nothing. Their own pages render a bespoke editor instead.
   */
  const editable = descriptors.filter(
    (descriptor) => descriptor.control !== "custom",
  );

  // A module the registry declares but has no editable settings for yet still
  // gets a page — the category overview links to it, so it cannot 404.
  if (editable.length === 0) {
    return <UnderConstruction />;
  }

  /*
    `visibleWhen` 对着**当前草稿**求值，所以受它控制的字段跟着同一个表单里的开关实时
    显隐，不必等一次保存往返。

    它引用的那个键必须也在这个模块里 —— 否则条件永远不会成立，字段会一直藏着。这是一
    处注册表写错就立刻看得见的错误（那一项直接不见了），不需要额外加断言。

    隐藏的字段不渲染，于是也不提交；`saveSettingsAction` 对「一个值都没提交」的键直接
    跳过，已存的值原样留着。开关来回拨不会把已经选好的清单清空。
  */
  const visible = editable.filter(
    (descriptor) =>
      !descriptor.visibleWhen ||
      conditionHolds(descriptor.visibleWhen, values),
  );

  /*
    分块只负责布局与稳定锚点。一个页面的可见字段由页底保存按钮统一提交。

    ── 归属不明的字段挂在最后 ──────────────────────────────────────────────
    声明了块、却有字段的 `block` 对不上任何一块（写错 id，或者加了字段忘了分块）时，
    它落进一块没有小标题的卡片。**不能直接丢掉** —— 那样症状是「某个设置项在页面上
    消失了」，而它看起来只像是自己没找对地方。
  */
  const page = descriptors[0];
  const declared = page ? blocksForSection(page.group, page.section ?? "") : [];

  const grouped = declared
    .map((block) => ({
      meta: block,
      items: visible.filter((descriptor) => (descriptor.block ?? "") === block.id),
    }))
    .filter((entry) => entry.items.length > 0);

  const claimed = new Set(declared.map((block) => block.id));
  const unclaimed = visible.filter(
    (descriptor) => !claimed.has(descriptor.block ?? ""),
  );

  if (unclaimed.length > 0) {
    grouped.push({ meta: { id: "__rest", label: "" }, items: unclaimed });
  }

  const fields = (
    <>
      {/*
        跟着草稿走的那块快速预览。整节渲染一次，不放进下面按块分的循环里 ——
        它服务的是整个分区，而不是某一个字段块。
      */}
      {previewKind === "identity-authorize" ? (
        <IdentityAppearancePanel
          layout={values["identity.appearance.layout"]}
          theme={values["identity.appearance.theme"]}
          showBranding={values["identity.appearance.showBranding"]}
          accentColor={values["identity.appearance.accentColor"]}
          footerNote={values["identity.appearance.footerNote"]}
        />
      ) : null}

      {grouped.map(({ meta, items }) => (
        <section
          key={meta.id}
          /*
            块容器带稳定锚点，供搜索结果直接落到对应分块。形状与
            lib/search/features.ts 的词条地址逐字对应，拼接规则见
            lib/search/settings-anchor.ts。

            滚动落点让开后台顶栏：顶栏是 sticky，高度由 --dashboard-header-h
            公布，额外留 1.5rem 的呼吸空间。写法与 changelog-toc 的侧栏同一份。
          */
          id={
            page
              ? settingsBlockAnchor(page.group, page.section ?? "", meta.id)
              : undefined
          }
          className="space-y-4 scroll-mt-[calc(var(--dashboard-header-h,3.5rem)+1.5rem)]"
        >
          {meta.label ? (
            <div>
              <h2 className="text-sm font-medium tracking-tight">
                {meta.label}
              </h2>
              {meta.description ? (
                <p className="mt-1 text-xs text-muted-foreground">
                  {meta.description}
                </p>
              ) : null}
            </div>
          ) : null}

          {previewKind === "loading" && meta.id === "loading" ? (
            <LoadingPreview
              {...readPreviewValues({
                loaderStyle: values["appearance.loaderStyle"],
                loadingBar: values["appearance.loadingBar"],
                loadingQuote: values["appearance.loadingQuote"],
                loadingGlow: values["appearance.loadingGlow"],
              })}
            />
          ) : null}

          <Card>
            <CardContent className="space-y-6">
              {items.map((descriptor) => (
                <Field
                  key={descriptor.key}
                  descriptor={descriptor}
                  options={
                    dynamicOptions?.[descriptor.key] ??
                    descriptor.constraints?.options ??
                    []
                  }
                  value={values[descriptor.key] ?? ""}
                  error={fieldErrors?.[descriptor.key]?.[0]}
                  serverZone={serverZone}
                  onChange={(next) => setValue(descriptor.key, next)}
                  secretState={
                    SECRET_CONTROLS.has(descriptor.control)
                      ? { hasStoredValue: secrets.has(descriptor.key) }
                      : undefined
                  }
                />
              ))}
            </CardContent>
          </Card>
        </section>
      ))}
    </>
  );

  if (pageForm) return <div className="space-y-10">{fields}</div>;

  return (
    <form action={formAction} className="space-y-10">
      <fieldset disabled={pending} className="min-w-0 space-y-10">{fields}</fieldset>
      <SaveBar error={state && !state.ok ? state.message : undefined} />
    </form>
  );
}

/** 保存栏位于所属表单内，未滚到底部时吸底停靠，有改动时显示「有改动」提示。 */
export function SaveBar({ error }: { error?: string }) {
  const { pending } = useFormStatus();
  const barRef = React.useRef<HTMLDivElement | null>(null);
  const [dirty, setDirty] = React.useState(false);
  const wasPending = React.useRef(false);

  React.useEffect(() => {
    if (wasPending.current && !pending && !error) {
      setDirty(false);
    }
    wasPending.current = pending;
  }, [pending, error]);

  React.useEffect(() => {
    const form = barRef.current?.closest("form");
    if (!form) return;

    const markDirty = () => setDirty(true);
    const onFormClick = (event: MouseEvent) => {
      const target = event.target;
      if (
        target instanceof HTMLElement &&
        target.closest('[role="switch"], [role="radio"], [role="checkbox"], [role="tab"], [role="option"]')
      ) {
        setDirty(true);
      }
    };

    form.addEventListener("input", markDirty);
    form.addEventListener("change", markDirty);
    form.addEventListener("click", onFormClick);
    return () => {
      form.removeEventListener("input", markDirty);
      form.removeEventListener("change", markDirty);
      form.removeEventListener("click", onFormClick);
    };
  }, []);

  return (
    <div
      ref={barRef}
      className="sticky bottom-0 z-10 -mx-4 flex items-center gap-3 border-t border-border/75 bg-card/75 px-4 py-3 backdrop-blur-xl supports-[backdrop-filter]:bg-card/70 sm:-mx-6 sm:px-6 dark:bg-background/75"
    >
      {error ? (
        <p className="text-xs text-destructive" role="alert">
          {error}
        </p>
      ) : null}

      <Button type="submit" disabled={pending}>
        {pending ? "保存中…" : "保存设置"}
      </Button>

      {dirty && !pending ? (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-600 dark:text-amber-400">
          <span className="size-1.5 rounded-full bg-current" aria-hidden />
          有改动
        </span>
      ) : null}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Fields                                                                     */
/* -------------------------------------------------------------------------- */

function Field({
  descriptor,
  options,
  value,
  error,
  serverZone,
  onChange,
  secretState,
}: {
  descriptor: SettingDescriptor;
  /** 已经解析好的选项：来自注册表，或者来自 `dynamicOptions`。 */
  options: readonly SelectOption[];
  value: FieldValue;
  error?: string;
  /** 服务器所在时区。只有 `timezone` 控件用得到，见 `TimezoneField`。 */
  serverZone: string;
  onChange: (value: FieldValue) => void;
  /**
   * 只写控件（`secret`）需要的一点额外状态。**别的控件都忽略它。**
   *
   * 打包成一个 prop 而不是散成可选的参数，是因为它只在一种控件上成立 —— 摊平之后
   * 每个渲染分支都会看到一个与自己无关的参数，而「哪个控件该用哪个」就变成了要读代码
   * 才知道的事。
   */
  secretState?: {
    /** 服务端是否已有存下的值。**只是布尔**，不承载那个值本身。 */
    hasStoredValue: boolean;
  };
}) {
  const id = `setting-${descriptor.key}`;

  /*
   * A switch, not a checkbox. Both `value` and `uncheckedValue` are set, so the
   * form submits exactly one `"true"` or `"false"` either way — the action never
   * has to read "field absent" as "off", which is indistinguishable from "this
   * field was never rendered".
   *
   * Label and description sit on the left and the switch on the right, because
   * a switch reads as a state of the thing it is next to and the thing here is
   * described by the text.
   */
  /*
   * `image` 也走提前返回，理由和上面那个开关一样：`ImageField` 自带标签与说明
   * （它是 `ColorField` 那一类独立控件，不是这里的字段包装器），所以不能再套一层
   * 外面那个 `<Label>`——那会渲染出两个标签。
   *
   * 错误文案单独补上：`ImageField` 只把 `error` 用在 `aria-invalid` 上，不负责显示。
   */
  if (descriptor.control === "image") {
    return (
      <div>
        <ImageField
          id={id}
          name={descriptor.key}
          label={descriptor.label}
          hint={descriptor.description}
          value={String(value)}
          error={Boolean(error)}
          onChange={onChange}
        />
        <FieldError message={error} />
      </div>
    );
  }

  /*
    时区选择。

    提前返回：它自带标签与说明（下拉加文本框加偏移提示），套进外层那个 `<Label>` 会
    渲染出两个标签。与 `image` 同理。
  */
  if (descriptor.control === "timezone") {
    return (
      <div>
        <TimezoneField
          id={id}
          name={descriptor.key}
          label={descriptor.label}
          hint={descriptor.description}
          value={String(value)}
          error={Boolean(error)}
          serverZone={serverZone}
          onChange={onChange}
        />
        <FieldError message={error} />
      </div>
    );
  }

  /*
    单选列表。提前返回，理由同上：它自带标签（`<legend>`），套进外层那个 `<Label>`
    会渲染出两个。

    选项直接用外面传进来的那一份（注册表声明或 `dynamicOptions`），与 `select` 同一个
    来源 —— 两处各写一份的话，「有哪些档」就会有两个说法。
  */
  if (descriptor.control === "radio") {
    return (
      <div>
        <RadioField
          id={id}
          name={descriptor.key}
          label={descriptor.label}
          hint={descriptor.description}
          options={options}
          value={String(value)}
          onChange={onChange}
        />
        <FieldError message={error} />
      </div>
    );
  }

  /*
    一组图片。提前返回，理由同上：它自带标签与网格。

    `coverPresetValues` 在这里再过一次收敛，即使 `initialValues` 已经收敛过了 ——
    这一层是控件自己的防线，不该依赖调用方一定走了哪条分支。
  */
  if (descriptor.control === "media-list") {
    return (
      <div>
        <MediaListField
          id={id}
          name={descriptor.key}
          label={descriptor.label}
          hint={descriptor.description}
          value={coverPresetValues(value)}
          maxItems={descriptor.constraints?.maxItems}
          emptyHint="添加图片，或从相册中选择"
          onChange={onChange}
        />
        <FieldError message={error} />
      </div>
    );
  }

  /*
    一个复选框清单。

    提前返回，和上面 `image` 同理：此处无需套「一个输入框配一个标签」的结构。
    共享的多选选择器负责 iOS 分组列表外观与键盘语义，表单值仍按同名多值提交 ——
    空值哨兵 + 每个已选项一条隐藏输入，与之前的复选框一致。
  */
  if (descriptor.control === "checkbox-list") {
    const selected = Array.isArray(value) ? value : [];

    return (
      <div>
        <InlineMultiPicker
          ariaLabel={descriptor.label}
          caption={descriptor.label}
          options={options.map((option) => ({
            value: option.value,
            label: option.label,
          }))}
          values={selected}
          onChange={onChange}
        />
        <Description text={descriptor.description} />

        <input type="hidden" name={descriptor.key} value="" />
        {selected.map((item) => (
          <input key={item} type="hidden" name={descriptor.key} value={item} />
        ))}

        <FieldError message={error} />
      </div>
    );
  }

  if (descriptor.control === "sortable-list") {
    return (
      <div>
        <SortableListField
          name={descriptor.key}
          label={descriptor.label}
          hint={descriptor.description}
          options={options}
          value={Array.isArray(value) ? value : []}
          onChange={onChange}
        />
        <FieldError message={error} />
      </div>
    );
  }

  /*
    只写字段。

    提前返回：它自带标签与说明（`SecretField` 是一整块有自己结构的控件 —— 密码框
    加一个重置按钮加一行状态提示），套进外面那个 `<Label>` 会渲染出两个标签。
  */
  if (SECRET_CONTROLS.has(descriptor.control)) {
    return (
      <div>
        <SecretField
          id={id}
          name={descriptor.key}
          label={descriptor.label}
          hint={descriptor.description}
          value={String(value ?? "")}
          hasStoredValue={secretState?.hasStoredValue ?? false}
          onChange={onChange}
        />
        <FieldError message={error} />
      </div>
    );
  }

  if (descriptor.control === "boolean") {
    /*
      禁用只是让开关看起来关不掉。真正让改动不成立的是服务端两处（保存与读取都用
      注册表里的值），见 `SettingDescriptor.locked`。少了服务端半边，一个改过前端
      的人仍能提交上去并生效。
    */
    const locked = descriptor.locked === true;

    return (
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <Label htmlFor={id}>{descriptor.label}</Label>
          <Description text={descriptor.description} />
          <FieldError message={error} />
        </div>

        <Switch
          id={id}
          name={descriptor.key}
          checked={Boolean(value)}
          onCheckedChange={(next) => onChange(next)}
          disabled={locked}
          value="true"
          uncheckedValue="false"
          className="mt-0.5"
        />
      </div>
    );
  }

  const multiline = descriptor.control === "textarea" || descriptor.control === "json";
  const compact = descriptor.control === "select" || descriptor.control === "number" ||
    (descriptor.control === "text" && (descriptor.constraints?.maxLength ?? Infinity) <= 80);
  const describedBy = [
    descriptor.description && `${id}-description`,
    error && `${id}-error`,
  ].filter(Boolean).join(" ") || undefined;

  return (
    <FormField
      id={id}
      label={descriptor.label}
      description={descriptor.description}
      error={error}
      width={descriptor.control === "json" ? "stacked" : compact ? "compact" : "fill"}
      multiline={multiline}
    >

      {descriptor.control === "select" ? (
        <Select
          // Base UI renders a hidden input for `name`, so this participates in
          // the surrounding form exactly like a native control.
          name={descriptor.key}
          value={String(value)}
          onValueChange={(next) => onChange(next ?? "")}
          /*
           * `items` is what makes the *collapsed* trigger show a label rather
           * than the stored value. Base UI reads the label from the rendered
           * `SelectItem`s, and the popup is not mounted until it is opened — so
           * without this the trigger falls back to printing the raw value
           * ("system", "user") and only turns into Chinese once you open it.
           */
          items={options}
        >
          <SelectTrigger id={id} className="w-full" aria-invalid={Boolean(error)} aria-describedby={describedBy}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {options.map((option) => (
              <SelectItem key={option.value} value={option.value}>
                {option.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      ) : descriptor.control === "steps" ? (
        <StepsSlider
          id={id}
          name={descriptor.key}
          options={options}
          value={String(value)}
          label={descriptor.label}
          onChange={onChange}
        />
      ) : descriptor.control === "number-slider" ? (
        <NumberSlider
          id={id}
          name={descriptor.key}
          min={descriptor.constraints?.min ?? 0}
          max={descriptor.constraints?.max ?? 100}
          step={descriptor.constraints?.step}
          presets={descriptor.constraints?.presets}
          unit={descriptor.constraints?.unit}
          value={String(value)}
          label={descriptor.label}
          onChange={onChange}
        />
      ) : descriptor.control === "color" ? (
        <ColorInput
          id={id}
          descriptor={descriptor}
          value={String(value)}
          error={error}
          onChange={onChange}
        />
      ) : descriptor.control === "textarea" ||
        descriptor.control === "json" ? (
        <Textarea
          id={id}
          name={descriptor.key}
          value={String(value)}
          onChange={(event) => onChange(event.target.value)}
          rows={descriptor.control === "json" ? 4 : 3}
          aria-invalid={Boolean(error)}
          aria-describedby={describedBy}
          className={
            descriptor.control === "json" ? "font-mono text-sm" : undefined
          }
        />
      ) : (
        <Input
          id={id}
          name={descriptor.key}
          type={descriptor.control === "number" ? "number" : "text"}
          value={String(value)}
          onChange={(event) => onChange(event.target.value)}
          aria-invalid={Boolean(error)}
          aria-describedby={describedBy}
        />
      )}
    </FormField>
  );
}

/**
 * 颜色：预设色点、调色板、以及色值本身。
 *
 * 三者各回答一个不同的需求 —— 色点是「在站点配色里挑一个」，调色板是「找一个新颜色」，
 * 文本框是「从设计稿里粘一个精确值」。文本框是带 `name` 的那个，所以提交的永远是它
 * 该文本框内的字面量；调色板与色点仅向该文本框写入。
 *
 * 预设刻意**不**用「组件圆角」那种带档位的滑条。滑条表达的是「在一条连续的刻度上选了
 * 哪个位置」，而几组预设色之间没有刻度可言：把七个色相摆成一根滑条，等于暗示相邻两个
 * 之间存在中间态，可实际上拖动只能落在预设上。颜色本身画在按钮里就够了 —— 颜色没有
 * 比颜色本身更好的名字。
 */
function ColorInput({
  id,
  descriptor,
  value,
  error,
  onChange,
}: {
  id: string;
  descriptor: SettingDescriptor;
  value: string;
  error?: string;
  onChange: (value: FieldValue) => void;
}) {
  const swatches = descriptor.constraints?.swatches ?? [];
  const current = value.toLowerCase();

  return (
    <div className="space-y-2">
      {swatches.length > 0 ? (
        <div className="flex flex-wrap gap-2">
          {swatches.map((swatch) => {
            const selected = current === swatch.value.toLowerCase();

            return (
              <button
                key={swatch.value}
                type="button"
                // The label is the only naming a colour can have — it never
                // renders as text of its own.
                title={`${swatch.label} ${swatch.value}`}
                aria-label={`${swatch.label} ${swatch.value}`}
                aria-pressed={selected}
                onClick={() => onChange(swatch.value)}
                style={{ backgroundColor: swatch.value }}
                className={cn(
                  "size-7 rounded-full transition-transform hover:scale-110",
                  selected
                    ? "ring-2 ring-foreground ring-offset-2 ring-offset-background"
                    : "ring-1 ring-border",
                )}
              />
            );
          })}
        </div>
      ) : null}

      <div className="relative flex items-center">
        <ColorPickerButton
          value={value}
          onChange={onChange}
          label={`${descriptor.label}调色板`}
          alpha={false}
          className="absolute top-1.5 bottom-1.5 left-1.5 z-10 h-auto! w-auto! aspect-square rounded-[5px]!"
        />
        <Input
          id={id}
          name={descriptor.key}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          aria-invalid={Boolean(error)}
          placeholder="#0066cc"
          className="pl-9.5! font-mono text-sm"
        />
      </div>
    </div>
  );
}

function Description({ text }: { text?: string }) {
  if (!text) return null;
  return (
    <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{text}</p>
  );
}

function FieldError({ message }: { message?: string }) {
  if (!message) return null;
  return (
    <p className="mt-1 text-xs text-destructive" role="alert">
      {message}
    </p>
  );
}

/** Placeholder for a module the registry declares but has no settings for yet. */
function UnderConstruction() {
  return (
    <Card>
      <CardContent className="flex items-center gap-3 py-10 text-sm text-muted-foreground">
        <HammerIcon className="size-4 shrink-0" />
        <span>本模块尚未接入设置项。</span>
      </CardContent>
    </Card>
  );
}
