"use client";

import * as React from "react";

import { useToast } from "@/components/feedback/toast";
import { Button } from "@/components/ui/button";
import { AppearancePageFormContext } from "@/components/settings/appearance-page-form";
import {
  saveStructuredSettingAction,
  type StructuredFormState,
} from "@/lib/actions/structured";
import {
  STRUCTURED_KEY_FIELD,
  STRUCTURED_VALUE_FIELD,
  type StructuredSettingKey,
} from "@/lib/validation/structured";

/**
 * 结构化设置项的保存外壳。
 *
 * 三个编辑器（社交链接、页脚、导航栏）公用的那一半：`useActionState`、结果 toast、
 * 两个隐藏字段、底部那条粘住的保存栏。差异只在中间的字段区域，由 `children` 传入。
 *
 * ── 提交的是一整份草稿 ──────────────────────────────────────────────────
 * 表单里只有两个隐藏字段：哪个设置项、以及整个草稿的 JSON。编辑器因此不必给每个
 * 输入挂 `name=` 再把它们逐个拼回对象 —— 那正是 `background-editor` 现在的写法，
 * 五种背景类型各读一组不同的字段，每加一种就要多一处 switch。这里 `draft` 是什么，
 * 存进去的就是什么。
 *
 * 代价是拿不到逐字段的错误定位：`saveStructuredSettingAction` 校验的是整个值，表单
 * 里也不存在对应的字段名。所以错误以一句完整的话呈现（由 schema 自己给出，比如
 * 「同一个平台只能添加一次」），而不是标红某一个输入框。对这种「几个小对象组成的
 * 列表」来说，一句话说清楚问题比定位到第几行更实用。
 */
type StructuredSettingFormProps = {
  settingKey: StructuredSettingKey;
  draft: unknown;
  savedHint: string;
  children: React.ReactNode;
};

export function StructuredSettingForm(props: StructuredSettingFormProps) {
  const page = React.useContext(AppearancePageFormContext);
  if (!page) return <StandaloneStructuredSettingForm {...props} />;

  const { settingKey, draft, savedHint, children } = props;
  const error = page.errors[settingKey]?.[0];
  return (
    <div className="space-y-5">
      <input type="hidden" name={settingKey} value={JSON.stringify(draft)} />
      {children}
      {error ? <p className="text-xs text-destructive" role="alert">{error}</p> : null}
      <p className="text-xs text-muted-foreground">{savedHint}</p>
    </div>
  );
}

function StandaloneStructuredSettingForm({
  settingKey,
  draft,
  savedHint,
  children,
}: StructuredSettingFormProps) {
  const toast = useToast();

  const [state, formAction, pending] = React.useActionState<
    StructuredFormState,
    FormData
  >(saveStructuredSettingAction, null);

  // Report the outcome once per state object. A ref remembers the last one
  // handled, so a re-render cannot fire a second toast for the same result.
  const handled = React.useRef<StructuredFormState>(null);

  React.useEffect(() => {
    if (state === handled.current) return;
    handled.current = state;
    if (!state) return;

    if (state.ok) {
      toast.success("设置已保存");
    } else {
      toast.error("保存失败", state.message);
    }
  }, [state, toast]);

  const error = state && !state.ok ? state.message : undefined;

  return (
    <form action={formAction} className="space-y-5">
      <input type="hidden" name={STRUCTURED_KEY_FIELD} value={settingKey} />
      <input
        type="hidden"
        name={STRUCTURED_VALUE_FIELD}
        value={JSON.stringify(draft)}
      />

      {children}

      <div className="space-y-2 border-t border-border py-3">
        {/*
          错误同时进 toast 和这里。toast 四秒后就没了，而「为什么存不上」是用户
          需要一边看一边改的信息 —— 它得留在屏幕上。
        */}
        {error ? (
          <p className="text-xs text-destructive" role="alert">
            {error}
          </p>
        ) : null}

        <div className="flex items-center gap-3">
          <Button type="submit" disabled={pending}>
            {pending ? "保存中…" : "保存设置"}
          </Button>
          <p className="text-xs text-muted-foreground">{savedHint}</p>
        </div>
      </div>
    </form>
  );
}
