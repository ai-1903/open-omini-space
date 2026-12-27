"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { requireDashboardEditorAction } from "@/lib/auth/guard";
import type { MomentStatus } from "@/lib/db/schema";
import { fail, validationFailure, type ActionResult } from "@/lib/errors";
import { logOperation } from "@/lib/logs/write";
import { publishRealtimeEvent } from "@/lib/realtime/bus";
import { deleteMedia } from "@/lib/services/media";
import {
  canRemoveMomentAttachment,
  createMoment,
  deleteMoment,
  setMomentAttachments,
  setMomentStatus,
  updateMoment,
} from "@/lib/services/moments";
import { momentInputSchema } from "@/lib/validation/moments";

/**
 * 瞬息的 Server Actions。
 *
 * 与 `actions/articles.ts` 同一套三步：**先 `requireDashboardEditorAction()` 授权，再交给服务层
 * （它自己会校验并碰数据库），最后让受影响的缓存过期。** 可以预期的失败（校验不过、
 * 找不到那一行）以返回值的形式出去，好让表单把它渲染出来；只有真正意外的问题才往外
 * 抛，交给错误边界。
 *
 * `redirect()` 与 `notFound()` **不写在 `try`/`catch` 里** —— 在 Next 16 里它们靠抛
 * 出信号来工作，一个 catch 会把那个信号一起吞掉。
 */

/**
 * 让瞬息相关的页面重新渲染。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  这里**没有** `updateTag(MOMENTS_TAG)`，是刻意的
 * ══════════════════════════════════════════════════════════════════════════
 * 一个只被写、从来没有被挂到任何缓存读取上的标签，**看起来在工作而实际什么都没做**
 * —— 这正是 `SETTINGS_TAG` 被删掉的原因（记录在 `lib/cache-tags.ts`）。
 *
 * 顺带一提：`ARTICLES_TAG` 当时也处于同一个状态，2026-09-15 已按同一条判据删掉 ——
 * 它那个 `updateTag()` 调用是空转的，真正生效的一直是同一个函数里的 `revalidatePath()`。
 * 现在全库只剩契约层的 `invalidate()` 还在写标签，见 `lib/cache-tags.ts` 末尾。
 *
 * 所以这里只按路径失效。等前台时间流做出来（下一轮），它的路径要加进这个函数 ——
 * 那才是**必须**做这件事的时刻：一条刚发布的瞬息不出现在公开页上，而草稿出现在上面，
 * 都是从这里漏出来的。
 */
function invalidateMoments(id?: string) {
  revalidatePath("/dashboard/moments");

  /*
    前台的两条路径。

    `revalidatePath` 不接受带方括号的路由模式，所以单条页要给**具体地址** —— 那正是
    下面那个 `id` 的用处：调用方手里一定有它（改的、删的、发布的就是这一条）。

    ⚠️ **路径要成对改**：`/trice` 是时间流、`/trice/<id>` 是单条页，它们渲染同一份
    数据的不同切面。只失效其中一个，症状是「列表页已经是新的了，点进去还是旧的」，
    而那看起来像缓存坏了，不像少写了一行。
  */
  revalidatePath("/trice");
  if (id) revalidatePath(`/trice/${id}`);

  if (id) revalidatePath(`/dashboard/moments/${id}/edit`);

  /*
    瞬息走 toast 档，而不是像设置那样 refresh。

    理由与设置正好相反：多了一条瞬息，访客**正在读的那一篇文章并没有变得不对**，
    没有理由把他手上的页面换掉。弹一条提示告诉他「有新内容」就够了，要不要看
    由他自己决定。

    这一档是用来替代「自动刷新一切」的 —— 一个什么变动都刷新的站点会让人不敢
    把页面开着。
  */
  publishRealtimeEvent({
    topic: "moment",
    behavior: "toast",
    message: "有一条新的瞬息",
  });
}

/**
 * 编辑器提交上来的那一份。
 *
 * 只有三样：正文、状态、附件 id。**没有链接卡片** —— 卡片不是作者填的字段，而是正文里
 * 单独成行的地址在渲染时推导出来的（见 `lib/link-card/`）。
 */
export type MomentFormInput = {
  content: string;
  status: MomentStatus;
  /** 上传器里已经挂好的媒体 id，按作者排的顺序。 */
  mediaIds: readonly string[];
};

/**
 * 保存一条瞬息。`id` 为 `null` 表示**新建**。
 *
 * ── 为什么新建也走这里，而不是像文章那样先建一条空草稿 ──────────────────
 * `editor/new` 的做法是先在服务端插一篇占位文章再跳进编辑器。瞬息不能这么做：
 * **正文是必填的**（数据库那条 CHECK），也就是「一条空的瞬息」根本不存在。要复制
 * 那个流程，就得先插一段「（写点什么…）」的假正文 —— 而它会成为一个能被发布的
 * 内容，作者一旦手滑就发出去了。
 *
 * 所以新建时这个 Action 才真正创建那一行，并在返回值里给出 id，让编辑器把地址
 * 换成 `/dashboard/moments/<id>/edit`。副作用是：作者在新建页上「没写就离开」不会
 * 留下任何垃圾 —— 那比文章那边的一次带副作用 GET 更干净。
 *
 * ── 写入顺序：先校验、再附件、最后正文 ──────────────────────────────────
 * 这一步不能随便排。**校验放在最前面**，于是正文不合法时一次写库都不会发生。
 * 附件排在正文之前，是因为附件校验失败时正文还没被改 —— 反过来（先写正文）的话，
 * 用户会看到「保存失败」而正文其实已经存进去了。
 *
 * 两处都是「让失败的东西留在它该在的地方」。完全原子做不到：那要一个横跨两个服务的
 * 事务，而附件那一段自己已经在用它自己的事务了。
 */
export async function saveMomentAction(
  id: string | null,
  input: MomentFormInput,
): Promise<ActionResult<{ id: string; status: MomentStatus }>> {
  const auth = await requireDashboardEditorAction();
  if (!auth.ok) return auth;

  /*
    先单独校验一次，**只为把「正文不合法」挡在任何写入之前**。服务层会再校验一遍
    （它自己也要防），这里这一次不是重复劳动，而是排序。
  */
  const parsed = momentInputSchema.safeParse({
    content: input.content,
    status: input.status,
  });
  if (!parsed.success) return validationFailure(parsed.error);

  const mediaIds = [...new Set(input.mediaIds)];

  if (id === null) {
    const created = await createMoment(parsed.data);
    if (!created.ok) return created;

    if (mediaIds.length > 0) {
      const attached = await setMomentAttachments(created.data.id, mediaIds, auth.data.id);
      if (!attached.ok) return attached;
    }

    invalidateMoments(created.data.id);

    await logOperation(auth.data.id, {
      level: "success",
      event: "moment.created",
      message: "新建了一条瞬息。",
      detail: { id: created.data.id, status: created.data.status, attachments: mediaIds.length },
    });

    return { ok: true, data: { id: created.data.id, status: created.data.status } };
  }

  const attached = await setMomentAttachments(id, mediaIds, auth.data.id);
  if (!attached.ok) return attached;

  const updated = await updateMoment(id, parsed.data);
  if (!updated.ok) return updated;

  invalidateMoments(id);

  await logOperation(auth.data.id, {
    level: "success",
    event: "moment.updated",
    message: "改了一条瞬息。",
    detail: { id: updated.data.id, status: updated.data.status, attachments: mediaIds.length },
  });

  return { ok: true, data: { id: updated.data.id, status: updated.data.status } };
}

/**
 * 丢弃一个**刚上传、还没保存**的附件。
 *
 * ── 为什么需要它，而不是让编辑器把那一格直接从列表里划掉 ────────────────
 * 那格划掉之后，文件还躺在磁盘与媒体库里，而它永远不会有归属 —— 在文件页里，一串没有
 * 任何人引用的图片看不出是谁传的、该不该删。一个 50 MB 的视频更是白占着地方。
 *
 * ── 为什么返回 `deleted: false` 而不是一个错误 ──────────────────────────
 * 「这张已经保存过了」**不是失败**：作者要的效果（它不在这一条里了）会在下一次保存
 * 时由 `setMomentAttachments` 完成。把它报成错误，编辑器就得去分辨「真失败」与
 * 「本来就该这样」，而那种分辨迟早会有一处写反。
 *
 * 所以这里只回答「文件删掉了没有」，并且**只在确实没被引用时才删**
 * （`canRemoveMomentAttachment` 的两个条件：本人传的、还没挂在任何瞬息上）。
 * 那种「作者刚上传就反悔」的文件正是它要接住的东西。
 */
export async function discardMomentUploadAction(
  mediaId: string,
): Promise<ActionResult<{ deleted: boolean }>> {
  const auth = await requireDashboardEditorAction();
  if (!auth.ok) return auth;

  const removable = await canRemoveMomentAttachment(mediaId, auth.data.id);
  if (!removable) return { ok: true, data: { deleted: false } };

  const result = await deleteMedia(mediaId);
  if (!result.ok) return fail("NOT_FOUND", result.message);

  // 文件页里的计数与网格都变了。
  revalidatePath("/dashboard/photos", "layout");
  return { ok: true, data: { deleted: true } };
}

/** 只改状态。列表页的一键发布 / 撤回走这条路。 */
export async function setMomentStatusAction(
  id: string,
  status: MomentStatus,
): Promise<ActionResult<{ id: string; status: MomentStatus }>> {
  const auth = await requireDashboardEditorAction();
  if (!auth.ok) return auth;

  const result = await setMomentStatus(id, status);
  if (!result.ok) return result;

  await logOperation(auth.data.id, {
    level: "success",
    event: "moment.statusChanged",
    message: "改了瞬息的发布状态。",
    detail: { id: result.data.id, status: result.data.status },
  });

  invalidateMoments(id);
  return { ok: true, data: { id: result.data.id, status: result.data.status } };
}

/**
 * 永久删除一条瞬息，连同它的附件。
 *
 * 不做确认 —— 那是**调用方**的事（列表页的确认弹窗），服务端只负责拒绝没权限的人。
 * 删完跳回列表：那条内容已经不存在了，留在它的编辑页上只会看到一个 404。
 */
export async function deleteMomentAction(
  id: string,
): Promise<ActionResult<{ id: string }>> {
  const auth = await requireDashboardEditorAction();
  if (!auth.ok) return auth;

  const result = await deleteMoment(id);
  if (!result.ok) return result;

  await logOperation(auth.data.id, {
    level: "warning",
    event: "moment.deleted",
    message: "永久删除了一条瞬息。",
    detail: { id },
  });

  /*
    带上 id：这一条刚刚没了，它的固定链接要跟着失效（否则用户从浏览器历史回到
    `/trice/<id>` 会看到一条已经被删掉的内容，因为那个路径还在缓存里）。
  */
  invalidateMoments(id);

  // 放在服务调用**之外**，这样重定向信号不会被任何 catch 吞掉。
  redirect("/dashboard/moments");
}
