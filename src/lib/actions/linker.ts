"use server";

import { revalidatePath } from "next/cache";

import { requireEditor } from "@/lib/auth/guard";
import { fail, ok, type ActionResult } from "@/lib/errors";
import {
  createCategory,
  createDomainRule,
  createLink,
  deleteCategory,
  deleteDomainRule,
  deleteLinks,
  probeAllLinksNow,
  probeLinksNow,
  setLinkReviewStatus,
  setLinkVisibility,
  submitApplication,
  updateCategory,
  updateLink,
} from "@/lib/linker/service";
import type { LinkerReviewStatus, LinkerRuleList } from "@/lib/db/schema";
import type { ProbeRunSummary } from "@/lib/linker/service";
import { saveSlotPath } from "@/lib/services/site-paths";
import { linkerRateLimitedMessage } from "@/lib/linker/rate-limit";
import {
  probeApplicantLink,
  type ApplicantProbeVerdict,
} from "@/lib/linker/applicant-probe";

/**
 * Linker 的写入口。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  这一层只做服务层不该管的三件事
 * ══════════════════════════════════════════════════════════════════════════
 *   1. **鉴权**（`requireEditor()`）—— 服务层不认识「谁在调」。
 *   2. **缓存失效**（`revalidatePath`）。
 *   3. **把服务层的 `{ ok, problems }` 翻成 `ActionResult`** —— 后者是界面
 *      已经认识的那个形状（`lib/errors.ts`）。
 *
 * 真正的校验、规则判定、落库全在 `lib/linker/service.ts`。这里薄到可以一眼看完 ——
 * 那是有意的：一个 Action 里多出来的每一行逻辑，都是「从前台绕过服务层写库」的一个
 * 潜在入口。
 *
 * ⚠️ **参数一律是 `unknown` 转发下去。** 这些函数是网络入口，入参可以被构造。
 * 结构校验在服务层的 `parseLinkInput()` 里做，而它**无条件执行** ——
 * 见那里关于「结构上做不到绕过」的说明。
 */

/** 标签对象入参的收窄：网络边界收到的是 unknown。 */
function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/** 后台这几组数据会出现在前台的友链页上，所以整棵布局都要失效。 */
function revalidateLinker() {
  revalidatePath("/", "layout");
}

/**
 * 服务层的 `{ 字段: 一句话 }` → 界面认识的 `FieldErrors`。
 *
 * ⚠️ 两边的形状差一个数组，而那个差别不是笔误：`FieldErrors` 允许一个字段挂多条
 * 消息（zod 的 `flatten()` 就是那么给的），而服务层那一边**每个字段只会给一条** ——
 * 它一次给全的是「哪几个字段不对」，不是「一个字段有几处不对」。
 *
 * 所以包一层数组。**不要**把服务层改成 `string[]` 去迎合这个形状：那样每个调用点
 * 都要自己取 `[0]`，而多出来的那个空数组分支永远不会有人写。
 */
function toFieldErrors(
  problems: Record<string, string>,
): Record<string, string[]> {
  return Object.fromEntries(
    Object.entries(problems).map(([field, message]) => [field, [message]]),
  );
}

/* -------------------------------------------------------------------------- */
/* 链接                                                                        */
/* -------------------------------------------------------------------------- */

/**
 * 新建或修改一条链接。
 *
 * `id` 有值是改、没有是新建 —— 与 `saveCategoryAction` 同一个约定。
 * 表单那一侧因此只有一条提交路径。
 */
export async function saveLinkerLinkAction(input: {
  id?: string;
  values: unknown;
}): Promise<ActionResult<{ id: string }>> {
  const auth = await requireEditor();
  if (!auth.ok) return auth;

  const result = input.id
    ? await updateLink(input.id, input.values)
    : await createLink(input.values);

  if (!result.ok) {
    return fail("VALIDATION", "有几项需要修改。", toFieldErrors(result.problems));
  }

  revalidateLinker();
  return ok({ id: result.value.id });
}

/** 批量删除。**单个删除也走这一条**（传一个 id 的数组）—— 两者只有一处实现。 */
export async function deleteLinkerLinksAction(
  ids: readonly string[],
): Promise<ActionResult<{ deleted: number }>> {
  const auth = await requireEditor();
  if (!auth.ok) return auth;

  const deleted = await deleteLinks(ids);
  revalidateLinker();

  return ok({ deleted });
}

/**
 * 审核：批量通过 / 拒绝 / 标记注销。
 *
 * ⚠️ 与 `setLinkerVisibilityAction` 是两件事，刻意不合成一个 —— 见
 * `lib/db/schema.ts` 里 `linker_links` 的头部那段：审核是人写的、可见性也是人写的，
 * 但它们回答的是两个不同的问题（「这个站要不要收」与「收了的要不要露出来」）。
 */
export async function setLinkerReviewStatusAction(
  ids: readonly string[],
  status: LinkerReviewStatus,
): Promise<ActionResult<{ updated: number }>> {
  const auth = await requireEditor();
  if (!auth.ok) return auth;

  const updated = await setLinkReviewStatus(ids, status);
  revalidateLinker();

  return ok({ updated });
}

/** 前台可见性的开与关。 */
export async function setLinkerVisibilityAction(
  ids: readonly string[],
  isVisible: boolean,
): Promise<ActionResult<{ updated: number }>> {
  const auth = await requireEditor();
  if (!auth.ok) return auth;

  const updated = await setLinkVisibility(ids, isVisible);
  revalidateLinker();

  return ok({ updated });
}

/* -------------------------------------------------------------------------- */
/* 连接检测                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * 立刻检测选中的链接（**忽略 19 分钟那个缓存窗口**）。
 *
 * ⚠️ 站主点了就是要现在看，而不是「等 TTL 到了再说」—— 所以它与定时那一轮
 * 走同一条实现，只是 `force` 不同。
 *
 * ⚠️ **没有频率限制**，它可以被反复点，每次都真的发一轮请求出去。那是站主自己的
 * 操作，代价落在他的站上 —— 与前台那个**匿名**的申请入口不是一回事。
 *
 * 📌 判定遵守「连续两次确定失败才判失联」—— 点一次**不会**把一个站直接判死。
 * 见 `lib/linker/connectivity.ts` 的文件头。
 */
export async function probeLinkerLinksAction(
  linkIds: readonly string[],
): Promise<ActionResult<ProbeRunSummary>> {
  const auth = await requireEditor();
  if (!auth.ok) return auth;

  const summary = await probeLinksNow(linkIds);
  revalidateLinker();

  return ok(summary);
}

/**
 * 一键检测全部链接。
 *
 * 与选中检测走同一条实现（并发上限、超时与三档判定都在服务层），区别只是 id 全集由
 * 服务端取，界面不必回传整张表。按钮可以重复点，每次都会真的发一轮请求。
 *
 * 入参是标签对象 `{ in: "dashboard" }`：本次登记的新接口按接口层规约使用统一入参形状，
 * 不从零散位置参数开始。
 */
export async function checkAllLinkerLinks(input: {
  in?: unknown;
}): Promise<ActionResult<ProbeRunSummary>> {
  const auth = await requireEditor();
  if (!auth.ok) return auth;

  if (asRecord(input)?.in !== "dashboard") {
    return fail("VALIDATION", "读取范围无效。");
  }

  const summary = await probeAllLinksNow();
  revalidateLinker();

  return ok(summary);
}

/* -------------------------------------------------------------------------- */
/* 前台申请时的连通预检                                                         */
/* -------------------------------------------------------------------------- */

/**
 * 提交方填完地址之后，替他测一下通不通。
 *
 * ⚠️ **这是本站唯一一个匿名访客能让服务器去访问任意地址的入口**，所以它带着
 * 一整套闸（协议、私有地址、频率、超时）—— 理由写在
 * `lib/linker/applicant-probe.ts` 的文件头，读那一份再改这里。
 *
 * ⚠️ **它不需要 `requireEditor()`** —— 用的人在申请页上，没有后台会话。
 * 所以它**不能**碰任何需要权限的东西：只回一个判定，不创建记录、不读别人的数据。
 */
export async function probeApplicantLinkAction(
  url: string,
): Promise<ActionResult<ApplicantProbeVerdict>> {
  const verdict = await probeApplicantLink(url);

  /*
    ⚠️ 失败也走 `ok()` 包一层 —— 因为这里的「失败」是**预期中的结果**之一
    （地址不合法、太频繁），而不是一次操作出错。前台要的是那个判定本身，
    包括「不能检测」这一种。
  */
  return ok(verdict);
}

/* -------------------------------------------------------------------------- */
/* 前台地址                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * 改一个地址槽位的地址。
 *
 * ⚠️ **占用检查在服务层的 `saveSlotPath()` 里**，而它跑在写库之前 ——
 * 撞了车的地址**根本进不了库**，而不是存进去之后再提示。
 *
 * 失败时把说明放在 `path` 字段名下（服务层的 `problems` 用的就是该键），
 * 好让后台把说明渲染在地址输入框下面。说明来自地址冲突内核
 * （`services/path-conflicts.ts`）：形状、代码路由、保留前缀、另一个槽位、已存在页面
 * 各有各的话，与实时判定接口共用同一判据。
 *
 * Linker 的两个槽位在 0.40 起退役，Linker 设置页不再有地址区块。本动作与
 * `services/site-paths` 的槽位读写仍然通用（例如 Live Text 的一言页），因此保留。
 */
export async function saveLinkerPathAction(
  slotId: string,
  path: string,
): Promise<ActionResult<{ path: string }>> {
  const auth = await requireEditor();
  if (!auth.ok) return auth;

  const result = await saveSlotPath(slotId, path);

  if (!result.ok) {
    return fail("VALIDATION", "地址不可用。", toFieldErrors(result.problems));
  }

  revalidateLinker();
  return ok({ path: result.value });
}

/* -------------------------------------------------------------------------- */
/* 分类                                                                        */
/* -------------------------------------------------------------------------- */

export async function saveLinkerCategoryAction(input: {
  id?: string;
  name: string;
  slug?: string;
  description?: string;
  sortOrder?: number;
}): Promise<ActionResult<{ id: string }>> {
  const auth = await requireEditor();
  if (!auth.ok) return auth;

  const payload = {
    name: input.name,
    slug: input.slug,
    description: input.description,
    sortOrder: input.sortOrder,
  };

  const result = input.id
    ? await updateCategory(input.id, payload)
    : await createCategory(payload);

  if (!result.ok) {
    return fail("VALIDATION", "这一项需要修改。", toFieldErrors(result.problems));
  }

  revalidateLinker();
  return ok({ id: result.value.id });
}

/**
 * 删一个分类。
 *
 * ⚠️ **里面的链接不会被删** —— 它们落进「未分类」（外键 `set null`）。
 * 返回 `orphaned` 是为了让界面能先说清楚这件事再动手。
 */
export async function deleteLinkerCategoryAction(
  id: string,
): Promise<ActionResult<{ orphaned: number }>> {
  const auth = await requireEditor();
  if (!auth.ok) return auth;

  const result = await deleteCategory(id);
  if (!result.deleted) return fail("NOT_FOUND", "分类不存在。");

  revalidateLinker();
  return ok({ orphaned: result.orphaned });
}

/* -------------------------------------------------------------------------- */
/* 域名规则                                                                    */
/* -------------------------------------------------------------------------- */

export async function saveLinkerDomainRuleAction(input: {
  list: LinkerRuleList;
  pattern: string;
  note?: string;
}): Promise<ActionResult<{ id: string }>> {
  const auth = await requireEditor();
  if (!auth.ok) return auth;

  const result = await createDomainRule(input);
  if (!result.ok) {
    return fail("VALIDATION", "这一项需要修改。", toFieldErrors(result.problems));
  }

  revalidateLinker();
  return ok({ id: result.value.id });
}

export async function deleteLinkerDomainRuleAction(
  id: string,
): Promise<ActionResult<undefined>> {
  const auth = await requireEditor();
  if (!auth.ok) return auth;

  const deleted = await deleteDomainRule(id);
  if (!deleted) return fail("NOT_FOUND", "这条规则已经不在了。");

  revalidateLinker();
  return ok(undefined);
}

/* -------------------------------------------------------------------------- */
/* 前台申请                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * 前台提交一条友链申请。**这个文件里唯一不需要后台会话的一条。**
 *
 * ⚠️ 关于「这个入口能不能被刷」：它今天**没有**频率限制，而它是一次匿名的写入。
 * 这一条记在这里而不是忘掉 —— 需要加的时候，位置是这一层（在 `submitApplication()`
 * 之前），参照搜索那边 `lib/search/rate-limit.ts` 的三维计数。
 * 📌 前端那一侧不必知道这件事：加了之后失败会走 `fail("RATE_LIMITED", …)`，
 * 而那个分支本来就该有。
 *
 * ⚠️ 成功时**只说「已提交」** —— 不区分「新进来的」与「早就有了」。
 * 那两句话的差别本身就是一个出口：能逐一来试的人可以借它问出「这个站在你们的友链里
 * 面吗」，而那是站主还没审核过的信息。见 `submitApplication()` 里那段。
 */
export async function submitLinkerApplicationAction(
  values: unknown,
): Promise<ActionResult<{ submitted: true }>> {
  const result = await submitApplication(values);

  if (!result.ok) {
    /*
      ⚠️ **两条分支，两种 code。**

      `RATE_LIMITED` 是这一层唯一能表达「太频繁了」的方式 —— Next 的 Server Action
      没有地方让我们声明一个真正的 429，所以它靠一个**给界面看的错误码**来表达，
      由前台把它渲染成一条「429」的提示。

      📌 那句话说在**页面上**，不在输入框下面：它不是「你这个字段填错了」，
      而是「现在整个表单暂时不收」。
    */
    if (result.kind === "rateLimited") {
      return fail("RATE_LIMITED", linkerRateLimitedMessage(result.retryAfterSeconds));
    }

    return fail("VALIDATION", "有几项需要修改。", toFieldErrors(result.problems));
  }

  /*
    ⚠️ 失效的是**后台**那一片。
    申请进来是一条 `pending`、且 `isVisible: false` 的记录，前台那一侧**什么都
    不该变** —— 它要等站主审核。所以这里失效 `/dashboard` 而不是整棵布局。
  */
  revalidatePath("/dashboard/linker");

  return ok({ submitted: true });
}
