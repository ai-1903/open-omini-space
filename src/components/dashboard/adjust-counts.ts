"use client";

import type { useModal } from "@/components/feedback/modal";
import type { useToast } from "@/components/feedback/toast";
import { setContentCountsAction } from "@/lib/actions/content-counts";

/**
 * 「调整计数」那个弹窗 —— 文章、随笔、瞬息三个列表的省略号菜单都用它。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么是一段共用的逻辑，而不是三份菜单项
 * ══════════════════════════════════════════════════════════════════════════
 * 三处的差别只有**能改哪几格**（随笔没有播放量），而字段渲染、取值、报错、成功后
 * 的提示都是同一套。抄三遍的话，改一次文案要改三处 —— 而漏掉的那处不会报错，
 * 只会在某一条内容上显示一句旧话。
 *
 * 📌 它是普通函数而不是 hook：调用点是三个菜单项的回调，不是组件渲染。
 * 需要的那两个上下文由调用方传进来（它们本来就是从那两个 hook 拿的）。
 *
 * ⚠️ 计数是**可人工编辑的显示值**，不是只能由行为累加出来的量 —— 完整的理由写在
 * `lib/services/content-counts.ts` 的文件头。那里也记着它对点赞那张表的影响：
 * 「计数等于行数」那条不变量因此在人工改过之后不成立，所以那条对账断言已经撤掉。
 */
export async function adjustContentCounts(input: {
  modal: ReturnType<typeof useModal>;
  toast: ReturnType<typeof useToast>;
  kind: "article" | "moment" | "essay";
  id: string;
  likeCount: number;
  /** 随笔没有这一格 —— 传 `undefined` 就不渲染它。 */
  viewCount?: number;
}): Promise<void> {
  const result = await input.modal.open({
    size: "sm",
    variant: "form",
    title: "调整计数",
    description: "可直接修改。留空表示不改动。",
    fields: [
      {
        type: "number",
        name: "likeCount",
        label: "点赞数",
        defaultValue: String(input.likeCount),
      },
      ...(input.viewCount === undefined
        ? []
        : [
            {
              type: "number" as const,
              name: "viewCount",
              label: "播放量",
              defaultValue: String(input.viewCount),
            },
          ]),
    ],
    primaryLabel: "保存",
    cancelLabel: "取消",
  });

  if (result.action !== "primary") return;

  const applied = await setContentCountsAction({
    kind: input.kind,
    id: input.id,
    likeCount: result.values?.likeCount,
    viewCount: result.values?.viewCount,
  });

  if (!applied.ok) {
    input.toast.error("更改失败", applied.message);
    return;
  }

  input.toast.success("计数已更新");
}
