"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { requireEditor } from "@/lib/auth/guard";
import type { ActionResult } from "@/lib/errors";
import { fail, ok } from "@/lib/errors";
import { invalidateIndex } from "@/lib/search/index";
import {
  DEFAULT_MAINTENANCE_SCHEDULE,
  type MaintenanceSchedule,
} from "@/lib/settings/content";
import { getDescriptor } from "@/lib/settings/registry";
import { formSchemaFor } from "@/lib/settings/schema";
import {
  applyDevMode,
  discardDevMode,
  enterDevMode,
} from "@/lib/services/dev-mode";
import type { ReleasedHomepageInfo } from "@/lib/services/homepage";
import { upsertSetting } from "@/lib/services/settings";

/**
 * 「维护和开发」这一页的写入。
 *
 * ── 为什么不像别的设置页那样走 `saveSettingsAction` ────────────────────
 * 这一页有两样通用表单表达不了的东西：一个日期时间区间（`maintenance.schedule`，
 * `control: "custom"`，通用渲染器只会画一个只读占位），和一个不能靠改设置值来表达的
 * 开关（开发模式要连带拍快照与删快照，见下）。把这两样硬塞进通用循环，就得在那个函数
 * 里加两处「如果键是……就特殊处理」—— 那是把一个通用机制改成一个装了两个特例的通用
 * 机制。
 *
 * 分开写之后，通用那套一行都不用动；而校验仍然来自注册表（`formSchemaFor`），所以
 * 「这个字段的取值范围」这件事依然只有一个来源。
 */

export type MaintenanceFormState = ActionResult<{ key: string }> | null;

/** 这一页由本文件负责的全部设置键。 */
const SCALAR_KEYS = [
  "maintenance.enabled",
  "maintenance.title",
  "maintenance.icon",
  "maintenance.message",
] as const;

const SCHEDULE_KEY = "maintenance.schedule";

/**
 * 日期时间区间的校验。
 *
 * 时间收的是 `<input type="datetime-local">` 交上来的本地时间字符串。空串是合法取值
 * ——它表示「这一段还没设」，而排期总开关自己就是关着的时候，两个空值是最自然的状态，
 * 不是错误。
 *
 * 长度与形状都收得很紧：这个值会作为一个对象写进 JSONB，没有上限意味着一个被改过的
 * 请求能塞进任意长的内容。
 */
const LOCAL_DATETIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/;

const scheduleSchema = z.object({
  enabled: z.boolean(),
  start: z
    .string()
    .trim()
    .max(19)
    .refine(
      (value) => value === "" || LOCAL_DATETIME.test(value),
      "开始时间格式不正确。",
    ),
  end: z
    .string()
    .trim()
    .max(19)
    .refine(
      (value) => value === "" || LOCAL_DATETIME.test(value),
      "结束时间格式不正确。",
    ),
});

/**
 * 保存维护模式的全部字段。
 *
 * 一次性保存而不是每个字段各存各的：这一页是一张表单，站主按一次保存。分多次写入的话，
 * 中途失败会留下「标题改了、图标没改」的半截状态，而界面不会告诉他已经到了哪一步。
 */
export async function saveMaintenanceAction(
  _prevState: MaintenanceFormState,
  formData: FormData,
): Promise<MaintenanceFormState> {
  const auth = await requireEditor();
  if (!auth.ok) return auth;

  const fieldErrors: Record<string, string[]> = {};
  const saved: string[] = [];

  for (const key of SCALAR_KEYS) {
    const descriptor = getDescriptor(key);
    if (!descriptor) continue;

    const schema = formSchemaFor(descriptor);
    if (!schema) continue;

    const all = formData.getAll(key);
    // 一个字段都没提交就跳过：没渲染出来的字段不该被当成「清空了」。
    if (all.length === 0) continue;

    // 布尔控件会同时提交隐藏的 "false" 与勾选时的 "true"，取最后一个。
    const parsed = schema.safeParse(String(all[all.length - 1]));

    if (!parsed.success) {
      fieldErrors[key] = parsed.error.issues.map((issue) => issue.message);
      continue;
    }

    const result = await upsertSetting({
      key,
      value: parsed.data,
      category: descriptor.group,
      description: descriptor.description,
      exposure: descriptor.exposure,
    });

    if (result.ok) saved.push(key);
    else fieldErrors[key] = [result.message];
  }

  const schedule = parseSchedule(formData.get(SCHEDULE_KEY));

  if (!schedule.ok) {
    fieldErrors[SCHEDULE_KEY] = [schedule.message];
  } else {
    const descriptor = getDescriptor(SCHEDULE_KEY);

    if (descriptor) {
      const result = await upsertSetting({
        key: SCHEDULE_KEY,
        value: schedule.value,
        category: descriptor.group,
        description: descriptor.description,
        exposure: descriptor.exposure,
      });

      if (result.ok) saved.push(SCHEDULE_KEY);
      else fieldErrors[SCHEDULE_KEY] = [result.message];
    }
  }

  if (Object.keys(fieldErrors).length > 0) {
    return fail(
      "VALIDATION",
      "部分字段未能保存。",
      fieldErrors,
    ) as MaintenanceFormState;
  }

  invalidate();
  return ok({ key: saved.join(",") });
}

/**
 * 把表单里那个 JSON 解析成排期值。
 *
 * 解析失败时**回退到默认值而不是报错**：这个字段由本页自己的组件渲染，正常情况下
 * 一定是一个合法对象。走到解析失败说明提交没经过那个组件（改过的请求、或者前端出错），
 * 这时清空排期是安全的 —— 比起让一个来路不明的值留在库里，把「自动进入维护」关掉不会
 * 造成任何损害。
 */
function parseSchedule(
  raw: FormDataEntryValue | null,
): { ok: true; value: MaintenanceSchedule } | { ok: false; message: string } {
  if (typeof raw !== "string" || raw === "") {
    return { ok: true, value: DEFAULT_MAINTENANCE_SCHEDULE };
  }

  let candidate: unknown;

  try {
    candidate = JSON.parse(raw);
  } catch {
    return { ok: true, value: DEFAULT_MAINTENANCE_SCHEDULE };
  }

  const parsed = scheduleSchema.safeParse(candidate);

  if (!parsed.success) {
    const [first] = parsed.error.issues;
    return { ok: false, message: first?.message ?? "排期格式不正确。" };
  }

  return { ok: true, value: parsed.data };
}

/* -------------------------------------------------------------------------- */
/* 开发模式                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * 开发模式的三种转换。
 *
 * `enter` 之外的两个都以「删掉快照」结束 —— 快照在就是在开发模式，所以退出这个模式
 * 只有删快照这一条路。差别在于删之前要不要把工作副本倒回快照的内容。
 */
export type DevModeTransition = "enter" | "apply" | "discard";

/**
 * 切换开发模式。
 *
 * ── 为什么用一个字符串而不是 `enabled: boolean` 加一个 `discard` 标志 ──
 * 关闭有**两种**含义，它们的后果正相反：一种是把改动推给所有人，一种是把改动丢掉。
 * 用布尔量表达就得再加一个参数，于是 `setDevModeAction(false, true)` 这种调用看不出
 * 到底要干什么 —— 而这个操作是不可撤销的。三个取值各自的意图写在调用处。
 *
 * 返回值里带项数，让界面能说出「应用/放弃了多少项」。`enter` 时是 0：刚开局，还没有
 * 任何改动可言。
 */
export async function setDevModeAction(
  transition: DevModeTransition,
): Promise<ActionResult<{
  changed: number;
  releasedPage?: ReleasedHomepageInfo | null;
}>> {
  const auth = await requireEditor();
  if (!auth.ok) return auth;

  const entering = transition === "enter";

  /*
    ⚠ 这里**不**写任何「开发模式已开启」的设置。

    判据只有一个：`dev_snapshot` 里有没有行。曾经这里还写一个 `devMode.enabled`
    布尔设置，用来让 Toggle 刷新后还在正确的位置 —— 但它没人读（Toggle 看的是快照），
    而且应用 / 放弃删掉快照时它不会跟着改回去，于是它说「开着」而实际已经关了。两个
    真相来源里的那一个假象，就是这类 bug 的全部来源。

    Toggle 的位置因此由 `devMode !== null` 决定，也就是由快照本身决定。
  */
  if (entering) {
    const entered = await enterDevMode(auth.data.nickname || auth.data.username);
    if (!entered.ok) return entered;

    invalidate("dashboard");
    return ok({ changed: 0 });
  }

  /*
    两条路都以「删掉快照」结束，差别只在删之前要不要先把工作副本倒回去。它们返回的
    也是同一个形状（做了多少项），所以这里可以合起来写。
  */
  if (transition === "discard") {
    const discarded = await discardDevMode();
    if (discarded.ok) invalidate();
    return discarded;
  }

  const applied = await applyDevMode();
  if (applied.ok) {
    invalidate();
    invalidateIndex();
  }
  return applied;
}

/**
 * 设置改动会影响前台的每一处：页头、页脚、主题、图标。
 *
 * 与 `saveSettingsAction` 用同一条失效路径。不在这里打 cache tag —— 设置读取没有用
 * `"use cache"`，打 tag 会是一个不生效的动作，见 `lib/cache-tags.ts` 里的记录。
 */
/*
  失效范围按「谁真的变了」来分。

  进入开发模式只影响控制台的一枚 Banner，访客看到的内容一个字未变；清整站会让浏览器
  把预取过的每一个页面全部重取一遍，而控制台的路由都是动态的（布局里有 connection()），
  服务端本无缓存可清 —— 代价全落在客户端。应用与放弃要把改动推给访客，仍需清整站。
*/
function invalidate(scope: "site" | "dashboard" = "site") {
  revalidatePath(scope === "dashboard" ? "/dashboard" : "/", "layout");
}
