"use client";

import { PlusIcon, Trash2Icon } from "lucide-react";
import * as React from "react";

import { useModal } from "@/components/feedback/modal";
import { useToast } from "@/components/feedback/toast";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  deleteLinkerDomainRuleAction,
  saveLinkerDomainRuleAction,
} from "@/lib/actions/linker";
import { LINKER_RULE_LIST_LABELS } from "@/lib/linker";
import type { LinkerRuleList } from "@/lib/linker/model";

/**
 * Linker 的「自定义设置」。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  本块位于 App 自身侧边栏，而不在「设置」下面
 * ══════════════════════════════════════════════════════════════════════════
 * 域名黑名单只与 Linker 相关。放进全局的「设置」的「App」分节会变成一条要跨半个
 * 后台才能走完的操作，而站主是在浏览本功能时想起要挡某个站的。
 *
 * 两个前台地址（`linker.path.*`）在 0.40 起退役，本块只剩域名规则；地址在
 * 「页面」里随页面记录管理。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  域名规则是中立的
 * ══════════════════════════════════════════════════════════════════════════
 * 允许与拒绝两张名单，系统不给任何一条附理由。装站时预置的六条只是一份起点
 * （删得掉、改得动），界面上不替预置规则编理由：站主可能用本功能拦截别的东西。
 *
 * ⚠️ **黑名单优先。** 一个域名同时命中两张名单时结论是拒绝 —— 判定的实现在
 * `lib/linker/rules.ts`，这一页照实把它写出来，别让站主以为白名单能开例外。
 */

type DomainRule = {
  id: string;
  list: LinkerRuleList;
  pattern: string;
  note: string;
};

export function LinkerSettingsPanel({
  rules,
}: {
  rules: readonly DomainRule[];
}) {
  return <DomainRuleSection rules={rules} />;
}

/* -------------------------------------------------------------------------- */
/* 域名规则                                                                    */
/* -------------------------------------------------------------------------- */

function DomainRuleSection({ rules }: { rules: readonly DomainRule[] }) {
  const toast = useToast();
  const modal = useModal();
  const [busy, setBusy] = React.useState(false);

  async function add() {
    const result = await modal.open({
      size: "md",
      variant: "form",
      title: "新增域名规则",
      fields: [
        {
          type: "select",
          name: "list",
          label: "名单",
          defaultValue: "block",
          options: [
            { value: "block", label: LINKER_RULE_LIST_LABELS.block },
            { value: "allow", label: LINKER_RULE_LIST_LABELS.allow },
          ],
          description: "两张名单同时命中时，拒绝优先。",
        },
        {
          type: "text",
          name: "pattern",
          label: "域名",
          placeholder: "example.com",
          description: "填域名即可。粘贴完整地址亦可，将自动取出域名。",
          required: true,
        },
        {
          type: "text",
          name: "note",
          label: "备注",
          description: "可选，仅供备注。系统不读取。",
        },
      ],
      primaryLabel: "添加",
    });

    if (result.action !== "primary") return;

    setBusy(true);
    try {
      const saved = await saveLinkerDomainRuleAction({
        list: (result.values?.list ?? "block") as LinkerRuleList,
        pattern: result.values?.pattern ?? "",
        note: result.values?.note ?? "",
      });

      if (saved.ok) toast.success("规则已添加");
      else toast.error("添加失败", saved.message);
    } finally {
      setBusy(false);
    }
  }

  async function remove(rule: DomainRule) {
    setBusy(true);
    try {
      const done = await deleteLinkerDomainRuleAction(rule.id);

      if (done.ok) toast.success("规则已删除");
      else toast.error("删除失败", done.message);
    } finally {
      setBusy(false);
    }
  }

  const allowed = rules.filter((rule) => rule.list === "allow");
  const blocked = rules.filter((rule) => rule.list === "block");

  return (
    <Card>
      <CardHeader>
        <CardTitle>域名规则</CardTitle>
        <CardDescription>
          申请中的域名将先经过名单校验。两张名单同时命中时，拒绝优先。
        </CardDescription>
      </CardHeader>

      <CardContent className="space-y-6">
        {[
          { list: "block" as const, items: blocked },
          { list: "allow" as const, items: allowed },
        ].map((group) => (
          <div key={group.list} className="space-y-2">
            <h3 className="text-sm font-medium">
              {LINKER_RULE_LIST_LABELS[group.list]}
              <span className="ml-2 text-xs font-normal text-muted-foreground">
                {group.items.length} 条
              </span>
            </h3>

            {group.items.length === 0 ? (
              <p className="text-xs text-muted-foreground">尚无。</p>
            ) : (
              <ul className="bg-card divide-y divide-border rounded-xl">
                {group.items.map((rule) => (
                  <li
                    key={rule.id}
                    className="flex items-center justify-between gap-3 px-3 py-2"
                  >
                    <div className="flex min-w-0 flex-col">
                      <code className="text-sm">{rule.pattern}</code>
                      {rule.note ? (
                        <span className="text-xs text-muted-foreground">
                          {rule.note}
                        </span>
                      ) : null}
                    </div>

                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      aria-label={`删除 ${rule.pattern}`}
                      disabled={busy}
                      onClick={() => void remove(rule)}
                    >
                      <Trash2Icon />
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        ))}

        <Button type="button" size="sm" disabled={busy} onClick={() => void add()}>
          <PlusIcon data-icon="inline-start" />
          新增规则
        </Button>
      </CardContent>
    </Card>
  );
}
