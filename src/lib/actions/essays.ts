"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { requireDashboardEditorAction } from "@/lib/auth/guard";
import {
  clearEssayPassword,
  setEssayPassword,
} from "@/lib/services/essays";
import type { EssayStatus } from "@/lib/db/schema";
import type { ActionResult } from "@/lib/errors";
import { logOperation } from "@/lib/logs/write";
import { publishRealtimeEvent } from "@/lib/realtime/bus";
import {
  createEssayTopic,
  deleteEssay,
  deleteEssayTopic,
  patchEssay,
  patchEssayMeta,
  setEssayStatus,
  updateEssayTopic,
  type EssayMetaPatch,
  type EssayPatch,
} from "@/lib/services/essays";

/**
 * 随笔的 Server Actions。
 *
 * 先用 `requireDashboardEditorAction()` 鉴权，再交给服务层（服务层负责校验
 * 与落库），最后让受影响的缓存失效。可以预期的失败以**返回值**的形式给出，好让表单
 * 把它渲染成字段错误；只有真正意料之外的错误才抛出去，交给错误边界。
 *
 * 注意 `redirect()` 与 `notFound()` 从不出现在 try/catch 里 —— 在 Next 16 里它们
 * 靠抛异常来发信号，catch 会把那个信号一起吞掉。
 */

/**
 * 让所有可能显示随笔的缓存失效。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么这里只用 `revalidatePath`，不碰缓存标签
 * ══════════════════════════════════════════════════════════════════════════
 * 契约层提供了 `invalidate(ESSAY)`，它会去 `updateTag("data:essay")`。但**那个标签
 * 目前没有任何地方挂载** —— 全库 `grep cacheTag src/` 零命中。
 *
 * 而项目里已经有一条判据：**只写不挂的缓存标签比没有标签更坏**。`SETTINGS_TAG`
 * 与 `ARTICLES_TAG` 都是按它删掉的（记录在 `lib/cache-tags.ts`）—— 一个看起来在
 * 工作、实际什么都没做的标签，会让下一个读代码的人以为这一层已经被处理了。
 *
 * 所以这里用真正生效的那套：按路径失效。等有页面挂上了 `data:essay` 这个标签，
 * 再把它加进来 —— 那时它才是一件有作用的事。
 */
function invalidateEssays(slug?: string) {
  revalidatePath("/dashboard/essays");
  revalidatePath("/essays");

  if (slug) {
    revalidatePath(`/essays/${slug}`);
  }
}

/**
 * 告诉前台的访客：随笔那边有看得见的变化。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它刻意不放进 `invalidateEssays`
 * ══════════════════════════════════════════════════════════════════════════
 * 那个收口函数同时被 `patchEssayAction` 与 `patchEssayMetaAction` 调用 —— 它们是
 * 编辑器的**失焦自动保存**，写一段正文能触发几十次。通知跟着它走的话，访客的页面
 * 会在别人打字的整个过程里反复刷新，那比「不刷新」糟得多。
 *
 * 所以通知是**显式**的：只有明确的动作才调它，目前是两处 —— 发布与转草稿
 * （`setEssayStatusAction`）、删除（`deleteEssayAction`）。这样「哪里会打扰访客」
 * 在代码里一眼可见，而不是藏在某个共用函数里。
 *
 * 代价是：改一篇已发布随笔的正文**不会**让已经打开页面的访客刷新。那是刻意的 ——
 * 编辑是一个持续的过程，发布才是那个「完成」的信号。`revalidatePath` 已经保证了
 * 后续访问拿到的是新的，这一条只影响「此刻正开着页面的人」。
 *
 * `topic` 用 `"essay"` —— 契约里那三个内置值之外的自定义字符串，核心侧不认识它，
 * 也不需要认识（见 `lib/realtime/events.ts` 的说明）。前台目前按默认的 `behavior`
 * 处理；哪一天想自己响应（比如只在随笔列表页刷新），用 `useRealtimeTopic()` 接管。
 */
function notifyEssayChanged() {
  publishRealtimeEvent({
    topic: "essay",
    behavior: "refresh",
    message: "随笔已更新",
  });
}

/* -------------------------------------------------------------------------- */
/* 更新与状态                                                                  */
/* -------------------------------------------------------------------------- */

/**
 * 保存单个字段，供编辑器的失焦自动保存使用。
 *
 * 与整表单提交分开：后者会把用户根本没碰过的字段一并写回，并且会与正在输入的正文打架。
 */
export async function patchEssayAction(
  id: string,
  patch: EssayPatch,
): Promise<ActionResult<{ id: string; slug: string; title: string }>> {
  const auth = await requireDashboardEditorAction();
  if (!auth.ok) return auth;

  const result = await patchEssay(id, patch);
  if (!result.ok) return result;

  invalidateEssays(result.data.slug);
  revalidatePath(`/dashboard/essays/${id}`);

  return {
    ok: true,
    data: {
      id: result.data.id,
      slug: result.data.slug,
      title: result.data.title,
    },
  };
}

/** 发布或转草稿。列表页与编辑器都会调用。 */
export async function setEssayStatusAction(
  id: string,
  status: EssayStatus,
): Promise<ActionResult<{ id: string; publishedAt: Date | null }>> {
  const auth = await requireDashboardEditorAction();
  if (!auth.ok) return auth;

  const result = await setEssayStatus(id, status);
  if (!result.ok) return result;

  await logOperation(auth.data.id, {
    level: "success",
    event: "essay.statusChanged",
    message: status === "published" ? "发布了一篇随笔。" : "把一篇随笔转回了草稿。",
    detail: { id: result.data.id, status },
  });

  invalidateEssays(result.data.slug);
  revalidatePath(`/dashboard/essays/${id}`);
  notifyEssayChanged();

  // 返回 publishedAt，让编辑器不必重新拉取就能更新显示的时间。
  return {
    ok: true,
    data: { id: result.data.id, publishedAt: result.data.publishedAt },
  };
}

/* -------------------------------------------------------------------------- */
/* 元数据                                                                      */
/* -------------------------------------------------------------------------- */

/**
 * 编辑器侧栏里那几项：心情、天气、书签、专题。
 *
 * 与 `patchEssayAction` 分开，因为保存时机不同 —— 那个走失焦自动保存、每次只改一个
 * 字段；这里改的是一个控件上的明确选择，改完即生效。混在一条通道里的话，每次正文
 * 失焦都会把整组字段一并写回，与用户正在操作的那个控件打架。
 */
export async function patchEssayMetaAction(
  id: string,
  patch: EssayMetaPatch,
): Promise<ActionResult<{ id: string }>> {
  const auth = await requireDashboardEditorAction();
  if (!auth.ok) return auth;

  const result = await patchEssayMeta(id, patch);
  if (!result.ok) return result;

  invalidateEssays(result.data.slug);
  revalidatePath(`/dashboard/essays/${id}`);

  return { ok: true, data: { id: result.data.id } };
}

/**
 * 给一篇随笔设访问密码。
 *
 * ⚠️ 这里收的是**明文**，哈希与封存都在服务层做。让调用方传「处理好的」字符串
 * 迟早会有人把明文递进来，而那种错误在库里看不出来。
 */
export async function setEssayPasswordAction(
  id: string,
  password: string,
): Promise<ActionResult<{ id: string }>> {
  const auth = await requireDashboardEditorAction();
  if (!auth.ok) return auth;

  const result = await setEssayPassword(id, password);
  if (!result.ok) return result;

  invalidateEssays(result.data.slug);
  revalidatePath(`/dashboard/essays/${id}`);

  return { ok: true, data: { id: result.data.id } };
}

/**
 * 撤掉访问密码。
 *
 * 这一篇**仍然是私密的** —— 只是从「锁着但可以解」变成「除了作者谁都看不见」。
 * 一个撤销密码的动作不该顺手把这一篇公开出去。
 */
export async function clearEssayPasswordAction(
  id: string,
): Promise<ActionResult<{ id: string }>> {
  const auth = await requireDashboardEditorAction();
  if (!auth.ok) return auth;

  const result = await clearEssayPassword(id);
  if (!result.ok) return result;

  invalidateEssays(result.data.slug);
  revalidatePath(`/dashboard/essays/${id}`);

  return { ok: true, data: { id: result.data.id } };
}

/* -------------------------------------------------------------------------- */
/* 删除                                                                        */
/* -------------------------------------------------------------------------- */

export async function deleteEssayAction(
  id: string,
): Promise<ActionResult<{ id: string }>> {
  const auth = await requireDashboardEditorAction();
  if (!auth.ok) return auth;

  const result = await deleteEssay(id);
  if (!result.ok) return result;

  await logOperation(auth.data.id, {
    level: "warning",
    event: "essay.deleted",
    message: "删除了一篇随笔。",
    detail: { id },
  });

  invalidateEssays();
  notifyEssayChanged();

  // 在服务调用之外，redirect 的信号才不会在任何地方被接住。
  redirect("/dashboard/essays");
}

/* -------------------------------------------------------------------------- */
/* 专题                                                                        */
/* -------------------------------------------------------------------------- */

export async function createEssayTopicAction(
  input: unknown,
): Promise<ActionResult<{ id: string }>> {
  const auth = await requireDashboardEditorAction();
  if (!auth.ok) return auth;

  const result = await createEssayTopic(input);
  if (!result.ok) return result;

  // 专题的增删会改变编辑器的选择列表，也会改变前台每一篇随笔的元数据行。
  invalidateEssays();

  /*
    只回 id，与这个文件里别的 Action 一致（`deleteEssayTopicAction` 也是这么写的）。

    直接返回服务层那一行的话，`essays.$inferSelect` 的整行会跨过 RSC 边界 ——
    那是绕开契约层唯一裁剪点的一条口子，而且表里加一列会顺带改变对外形状，
    正是数据契约层要消灭的事。

    调用方只用 `ok` 与 `message`，所以收窄它没有任何影响。
  */
  return { ok: true, data: { id: result.data.id } };
}

export async function updateEssayTopicAction(
  id: string,
  input: unknown,
): Promise<ActionResult<{ id: string }>> {
  const auth = await requireDashboardEditorAction();
  if (!auth.ok) return auth;

  const result = await updateEssayTopic(id, input);
  if (!result.ok) return result;

  invalidateEssays();

  // 同上：只回 id，不让整行跨过 RSC 边界。
  return { ok: true, data: { id: result.data.id } };
}

/**
 * 删除专题。
 *
 * 它下面的随笔不会被删（外键是 `set null`），但它们的元数据行会少一项 ——
 * 所以要失效前台的列表与详情。详情页按 slug 逐个失效做不到（改的是一批），
 * 这里依赖 `/essays` 这一层：详情页在下次访问时会重新渲染。
 */
export async function deleteEssayTopicAction(
  id: string,
): Promise<ActionResult<{ id: string }>> {
  const auth = await requireDashboardEditorAction();
  if (!auth.ok) return auth;

  const result = await deleteEssayTopic(id);
  if (!result.ok) return result;

  invalidateEssays();

  return result;
}
