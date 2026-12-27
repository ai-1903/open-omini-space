"use client";

import { XIcon } from "lucide-react";
import * as React from "react";

import { StructuredSettingForm } from "@/components/settings/structured-setting-form";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  COMMON_EXTENSION_GROUPS,
  executablesAmong,
  normaliseExtension,
} from "@/lib/media-extensions";
import {
  MAX_ATTACHMENT_MAX_MB,
  MIN_ATTACHMENT_MAX_MB,
  clampAttachmentMb,
  conflictingExtensions,
  parseExtensionSettings,
  type ExtensionListSetting,
  type MediaExtensionSettings,
} from "@/lib/settings/extensions";
import { cn } from "@/lib/utils";

/**
 * 「设置 → 文件 → 媒体扩展」的编辑器。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么它不是一个通用表单
 * ══════════════════════════════════════════════════════════════════════════
 * 这一页只有一个设置项（`files.mediaExtensions`，值是整个策略的 JSON），而它的
 * 内容是**两张卡片 × 两个名单**。通用渲染器只会给它一个「这段 JSON 有 N 个键」
 * 的占位框。
 *
 * 更要紧的是**名单要能自由增删**：它的候选项是**开放的** —— 新格式天天有，而
 * 这张表不会跟着更新。通用渲染器的复选组只能从一张写死的表里勾，那样一来
 * 「收到一个表里没有的格式」就变成了一件做不到的事。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  后台与前台是两张卡片，不是一个表的两列
 * ══════════════════════════════════════════════════════════════════════════
 * 它们**上传的人不同**：后台是站主自己，前台是访客与登录用户。
 *
 * 同一个规则对这两边从来不是同一件事：站主要传 `.dmg` 给自己的随笔挂附件，
 * 而访客在评论区传 `.dmg` 则几乎只有一种解释。并排放成一张表的两列会让人以为
 * 它们是同一份东西的两个视图 —— 而它们是两份独立生效的策略。
 *
 * 📌 与「媒体管理」那一页的通道卡片是同一种排布，理由也同一条。
 */

/** 两侧各自的标题与说明。 */
const SIDES = {
  backend: {
    label: "后台上传",
    description: "站主在后台上传的附件。",
  },
  frontend: {
    label: "前台上传",
    description: "访客与登录用户在评论等处上传的文件。",
  },
} as const;

type Side = keyof typeof SIDES;

const SIDE_ORDER: readonly Side[] = ["backend", "frontend"];

export function MediaExtensionEditor({ value }: { value: unknown }) {
  const [draft, setDraft] = React.useState<MediaExtensionSettings>(() =>
    parseExtensionSettings(value),
  );

  const patch = (side: Side, next: Partial<ExtensionListSetting>) =>
    setDraft((previous) => ({
      ...previous,
      [side]: { ...previous[side], ...next },
    }));

  return (
    <StructuredSettingForm
      settingKey="files.mediaExtensions"
      draft={draft}
      savedHint="保存后，下一次上传将按新规则执行；已有文件不受影响。"
    >
      <div className="space-y-4">
        {SIDE_ORDER.map((side) => (
          <SideCard
            key={side}
            side={side}
            list={draft[side]}
            onChange={(next) => patch(side, next)}
          />
        ))}

        {/*
          ⚠️ 这一项在**最下面**，而且不属于上面任何一张卡片 —— 它是两侧共用的。

          放进某一张卡片里的话，读的人会以为「前台上传那一段里的上限」只作用于前台，
          而它同时管着后台。放在两张卡片之后，它对两边的管辖范围才读得出来。
        */}
        <Card>
          <CardContent className="space-y-3">
            <div>
              <h3 className="text-sm font-medium">附件文件上传限制</h3>
              <p className="mt-0.5 text-xs text-muted-foreground">
                两侧共用。超出的文件一律拒绝，不区分上传方。
              </p>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="attachment-max-mb" className="text-xs">
                上限（MB）
              </Label>
              <Input
                id="attachment-max-mb"
                type="number"
                inputMode="decimal"
                min={MIN_ATTACHMENT_MAX_MB}
                max={MAX_ATTACHMENT_MAX_MB}
                /*
                  ⚠️ `step="any"`，与「媒体管理」那一页同一条理由：数字输入框的
                  有效值是一个以 `min` 为基准的网格，而这里的 `min` 是 0.1，
                  于是整数 6 要恰好落在网格上需要浮点精确整除 —— 填不进去，
                  报出来的是一句让人摸不着头脑的「两个最接近的有效值为 5.6 和 6.1」。

                  不参与那个网格即可：边界由 `min` / `max` 管，而这个数最终行不行
                  由服务端的 `clampAttachmentMb()` 说了算。
                */
                step="any"
                value={String(draft.attachmentMaxMb)}
                className="max-w-40"
                onChange={(event) => {
                  const raw = Number(event.target.value);
                  // 空输入不回写 0 —— 那会让附件上传永远失败，且看起来只是一条规则。
                  if (event.target.value.trim() === "" || !Number.isFinite(raw)) {
                    return;
                  }

                  setDraft((previous) => ({
                    ...previous,
                    attachmentMaxMb: clampAttachmentMb(raw),
                  }));
                }}
              />
              <p className="text-xs leading-relaxed text-muted-foreground">
                取值上限为 {MAX_ATTACHMENT_MAX_MB} MB。
              </p>
            </div>
          </CardContent>
        </Card>
      </div>
    </StructuredSettingForm>
  );
}

/* -------------------------------------------------------------------------- */
/* 一侧的卡片                                                                  */
/* -------------------------------------------------------------------------- */

function SideCard({
  side,
  list,
  onChange,
}: {
  side: Side;
  list: ExtensionListSetting;
  onChange: (patch: Partial<ExtensionListSetting>) => void;
}) {
  const conflicts = conflictingExtensions(list);

  return (
    <Card>
      <CardContent className="space-y-5">
        <div>
          <h3 className="text-sm font-medium">{SIDES[side].label}</h3>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {SIDES[side].description}
          </p>
        </div>

        <ExtensionListEditor
          legend="白名单"
          hint="仅列出的扩展名可以上传。未列出扩展名时不作限制，除黑名单外的格式均可上传。"
          extensions={list.allow}
          onChange={(allow) => onChange({ allow })}
        />

        <ExtensionListEditor
          legend="黑名单"
          hint="列出的扩展名一律拒绝，优先于白名单。未列出表示没有额外限制。"
          extensions={list.deny}
          onChange={(deny) => onChange({ deny })}
        />

        {/*
          ⚠️ 同时在两边出现的，只提示、不自动改写。

          判定那条规则是「黑名单压白名单」，冲突时禁掉 —— 那是一句说得清的话。
          所以这里只把冲突指出来：自动把一项从白名单里拿掉，会替站主做一个他
          没有做过的决定，而那个决定恰恰会**放宽**准入。
        */}
        {conflicts.length > 0 ? (
          <p className="rounded-lg bg-muted/30 px-3 py-2 text-xs leading-relaxed text-muted-foreground">
            下列扩展名同时出现在两个名单里：
            <span className="font-medium text-foreground">
              {conflicts.join("、")}
            </span>
            。黑名单优先，两个名单同时列出的扩展名将被拒绝。
          </p>
        ) : null}

        <ExecutableNotice list={list} />
      </CardContent>
    </Card>
  );
}

/**
 * 可执行文件的提示。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  这里是**提示**，不是拦截
 * ══════════════════════════════════════════════════════════════════════════
 * 站主可能真的要把自己的安装包挂出来（`.dmg`、`.iso` 就在默认白名单里），
 * 所以判定那一头对可执行文件是**放行**的，只是附一条 `warning`。
 *
 * 拦下来只会逼站主去找别的办法，而那个办法通常更糟：传到一个不设防的地方再链过来。
 * 说清楚后果，让他自己决定。
 *
 * ⚠️ **空白名单要单独说**。它的语义是「不限制」，那时**所有**可执行文件都在准入
 * 范围内 —— 而名单里一个可执行文件名都看不见，只按名单去提示的话，最该提醒的
 * 那一种情形恰好一声不响。
 */
function ExecutableNotice({ list }: { list: ExtensionListSetting }) {
  const listed = executablesAmong(list.allow);
  const wideOpen = list.allow.length === 0;
  const denied = new Set(list.deny);

  // 已经被黑名单禁掉的那些不算数 —— 提示说的应当是**实际会被放行**的那几个。
  const open = listed.filter((extension) => !denied.has(extension));

  if (!wideOpen && open.length === 0) return null;

  return (
    <p className="rounded-lg bg-muted/30 px-3 py-2 text-xs leading-relaxed text-caution">
      {wideOpen ? (
        <>
          白名单为空表示不限制，因此可执行文件也会被放行（黑名单里列出的除外）。
        </>
      ) : (
        <>
          下列扩展名是可执行文件，上传会被放行：
          <span className="font-medium">{open.join("、")}</span>。
        </>
      )}
    </p>
  );
}

/* -------------------------------------------------------------------------- */
/* 一个名单                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * 一个可自由增删的扩展名名单。
 *
 * ── 三条增删路径，缺一不可 ──────────────────────────────────────────────
 *   快捷组   一次加一组常见的（Office、压缩包……）
 *   自定义   敲一个表里没有的 —— **这一条是必须的**，因为候选是开放的
 *   逐条删   点标签上的叉
 *
 * 📌 只有快捷组的话，遇到一个新格式就无路可走；只有自定义输入的话，站主得把
 * `docx`、`xlsx`、`pptx`…… 一个个敲进去。
 */
function ExtensionListEditor({
  legend,
  hint,
  extensions,
  onChange,
}: {
  legend: string;
  hint: string;
  extensions: readonly string[];
  onChange: (next: string[]) => void;
}) {
  const [typed, setTyped] = React.useState("");

  const add = (raw: string) => {
    const extension = normaliseExtension(raw);

    if (extension === "" || extensions.includes(extension)) return;

    onChange([...extensions, extension]);
  };

  const remove = (extension: string) =>
    onChange(extensions.filter((item) => item !== extension));

  /** 一整组里**还没有的**那些。全都有了就返回空数组，那一组按钮会被禁用。 */
  const missingOf = (group: readonly string[]) =>
    group.filter((extension) => !extensions.includes(extension));

  return (
    <fieldset className="space-y-2">
      <legend className="text-xs font-medium">
        {legend}
        {/*
          ⚠️ 这里的数字**只数当前这一栏**，不是 `describeExtensionList()` 那句话。

          那个函数描述的是**一整份名单**（允许几项 + 禁止几项），而这里在渲染的
          只是白名单或黑名单**其中一栏**。拿它来拼这一行会得到「12 项允许，0 项
          禁止」—— 而「禁止 0 项」属于另一栏，写在这里是错的。
        */}
        {extensions.length > 0 ? (
          <span className="ml-1.5 font-normal text-muted-foreground">
            {extensions.length} 项
          </span>
        ) : null}
      </legend>

      {extensions.length === 0 ? (
        <p className="rounded-lg bg-muted/30 px-3 py-2.5 text-xs text-muted-foreground">
          尚未列出任何扩展名。当前不限制格式。
        </p>
      ) : (
        <div className="flex flex-wrap gap-1.5">
          {extensions.map((extension) => (
            <span
              key={extension}
              className="inline-flex items-center gap-1 rounded-full border border-foreground/30 bg-foreground px-2.5 py-1 text-xs text-background"
            >
              {extension}
              <button
                type="button"
                onClick={() => remove(extension)}
                aria-label={`移除 ${extension}`}
                className="transition-opacity hover:opacity-70"
              >
                <XIcon className="size-3" />
              </button>
            </span>
          ))}
        </div>
      )}

      {/* ── 自定义输入 ────────────────────────────────────────────────── */}
      <div className="flex items-center gap-2">
        <Input
          value={typed}
          placeholder="输入扩展名"
          aria-label={`添加一个${legend}扩展名`}
          className="h-8 max-w-52 text-xs"
          onChange={(event) => setTyped(event.target.value)}
          /*
            ⚠️ 回车与「添加」按钮走同一条 `add()`。

            回车提交在这里是必需的而不是顺手加的：站主敲完一个扩展名的下一步动作
            一定是「确认」，而 Enter 是他此刻唯一会去按的键。让他非要去够那个按钮，
            每加一个格式就多一次鼠标往返 —— 而这一页的常态就是一次加十来条。
          */
          onKeyDown={(event) => {
            if (event.key !== "Enter") return;

            event.preventDefault();
            add(typed);
            setTyped("");
          }}
        />
        <button
          type="button"
          disabled={normaliseExtension(typed) === ""}
          onClick={() => {
            add(typed);
            setTyped("");
          }}
          className={cn(
            "rounded-full border px-3 py-1 text-xs transition-colors",
            normaliseExtension(typed) === ""
              ? "cursor-not-allowed border-border text-muted-foreground/50"
              : "border-border text-muted-foreground hover:bg-muted/60 hover:text-foreground",
          )}
        >
          添加
        </button>
      </div>

      {/* ── 快捷组 ────────────────────────────────────────────────────── */}
      <div className="flex flex-wrap gap-1.5 pt-0.5">
        {COMMON_EXTENSION_GROUPS.map((group) => {
          const missing = missingOf(group.extensions);
          const done = missing.length === 0;

          return (
            <button
              key={group.id}
              type="button"
              disabled={done}
              onClick={() => onChange([...extensions, ...missing])}
              /*
                ⚠️ 加的是「这一组里**还没有的**那些」，不是整组。

                整组塞进去的话，已经有的会变成重复项 —— 而重复项不影响判定，
                只让名单在界面上越滚越长，站主看到的是一串同名标签。
              */
              title={done ? "本组已全部加入" : `加入 ${missing.join("、")}`}
              className={cn(
                "rounded-full border border-dashed px-2.5 py-1 text-xs transition-colors",
                done
                  ? "cursor-not-allowed border-border/50 text-muted-foreground/40"
                  : "border-border text-muted-foreground hover:bg-muted/60 hover:text-foreground",
              )}
            >
              {done ? `${group.label}（已加入）` : `+ ${group.label}`}
            </button>
          );
        })}
      </div>

      <p className="text-xs leading-relaxed text-muted-foreground">{hint}</p>
    </fieldset>
  );
}
