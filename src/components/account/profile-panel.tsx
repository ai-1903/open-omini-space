"use client";

import {
  AtSignIcon,
  LinkIcon,
  MessageSquareQuoteIcon,
  UserIcon,
  UserRoundIcon,
} from "lucide-react";
import * as React from "react";

import { DiscordIcon, GitHubIcon } from "@/components/icons";
import { Drawer } from "@/components/feedback/drawer";
import type { FieldErrors } from "@/lib/errors";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { FormField } from "@/components/ui/form-field";
import {
  changeUsernameAction,
  updateProfileAction,
} from "@/lib/actions/account";

/**
 * 「个人信息」那一页的卡片与抽屉。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  版式照参考图：两列卡片，右上角一个图标
 * ══════════════════════════════════════════════════════════════════════════
 * 图标用**品牌色**（`text-primary`），不是固定色 —— 站主的原话是这一条要跟着设置里的
 * 品牌色走，所以主题换色时它跟着换。写死一个蓝色的话，换主题之后整页就它不搭。
 *
 * ── 为什么是一张卡片一个抽屉，而不是一页一个长表单 ──────────────────────
 * 八个字段里绝大多数是选填的，而一个人来这一页通常只改一样。摊成一长条的话，
 * 改昵称要滚过五个与他无关的框。
 *
 * ⚠️ 但**提交是整份提交的** —— 服务层只有一条 `updateProfileAction(input)`，收八个
 * 值。所以每一次打开抽屉时，其余七项都带着**当前值**一起提交，等于「只改了这一项」。
 * 这不是冗余：真按单字段提交的话，服务层要判「这次只改昵称」，而那个判据一旦漏，
 * 症状是「改昵称把签名清空了」。
 */
export type ProfileValues = {
  nickname: string;
  username: string;
  /**
   * 下一次可以再改 iCerya ID 的那一天，**已经格式化好的中文**。
   *
   * ⚠️ 它是服务端算的（见那一页的注释）：交给客户端算的话，用的是访客机器上的
   * 时区，而这是一句关于「够不够格」的话。`null` 表示没改过名，不受限。
   */
  usernameNextEligibleAt: string | null;
  signature: string | null;
  gender: string;
  genderCustom: string | null;
  websiteName: string | null;
  websiteUrl: string | null;
  githubUsername: string | null;
  discordId: string | null;
};

/** 性别四个取值。与服务端那个枚举一一对应。 */
const GENDERS = [
  { value: "male", label: "男" },
  { value: "female", label: "女" },
  { value: "undisclosed", label: "保密" },
  { value: "self_described", label: "自我性别认同" },
] as const;

function genderLabel(value: string, custom: string | null): string {
  if (value === "self_described") return custom ?? "自我性别认同";
  return GENDERS.find((item) => item.value === value)?.label ?? "保密";
}

/**
 * 把服务端给的那一刻格式化成「某年某月某日」。
 *
 * 这里用本地方法而不是 `Intl`：服务端那一侧用的是同一套本地方法，两边因此得到
 * 同一个字符串，不必担心时区把某一天推到前一天。真正跨时区显示的是**结果**，
 * 而结果已经是一个年月日了。
 */
function formatStoredDay(at: Date): string {
  const date = new Date(at);
  return `${date.getFullYear()} 年 ${date.getMonth() + 1} 月 ${date.getDate()} 日`;
}

type FieldKey =
  | "nickname"
  | "username"
  | "signature"
  | "gender"
  | "website"
  | "github"
  | "discord";

export function ProfilePanel({ initial }: { initial: ProfileValues }) {
  const [values, setValues] = React.useState(initial);
  const [open, setOpen] = React.useState<FieldKey | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [message, setMessage] = React.useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = React.useState<FieldErrors>({});

  /** 抽屉里的草稿。打开时从 `values` 拷一份，关闭时丢掉。 */
  const [draft, setDraft] = React.useState<ProfileValues>(initial);

  function edit(key: FieldKey): void {
    setDraft(values);
    setMessage(null);
    setFieldErrors({});
    setOpen(key);
  }

  /** 把整份草稿提交上去 —— 服务层只有这一条入口，收八个值。 */
  async function save(): Promise<void> {
    setBusy(true);
    setMessage(null);
    setFieldErrors({});

    const result = await updateProfileAction({
      nickname: draft.nickname,
      signature: draft.signature ?? "",
      gender: draft.gender,
      genderCustom: draft.genderCustom ?? "",
      websiteName: draft.websiteName ?? "",
      websiteUrl: draft.websiteUrl ?? "",
      githubUsername: draft.githubUsername ?? "",
      discordId: draft.discordId ?? "",
    });

    setBusy(false);

    if (!result.ok) {
      setMessage(result.message);
      if (result.fieldErrors) setFieldErrors(result.fieldErrors);
      return;
    }

    /*
      服务层会把空串归一成 `null`（见 `ProfileDetails` 那段注释），所以成功之后
      用**它返回的那一份**，而不是本地草稿 —— 不然「我把签名清空了」在界面上会
      显示成空串，而库里是 `null`，下次刷新才看得出差别。
    */
    setValues((current) => ({ ...current, ...result.data }));
    setOpen(null);
  }

  async function saveUsername(): Promise<void> {
    setBusy(true);
    setMessage(null);
    setFieldErrors({});

    const result = await changeUsernameAction({ username: draft.username });

    setBusy(false);

    if (!result.ok) {
      setMessage(result.message);
      if (result.fieldErrors) setFieldErrors(result.fieldErrors);
      return;
    }

    setValues((current) => ({
      ...current,
      username: result.data.username,
      usernameNextEligibleAt: formatStoredDay(result.data.nextEligibleAt),
    }));
    setOpen(null);
  }

  const cards: Array<{
    key: FieldKey;
    title: string;
    value: string;
    icon: React.ComponentType<{ className?: string }>;
  }> = [
    {
      key: "nickname",
      title: "昵称",
      value: values.nickname,
      icon: UserIcon,
    },
    {
      key: "username",
      title: "iCerya ID",
      value: values.username,
      icon: AtSignIcon,
    },
    {
      key: "signature",
      title: "个人签名",
      value: values.signature ?? "未填写",
      icon: MessageSquareQuoteIcon,
    },
    {
      key: "gender",
      title: "性别",
      value: genderLabel(values.gender, values.genderCustom),
      icon: UserRoundIcon,
    },
    {
      key: "website",
      title: "个人网站",
      value: values.websiteName ?? "未填写",
      icon: LinkIcon,
    },
    {
      key: "github",
      title: "GitHub",
      value: values.githubUsername ?? "未填写",
      icon: GitHubIcon,
    },
    {
      key: "discord",
      title: "Discord ID",
      value: values.discordId ?? "未填写",
      icon: DiscordIcon,
    },
  ];

  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2">
        {cards.map((card) => (
          <button
            key={card.key}
            type="button"
            onClick={() => edit(card.key)}
            className="rounded-xl border border-border/70 p-4 text-left transition-colors hover:bg-muted/40"
          >
            <div className="flex items-start justify-between gap-3">
              <span className="text-sm font-medium">{card.title}</span>
              {/*
                图标取品牌色（`text-primary`），不是写死的一个蓝。
              */}
              <card.icon className="size-4 shrink-0 text-primary" />
            </div>

            <p className="mt-2 truncate text-sm text-muted-foreground">
              {card.value}
            </p>
          </button>
        ))}
      </div>

      {/* ---------------------------------------------------------------- */}

      <Drawer
        open={open !== null}
        onOpenChange={(next) => {
          if (!next) setOpen(null);
        }}
        title={cards.find((card) => card.key === open)?.title ?? ""}
        description={open === null ? undefined : FIELD_HINTS[open]}
      >
        {open === null ? null : (
          <div className="space-y-4">
            {open === "nickname" ? (
              <Field compact label="昵称" error={fieldErrors.nickname}>
                <Input
                  value={draft.nickname}
                  onChange={(event) =>
                    setDraft({ ...draft, nickname: event.target.value })
                  }
                />
              </Field>
            ) : null}

            {open === "username" ? (
              <>
                <Field compact label="iCerya ID" error={fieldErrors.username}>
                  <Input
                    value={draft.username}
                    onChange={(event) =>
                      setDraft({ ...draft, username: event.target.value })
                    }
                  />
                </Field>

                {/*
                  ⚠️ 只在**改过名**时才说这一句。没改过的人不受限，那时显示「下次可
                  修改于某日」是凭空的 —— 而一句凭空的限制会让人不敢按下保存。
                */}
                {values.usernameNextEligibleAt === null ? null : (
                  <p className="text-xs text-muted-foreground">
                    下一次可修改时间为 {values.usernameNextEligibleAt}。
                  </p>
                )}
              </>
            ) : null}

            {open === "signature" ? (
              <Field label="个人签名" error={fieldErrors.signature}>
                <Input
                  value={draft.signature ?? ""}
                  onChange={(event) =>
                    setDraft({ ...draft, signature: event.target.value })
                  }
                />
              </Field>
            ) : null}

            {open === "gender" ? (
              <>
                <Field compact label="性别" error={fieldErrors.gender}>
                  <select
                    value={draft.gender}
                    onChange={(event) =>
                      setDraft({ ...draft, gender: event.target.value })
                    }
                    className="w-full text-sm"
                  >
                    {GENDERS.map((item) => (
                      <option key={item.value} value={item.value}>
                        {item.label}
                      </option>
                    ))}
                  </select>
                </Field>

                {/* 自我性别认同那一档与那段文字同进同出，所以只在选中时出现。 */}
                {draft.gender === "self_described" ? (
                  <Field label="性别认同" error={fieldErrors.genderCustom}>
                    <Input
                      value={draft.genderCustom ?? ""}
                      onChange={(event) =>
                        setDraft({ ...draft, genderCustom: event.target.value })
                      }
                    />
                  </Field>
                ) : null}
              </>
            ) : null}

            {open === "website" ? (
              <>
                <Field label="网站名称" error={fieldErrors.websiteName}>
                  <Input
                    value={draft.websiteName ?? ""}
                    onChange={(event) =>
                      setDraft({ ...draft, websiteName: event.target.value })
                    }
                  />
                </Field>
                <Field label="网址" error={fieldErrors.websiteUrl}>
                  <Input
                    value={draft.websiteUrl ?? ""}
                    onChange={(event) =>
                      setDraft({ ...draft, websiteUrl: event.target.value })
                    }
                    placeholder="https://"
                  />
                </Field>
              </>
            ) : null}

            {open === "github" ? (
              <Field label="GitHub 用户名" error={fieldErrors.githubUsername}>
                <Input
                  value={draft.githubUsername ?? ""}
                  onChange={(event) =>
                    setDraft({ ...draft, githubUsername: event.target.value })
                  }
                />
              </Field>
            ) : null}

            {open === "discord" ? (
              <Field label="Discord ID" error={fieldErrors.discordId}>
                <Input
                  value={draft.discordId ?? ""}
                  onChange={(event) =>
                    setDraft({ ...draft, discordId: event.target.value })
                  }
                />
              </Field>
            ) : null}

            {message !== null ? (
              <p className="text-sm text-destructive">{message}</p>
            ) : null}

            <div className="flex gap-2 pt-2">
              <Button
                disabled={busy}
                onClick={() =>
                  void (open === "username" ? saveUsername() : save())
                }
              >
                {busy ? "正在保存…" : "保存"}
              </Button>
              <Button variant="ghost" onClick={() => setOpen(null)}>
                取消
              </Button>
            </div>
          </div>
        )}
      </Drawer>
    </>
  );
}

/**
 * 抽屉顶部那一行说明。**没有就是没有。**
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  站主 2026-09-19 的口径：看得懂的不要解释
 * ══════════════════════════════════════════════════════════════════════════
 * 个人签名、性别、个人网站三项**没有说明** —— 它们的名字就是全部的意思，再补一句
 * 「显示在公开主页上」只是把用户已经知道的事说了一遍。
 *
 * 留下的三条各有各的必要：iCerya ID 那一条是**后果**（一年只能改一次），
 * GitHub 与 Discord 那两条是**填什么**（不是填网址、是填 ID）。
 */
const FIELD_HINTS: Partial<Record<FieldKey, string>> = {
  username: "iCerya ID 是账号的凭证，一年只能修改一次。",
  github: "填写为 GitHub 的 ID。",
  discord:
    "填写为 Discord 的 ID。在 Discord 客户端的「设置 - 高级」中开启开发者模式，即可复制 ID。",
};

function Field({
  label,
  error,
  compact = false,
  children,
}: {
  label: string;
  error?: string[];
  compact?: boolean;
  children: React.ReactElement<{ id?: string; "aria-invalid"?: boolean; "aria-describedby"?: string }>;
}) {
  const id = React.useId();
  return (
    <FormField id={id} label={label} error={error?.[0]} width={compact ? "compact" : "fill"}>
      {React.cloneElement(children, {
        id,
        "aria-invalid": Boolean(error?.[0]),
        "aria-describedby": error?.[0] ? `${id}-error` : undefined,
      })}
    </FormField>
  );
}
