"use client";

import { useRouter } from "next/navigation";
import * as React from "react";

import { useModal } from "@/components/feedback/modal";
import { useToast } from "@/components/feedback/toast";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { setUserStatus } from "@/lib/actions/users";
import {
  USER_STATUSES,
  USER_STATUS_META,
  type UserStatus,
} from "@/lib/auth/user-status";

/**
 * 编辑页上的「账号状态」该段。
 *
 *
 * 为什么状态是一个独立小节，而不是资料表单里的一格
 *
 * 资料表单保存的是「用户叫什么、登记在哪个站点」；状态决定的是该人的凭据
 * 还有无用。混在同一张表单里，一次「改个昵称」的保存会顺带把状态写一遍 ——
 * 而写的人根本没看过该格。服务层刻意把此事拆出去（见
 * `setUserStatusByAdmin()` 上面该段），界面跟着同一形状。
 *
 * ── 为什么改状态需要确认，改回「正常」也要
 * 两个方向都会让该用户立刻经历一件事：非正常状态会让他手里的会话当场失效
 * （`getCurrentUser()` 每次校验状态），而重新启用会让一个原本进不来的人立刻能进。
 * 后者听起来无害，但该操作是「解除封禁」—— 管理员应该清楚地知道自身在做的是此事，
 * 而不是在一个下拉里顺带选中然后保存。
 *
 * ── 标签取 `USER_STATUS_META`
 * 五档的文案与说明只在 `lib/auth/user-status.ts` 登记一次。此处再抄一份的话，
 * 加一档时界面会静默少一项 —— 而少的该项正好是新状态，最容易被漏掉。
 */
export function UserStatusPanel({
  userId,
  name,
  status,
  actorIsSelf,
}: {
  userId: string;
  name: string;
  status: UserStatus;
 /** 正在编辑的是不是当前登录的该账号。是的话不允许在此处改。 */
  actorIsSelf: boolean;
}) {
  const modal = useModal();
  const toast = useToast();
  const router = useRouter();

  const [pending, setPending] = React.useState(false);

  /*
    选中的值用「本地覆盖 + 从 props 回落」表示，而不是把 props 灌进 state 再
    用 effect 同步：

      · `picked === null` —— 没动过，显示父级给的当前状态；
      · `picked` 非空 —— 正在选一个新值。

    保存成功后置回 `null` 并 `router.refresh()`：刷新后父级带着新状态下来，
    下拉自然显示新值。反过来（effect 里 setState）会多一轮渲染，而且「父级刷新
    与本地 state 谁赢」会变成一个要看渲染顺序的问题。
  */
  const [picked, setPicked] = React.useState<UserStatus | null>(null);
  const draft = picked ?? status;

  const dirty = draft !== status;
  const blockedForSelf = actorIsSelf && draft !== "active";

  async function save(): Promise<void> {
    if (!dirty) return;

    /*
 只有「改成非正常状态」需要警告。改回「正常」也确认，但用 confirm 该档
 （主要按钮不是危险的）：其解除的是限制，不是施加限制。
    */
    const confirmed = await modal.confirm({
      variant: draft === "active" ? "confirm" : "warning",
      title:
        draft === "active"
          ? `恢复 ${name} 的账号状态？`
          : `将 ${name} 改为「${USER_STATUS_META[draft].label}」？`,
      description: USER_STATUS_META[draft].description,
      content:
        draft === "active" ? (
          <p className="text-muted-foreground">
            恢复后该账号可以重新登录，未过期的会话也会恢复可用。
          </p>
        ) : (
          <p className="text-muted-foreground">
            保存后立即生效，该账号现有的会话将失效。
          </p>
        ),
      primaryLabel: draft === "active" ? "恢复账号" : "确认修改",
      cancelLabel: "取消",
    });

    if (!confirmed) return;

    setPending(true);

    try {
      const result = await setUserStatus({ for: userId, to: draft });

      if (!result.ok) {
        toast.error("状态未修改", result.message);
        return;
      }

      if (!result.data.changed) {
        /*
 「未变化」= 库里的状态已经等于选中的该值（并发下另一个管理员先改了）。
          把本地选择清掉、刷新一次，让下拉回到父级给的真实状态 —— 而不是留着一个
 「看起来改了、实际没改」的选中项。
        */
        toast.success("状态未变化");
        setPicked(null);
        router.refresh();
        return;
      }

      toast.success(
        "账号状态已更新",
        `当前状态：${USER_STATUS_META[result.data.status].label}`,
      );
      /*
 先清本地选择再 refresh：父级刷新会带新的 `status` 下来，而 `picked`
        还留着的话会盖住新值（`draft = picked ?? status`），于是刷新之后下拉
        仍显示旧选择。
      */
      setPicked(null);
      router.refresh();
    } finally {
      setPending(false);
    }
  }

  return (
    <Card>
      <CardContent className="space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-sm font-medium">账号状态</h2>
            <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
              状态决定该账号能否登录与使用账号功能，保存后立即生效。
            </p>
          </div>

          <span className="rounded-full bg-muted px-2.5 py-1 text-xs">
            {USER_STATUS_META[status].label}
          </span>
        </div>

        <div className="space-y-2">
          <Select
            value={draft}
            onValueChange={(next) => {
              if (next !== null) setPicked(next as UserStatus);
            }}
            items={USER_STATUSES.map((value) => ({
              value,
              label: USER_STATUS_META[value].label,
            }))}
            disabled={pending || actorIsSelf}
          >
            <SelectTrigger id="user-status" className="w-full sm:max-w-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {USER_STATUSES.map((value) => (
                <SelectItem key={value} value={value}>
                  {USER_STATUS_META[value].label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <p className="text-xs leading-relaxed text-muted-foreground">
            {actorIsSelf
              ? "不能修改当前登录账号的状态。如需停用，请先用另一个管理员账号登录。"
              : USER_STATUS_META[draft].description}
          </p>

          {blockedForSelf ? null : (
            <div className="flex justify-end">
              <Button
                type="button"
                onClick={() => void save()}
                disabled={!dirty || pending}
              >
                {pending ? "保存中…" : "保存状态"}
              </Button>
            </div>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
