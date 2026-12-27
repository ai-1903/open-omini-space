import "server-only";

import { eq } from "drizzle-orm";

import { db } from "@/lib/db";
import { articles, essays, moments } from "@/lib/db/schema";
import { fail, ok, type ActionResult } from "@/lib/errors";

/**
 * 后台直接改计数。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它存在的理由：计数**不是**纯派生值
 * ══════════════════════════════════════════════════════════════════════════
 * 站主需要能直接摆弄这两个数字 —— 迁移过来的老站要接上原有的阅读量、一次误刷要抹掉、
 * 某些内容本身就带一个数量。所以 `like_count` 与 `view_count` 是**可人工编辑的显示值**，
 * 而不是「只能由行为累加出来的量」。
 *
 * ⚠️ 这一条直接改变了点赞那边的一条设计：`likes` 表与 `like_count` 之间**不再有**
 * 「计数等于行数」的不变量。此前那边有一个对账查询与一条探针断言钉着它 —— 那个做法在
 * 允许人工改之后就站不住了（改完必然漂移），所以两者都撤了，理由写在 `services/likes.ts`
 * 里。**留着一个必然误报的断言，比没有断言更糟**：它会训练人忽略红灯。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  三种内容能改的列不一样
 * ══════════════════════════════════════════════════════════════════════════
 * 文章与瞬息两样都有（`like_count` 与 `view_count`），随笔只有点赞 —— 它此前一个计数
 * 列都没有，`view_count` 是这一轮**没有**给它加的（清单没要求，而没有读取方的列不该
 * 先加着）。所以传进来的 `viewCount` 对随笔是无效的，返回值会告诉调用方实际写了什么。
 *
 * 📌 返回值是**实际写入的值**而不是一个成功标志：调用方（后台那个弹窗）拿它回填界面，
 * 而「我提交了什么」与「库现在是什么」在幂等失败、并发修改之后不是一回事。
 */

export type ContentCountTarget =
  | { kind: "article"; id: string }
  | { kind: "moment"; id: string }
  | { kind: "essay"; id: string };

export type ContentCountPatch = {
  likeCount?: number;
  viewCount?: number;
};

export type AppliedCounts = {
  likeCount?: number;
  viewCount?: number;
};

export async function setContentCounts(
  target: ContentCountTarget,
  patch: ContentCountPatch,
): Promise<ActionResult<AppliedCounts>> {
  if (patch.likeCount === undefined && patch.viewCount === undefined) {
    return fail("VALIDATION", "没有要更改的计数。");
  }

  switch (target.kind) {
    case "article": {
      const [row] = await db
        .update(articles)
        .set({
          ...(patch.likeCount !== undefined ? { likeCount: patch.likeCount } : {}),
          ...(patch.viewCount !== undefined ? { viewCount: patch.viewCount } : {}),
        })
        .where(eq(articles.id, target.id))
        .returning({
          likeCount: articles.likeCount,
          viewCount: articles.viewCount,
        });

      if (!row) return fail("NOT_FOUND", "这篇文章不存在。");

      return ok({ likeCount: row.likeCount, viewCount: row.viewCount });
    }

    case "moment": {
      const [row] = await db
        .update(moments)
        .set({
          ...(patch.likeCount !== undefined ? { likeCount: patch.likeCount } : {}),
          ...(patch.viewCount !== undefined ? { viewCount: patch.viewCount } : {}),
        })
        .where(eq(moments.id, target.id))
        .returning({
          likeCount: moments.likeCount,
          viewCount: moments.viewCount,
        });

      if (!row) return fail("NOT_FOUND", "这条瞬息不存在。");

      return ok({ likeCount: row.likeCount, viewCount: row.viewCount });
    }

    case "essay": {
      /*
        ⚠️ 随笔**没有** `view_count`（这一轮没给它加），所以这里只写点赞。

        传了 `viewCount` 时既不报错也不写 —— 返回的对象里没有那个键，调用方看返回值
        就知道它没生效。报错会更糟：站主在文章那边习惯了两格，切到随笔这边会因为
        「多填了一格」被拦下，而那一格本来就不该出现。
      */
      if (patch.likeCount === undefined) {
        return fail("VALIDATION", "随笔只有点赞数可以更改。");
      }

      const [row] = await db
        .update(essays)
        .set({ likeCount: patch.likeCount })
        .where(eq(essays.id, target.id))
        .returning({ likeCount: essays.likeCount });

      if (!row) return fail("NOT_FOUND", "这篇随笔不存在。");

      return ok({ likeCount: row.likeCount });
    }
  }
}
