"use client";

import * as React from "react";

import { Input } from "@/components/ui/input";
import { FormField } from "@/components/ui/form-field";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  COMMON_TIME_ZONES,
  isValidTimeZone,
  zoneOffsetLabel,
} from "@/lib/time";

/**
 * 时区选择控件。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  一个下拉框加一个文本框，而**只有文本框参与提交**
 * ══════════════════════════════════════════════════════════════════════════
 * 时区有四百多个，纯下拉选不过来；而纯文本框要求站主记得住 `America/Argentina/
 * Buenos_Aires` 这种写法。所以两个都给：下拉用来覆盖常见情形，文本框收下其它任何
 * 合法的 IANA 名。
 *
 * 关键的一点在下拉框**不带 `name`**。它只是帮你往文本框里写字的辅助控件 —— 表单读的是
 * 文本框。给两个都加 `name`，`formData.getAll` 就会收到两个值，而「最后一条胜出」的
 * 规则会退化成依赖它们在 DOM 里的先后顺序：一个改样式就可能改结果的东西。
 *
 * ── 偏移标签为什么可以在这里算 ──────────────────────────────────────────
 * 一个**具名时区**在某一时刻的偏移是确定的，与算它的机器在哪个时区无关 —— 所以它不像
 * 时间格式化那样有服务端/浏览器不一致的问题，可以在客户端直接算。时刻取挂载时的那一个
 * 就够了：跨夏令时切换的那一分钟里标签可能差一小时，而那正好是切换本身。
 */

/** 下拉里「自定义」那一项的内部值。不是合法的时区名，所以不会与真实取值撞上。 */
const CUSTOM = "__custom__";

/** 空值的占位。空串是「跟随服务器」这个状态本身，不是没填。 */
const FOLLOW_SERVER = "";

export function TimezoneField({
  id,
  name,
  label,
  hint,
  value,
  error,
  serverZone,
  emptyOption,
  onChange,
}: {
  id: string;
  /**
   * 表单字段名。**不在表单里时不给** —— 名片的编辑器和这里一样是草稿式保存，
   * 值走 `onChange` 而不是走提交，一个多余的名字只会让人以为它会被提交。
   */
  name?: string;
  label: string;
  hint?: string;
  value: string;
  error?: boolean;
  /** 服务器当前所在时区，用来把「跟随服务器」这句话落到实处。 */
  serverZone: string;
  /**
   * 空值在下拉里显示成什么。
   *
   * 给字符串时多出一个空值选项；**不给时，空值就是一个普通的空文本框**。两者都
   * 有真实的用处：站点时区的空值是「跟随服务器」（一个有意义的状态），而名片上
   * 站长时区的空值是「没填」（不显示那个标签）—— 后者不该在下拉里冒充一个选项。
   */
  emptyOption?: string;
  onChange: (value: string) => void;
}) {
  // 挂载时取一次。每次渲染都取的话，标签会在夏令时切换的那一刻自己变。
  const [mountedAt] = React.useState(() => new Date());

  const isCommon =
    value === FOLLOW_SERVER || COMMON_TIME_ZONES.includes(value);
  const showsEmptyOption = emptyOption !== undefined;

  const effective = value === FOLLOW_SERVER ? serverZone : value;
  const valid = isValidTimeZone(value);

  return (
    <FormField id={id} label={label} description={hint}>
      <div className="space-y-2">
        <div className="flex flex-col gap-2 sm:flex-row">
          <Select
            /* 下拉反映的是文本框里的值；不在常用名单里就是「自定义」。 */
            value={isCommon && (value !== FOLLOW_SERVER || showsEmptyOption) ? value : CUSTOM}
            onValueChange={(next) => {
              if (!next) return;
              // 「自定义」只是把焦点交给文本框，不改值。
              if (next === CUSTOM) return;
              onChange(next);
            }}
            items={[
              ...(showsEmptyOption
                ? [{ value: FOLLOW_SERVER, label: emptyOption! }]
                : []),
              ...COMMON_TIME_ZONES.map((zone) => ({ value: zone, label: zone })),
              { value: CUSTOM, label: "自定义" },
            ]}
          >
            <SelectTrigger className="w-full sm:w-56" aria-label={`${label}预设`}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {showsEmptyOption ? (
                <SelectItem value={FOLLOW_SERVER}>{emptyOption}</SelectItem>
              ) : null}
              {COMMON_TIME_ZONES.map((zone) => (
                <SelectItem key={zone} value={zone}>
                  {zone}
                </SelectItem>
              ))}
              <SelectItem value={CUSTOM}>自定义</SelectItem>
            </SelectContent>
          </Select>

          {/* 只有这一个带 `name` —— 见文件头那段说明。 */}
          <Input
            id={id}
            name={name}
            value={value}
            onChange={(event) => onChange(event.target.value)}
            placeholder={serverZone}
            spellCheck={false}
            autoComplete="off"
            aria-invalid={error || undefined}
            className="font-mono text-sm sm:flex-1"
          />
        </div>

        <p className="text-xs leading-relaxed text-muted-foreground">
          {value === FOLLOW_SERVER
            ? showsEmptyOption
              ? `留空时跟随服务器时区（${serverZone}）。`
              : "留空时不显示该项。"
            : valid
              ? `${zoneOffsetLabel(effective, mountedAt)}。`
              : "请输入有效的时区名称。"}
        </p>
      </div>
    </FormField>
  );
}
