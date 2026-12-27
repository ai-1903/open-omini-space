"use client";

import {
  ArrowDownIcon,
  ArrowUpIcon,
  PlusIcon,
  XIcon,
} from "lucide-react";
import type { ReactNode } from "react";

import type { SelectOption } from "@/lib/settings/registry";

/**
 * 有序多选：从一列选项里挑几个，**顺序即优先级**。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么不用拖拽
 * ══════════════════════════════════════════════════════════════════════════
 * 拖拽在这个项目里已经有了（媒体列表、九宫格预览），但它有一个这里不划算的代价：
 * **键盘用户做不了**。上下按钮天然可聚焦、可朗读（「上移 Cloudflare Turnstile」），
 * 而拖拽要额外实现键盘等价物、还要处理进入/离开目标区域的朗读。
 *
 * 而这个控件的典型用法只有二到三项（三家人机验证服务），上下移动最多点一次。
 * 拖拽省下的那一次点击，换不来一整套无障碍分支。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  值怎么提交：多个同名隐藏输入 + 一个空值哨兵
 * ══════════════════════════════════════════════════════════════════════════
 * 与 `checkbox-list` 同一套。每个**已启用**的项贡献一个同名的隐藏输入，**按当前顺序**
 * 排列 —— 提交上来的 `FormData` 因此天然带着顺序，服务端不必再解析一个「排序」字段。
 *
 * 哨兵那一个也不能省：一个都不启用时，这一组不提交任何值，而「一个都没选」与
 * 「这一项根本没渲染」在 `FormData` 里长得一模一样 —— 前者是「清空」，后者是
 * 「别动」。多提交一个空串，两种意图就分得开；schema 那边会把它滤掉。
 *
 * ── 按钮必须写 `type="button"` ────────────────────────────────────────────
 * 它们在一个 `<form>` 里。HTML 的默认值是 `type="submit"`，于是「上移」会**提交设置
 * 表单** —— 而那看起来像「保存成功了」，因为确实保存了（只是保存的是移动之前的值）。
 * 这类 bug 很难从界面上认出来。
 */
export function SortableListField({
  name,
  label,
  hint,
  options,
  value,
  onChange,
}: {
  /** 表单字段名。所有隐藏输入共用它。 */
  name: string;
  label: string;
  hint?: string;
  options: readonly SelectOption[];
  /** 已选中的项，**顺序有意义**。 */
  value: readonly string[];
  onChange: (value: string[]) => void;
}) {
  const byValue = new Map(options.map((option) => [option.value, option]));
  // 已选的项在 `options` 里找得到就显示它的标签；找不到也保留一行，见下面那段。
  const selected = value.map((item) => byValue.get(item) ?? fallback(item));
  const available = options.filter((option) => !value.includes(option.value));

  const move = (index: number, delta: number) => {
    const target = index + delta;
    if (target < 0 || target >= value.length) return;

    const next = [...value];
    [next[index], next[target]] = [next[target], next[index]];
    onChange(next);
  };

  return (
    <fieldset>
      <legend className="text-sm font-medium">{label}</legend>
      {hint ? (
        <p className="mt-1 text-xs text-muted-foreground">{hint}</p>
      ) : null}

      {/* 空值哨兵。见文件头那段论证 —— 它不能省。 */}
      <input type="hidden" name={name} value="" />

      {selected.length === 0 ? (
        <p className="mt-3 rounded-lg border border-dashed border-border/70 px-3 py-2.5 text-xs text-muted-foreground">
          还没有启用任何一项。从下面添加。
        </p>
      ) : (
        <ol className="mt-3 space-y-1">
          {selected.map((option, index) => (
            <li
              key={option.value}
              className="flex items-center gap-2 rounded-lg border border-border/70 px-2.5 py-1.5"
            >
              {/*
                序号。它同时承担两件事：告诉读屏「这是第几项」，以及让「第一项就是
                默认首选」这件事在界面上看得见 —— 光看一列没有编号的行，不会想到
                顺序有意义。
              */}
              <span className="w-4 shrink-0 text-center text-[11px] tabular-nums text-muted-foreground">
                {index + 1}
              </span>

              {/* 这个才是提交上去的值。 */}
              <input type="hidden" name={name} value={option.value} />

              <span className="min-w-0 flex-1">
                <span className="block truncate text-xs">{option.label}</span>
                {option.description ? (
                  <span className="mt-0.5 block text-[11px] text-muted-foreground">
                    {option.description}
                  </span>
                ) : null}
              </span>

              <span className="flex shrink-0 items-center gap-0.5">
                <RowButton
                  label={`上移 ${option.label}`}
                  disabled={index === 0}
                  onClick={() => move(index, -1)}
                >
                  <ArrowUpIcon className="size-3.5" />
                </RowButton>
                <RowButton
                  label={`下移 ${option.label}`}
                  disabled={index === selected.length - 1}
                  onClick={() => move(index, 1)}
                >
                  <ArrowDownIcon className="size-3.5" />
                </RowButton>
                <RowButton
                  label={`移除 ${option.label}`}
                  onClick={() =>
                    onChange(value.filter((item) => item !== option.value))
                  }
                >
                  <XIcon className="size-3.5" />
                </RowButton>
              </span>
            </li>
          ))}
        </ol>
      )}

      {available.length > 0 ? (
        <ul className="mt-3 space-y-1">
          {available.map((option) => (
            <li key={option.value}>
              <button
                type="button"
                onClick={() => onChange([...value, option.value])}
                className="flex w-full items-center gap-2 rounded-lg border border-dashed border-border/70 px-2.5 py-1.5 text-left transition-colors hover:bg-muted/60"
              >
                <PlusIcon className="size-3.5 shrink-0 text-muted-foreground" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-xs">{option.label}</span>
                  {option.description ? (
                    <span className="mt-0.5 block text-[11px] text-muted-foreground">
                      {option.description}
                    </span>
                  ) : null}
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </fieldset>
  );
}

/**
 * 库里存着一个已经不在目录里的值时，仍然给它一行。
 *
 * ── 为什么是保留而不是丢掉 ────────────────────────────────────────────────
 * 丢弃看起来更干净，但它会**静默删除站主的配置**：「他启用了三家，我们在代码里删掉了
 * 一家」—— 于是那一家从他的清单里消失，而他什么都没做。保留一行（标签就是那个 id）
 * 让他自己决定是留还是删。
 *
 * 读取侧（`initialValues`）**不**走这一支：那里认不出的项会被滤掉，因为它要产出的是
 * 一个能通过校验的值，而校验层会拒绝认不出的选项。这一支只在**渲染**时兜底 ——
 * 让看到的东西与库里的东西一致，而不是让保存悄悄失败。
 */
function fallback(value: string): SelectOption {
  // 返回类型标成 `SelectOption` 而不是一个内联的字面量形状：不标的话
  // `byValue.get(item) ?? fallback(item)` 会推成一个两项联合，而其中一支没有
  // `description`，于是渲染时取那个字段会编译不过。
  return { value, label: value };
}

/** 行内的小图标按钮。见文件头关于 `type="button"` 的那段。 */
function RowButton({
  label,
  disabled,
  onClick,
  children,
}: {
  label: string;
  disabled?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
      className="rounded p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:pointer-events-none disabled:opacity-30"
    >
      {children}
    </button>
  );
}
