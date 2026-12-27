"use server";

import { revalidatePath } from "next/cache";

import { requireEditor } from "@/lib/auth/guard";
import { fail, type ActionResult } from "@/lib/errors";
import {
  setContentCounts,
  type AppliedCounts,
} from "@/lib/services/content-counts";

/**
 * 后台快速改点赞数与播放量 —— 列表右侧那个省略号菜单里的一个动作。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么收字符串
 * ══════════════════════════════════════════════════════════════════════════
 * 它由弹窗那个表单送过来，而表单里的值本来就是字符串。在这里解析一次、把「空串」
 * 与「填了个不是数字的东西」分开处理，好过让服务层去猜一个 `undefined` 是什么意思。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 一处**没有**做、而值得知道的事：审计
 * ══════════════════════════════════════════════════════════════════════════
 * 改计数会直接改变公开页面上的数字，且不与任何真实行为相关 —— 在多人共用后台的站点上，
 * 这属于「事后要能回答是谁改的」那一类操作。项目里有 `security_events` 那一套，
 * 加一条事件类型就能记下来。
 *
 * 没有加的理由是**它要往一个共享的事件类型注册表里加一项**，而那不在这一条的边界内
 * （见 `lib/security/event-types.ts` 的文件头：认不出的类型会被拒绝并告警）。
 * 位置留在这里：等管理员说要，加一行事件类型与这下面一次调用即可。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  权限
 * ══════════════════════════════════════════════════════════════════════════
 * `requireEditor()` —— 与后台其余写入口同一条。这不是「作者改自己的」，是站长在后台
 * 摆弄显示值，所以走后台会话那一档。
 */

/** 单个计数的上限。 */
const MAX_COUNT = 1_000_000_000;

/**
 * 解析一格输入。
 *
 * 三种结果要分开：`undefined` 表示「这一格没填、不要动它」，数字表示改，`null` 表示
 * 「填了但填得不对」。混成两种的话，「留空」与「填了 abc」会得到同一种处置，
 * 而它们该做的事完全不同 —— 前者什么也不做，后者要告诉用户他填错了。
 */
function parseCount(raw: string | undefined): number | null | undefined {
  if (raw === undefined) return undefined;

  const trimmed = raw.trim();
  if (trimmed === "") return undefined;

  if (!/^\d+$/.test(trimmed)) return null;

  const value = Number(trimmed);
  if (!Number.isSafeInteger(value) || value > MAX_COUNT) return null;

  return value;
}

export async function setContentCountsAction(input: {
  kind: "article" | "moment" | "essay";
  id: string;
  likeCount?: string;
  viewCount?: string;
}): Promise<ActionResult<AppliedCounts>> {
  const auth = await requireEditor();
  if (!auth.ok) return auth;

  const likeCount = parseCount(input.likeCount);
  const viewCount = parseCount(input.viewCount);

  if (likeCount === null || viewCount === null) {
    return fail(
      "VALIDATION",
      `请填写 0 到 ${MAX_COUNT} 之间的整数；留空表示不改动。`,
    );
  }

  const result = await setContentCounts(
    { kind: input.kind, id: input.id },
    { likeCount, viewCount },
  );

  if (!result.ok) return result;

  /*
    全站重画 —— 这两个数字显示在前台（文章的观看数、三处的点赞数），也显示在后台列表里。
    与设置那一侧同一条口径，而改计数是低频的人工操作。
  */
  revalidatePath("/", "layout");

  return result;
}
