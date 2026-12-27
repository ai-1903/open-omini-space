import * as React from "react";

import { RepeatableList } from "@/components/dashboard/repeatable-list";
import { Markdown } from "@/components/markdown";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  LINKER_RULES_FORM_ROUTE,
  MAX_PAGE_RULE_ITEMS,
  PAGE_FORM_VALUES,
  parsePageRules,
  type PageRuleItem,
} from "@/lib/apps/page-form-values";
import type { PageFormDefinition } from "@/lib/apps/page-form-types";

/**
 * Linker 友链申请规范表单（呈现与编辑）。
 *
 * 从页面表单注册表拆出：Node 探针只需要本表单的元素树，不应因此牵入块页面的
 * 浏览器依赖。注册表在 `page-forms.tsx` 合成。
 */

/**
 * 前台呈现：按顺序排出规范列表。
 *
 * 排版取须知一档的正文尺度（小一号、弱化颜色），因为规范与申请须知同属说明性
 * 文字，下方紧接着为本站资料与表单。
 */
function renderPageRulesView(value: unknown): React.ReactNode {
  const parsed = parsePageRules(value);
  const items =
    parsed?.items.filter((item) => item.markdown.trim() !== "") ?? [];

  if (items.length === 0) return null;

  return (
    <section>
      <h2 className="mb-3 text-sm font-medium">友链申请规范</h2>
      <ol className="flex list-decimal flex-col gap-2 pl-5 text-sm leading-relaxed text-muted-foreground sm:text-base">
        {items.map((item) => (
          <li key={item.id}>
            <Markdown content={item.markdown} />
          </li>
        ))}
      </ol>
    </section>
  );
}

/** 新增条目使用的标识。浏览器与服务端均可运行，不依赖仅客户端可用的 API。 */
function newPageRuleId(): string {
  const maybeCrypto = globalThis.crypto as Crypto | undefined;

  if (typeof maybeCrypto?.randomUUID === "function") {
    return maybeCrypto.randomUUID();
  }

  return `rule-${Date.now().toString(36)}-${Math.random()
    .toString(36)
    .slice(2, 8)}`;
}

/** 一行在「上移、下移、删除」按钮里的名称。 */
function pageRuleLabel(item: PageRuleItem, index: number): string {
  const text = item.markdown.replace(/[#>*_`\-[\]()]/g, " ").trim();

  if (text === "") return `第 ${index + 1} 条`;

  const shortened = text.length > 12 ? `${text.slice(0, 12)}…` : text;

  return `第 ${index + 1} 条：${shortened}`;
}

/**
 * 后台编辑：可增删、可上下移动的规范列表，每行一个 Markdown 文本域。
 *
 * 受控取值全部来自 `props.value`，本组件不另存副本。列表顺序即数据本身，另存
 * 副本会在外部重置表单时留下已删除的行。
 */
function renderPageRulesEditor({
  value,
  onChange,
}: {
  value: unknown;
  onChange: (value: unknown) => void;
}): React.ReactNode {
  const parsed = parsePageRules(value) ?? { items: [] };

  function update(next: PageRuleItem[]): void {
    onChange({ items: next });
  }

  return (
    <div className="space-y-2">
      <RepeatableList
        items={parsed.items}
        onChange={update}
        max={MAX_PAGE_RULE_ITEMS}
        addLabel="添加规范"
        emptyLabel="尚未添加规范。"
        labelOf={pageRuleLabel}
        createItem={() => ({ id: newPageRuleId(), markdown: "" })}
        renderItem={(item, index) => {
          const fieldId = `page-form-rule-${item.id}`;

          return (
            <div className="space-y-1.5">
              <Label htmlFor={fieldId} className="text-xs text-muted-foreground">
                第 {index + 1} 条
              </Label>
              <Textarea
                id={fieldId}
                rows={3}
                value={item.markdown}
                placeholder="支持 Markdown。"
                onChange={(event) => {
                  const markdown = event.target.value;
                  update(
                    parsed.items.map((current, currentIndex) =>
                      currentIndex === index
                        ? { ...current, markdown }
                        : current,
                    ),
                  );
                }}
              />
            </div>
          );
        }}
      />

      <p className="text-xs text-muted-foreground">
        按列表顺序显示在申请页。全部为空时，该节不显示。
      </p>
    </div>
  );
}

/** 值定义与呈现实现的合成。注册表按 route 取用。 */
export const LINKER_RULES_FORM: PageFormDefinition = {
  ...PAGE_FORM_VALUES[LINKER_RULES_FORM_ROUTE],
  renderView: renderPageRulesView,
  renderEditor: renderPageRulesEditor,
};
