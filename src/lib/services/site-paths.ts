import "server-only";

import { db } from "@/lib/db";
import { getDescriptor } from "@/lib/settings/registry";
import { valueSchemaFor } from "@/lib/settings/schema";
import {
  getSettingValue,
  upsertSettingsAtomically,
  invalidateSettings,
} from "@/lib/services/settings";
import {
  currentPathOf,
  PATH_SLOTS,
  normalizePathname,
  pathSlot,
  slotsForOwner,
  type SlotPathValues,
} from "@/lib/site-paths";
import {
  checkPathConflicts,
  lockPathClaims,
  type PathTransaction,
  type PathConflict,
  type PathOwner,
} from "@/lib/services/path-conflicts";

/**
 * 全部槽位当前的地址 —— **服务端那一半**。
 *
 * 纯的那一半（槽位、形状、占用、解析）在 `lib/site-paths.ts`，理由见那个文件的头部。
 * 这里只做一件事：把每个槽位配的值读出来。
 *
 * ⚠️ **一次读全、一次给全。** 路由解析与占用检查要的是同一份快照 ——
 * 各自读一次的话，一个请求里两处可能看到不同的值（开发模式下工作副本与已发布
 * 快照的差别），表现是「解析到了、但占用检查说它被占」。一份快照传下去，
 * 那种不一致不可能发生（与 `getSiteTokenValues()` 同一条）。
 */
export async function getSlotPathValues(): Promise<SlotPathValues> {
  const entries = await Promise.all(
    PATH_SLOTS.map(async (slot) => {
      const stored = await getSettingValue<string>(
        slot.settingKey,
        slot.defaultPath,
      );

      return [slot.id, stored] as const;
    }),
  );

  return Object.fromEntries(entries);
}

/* -------------------------------------------------------------------------- */
/* 读写：单个槽位                                                               */
/* -------------------------------------------------------------------------- */

/*
  ⚠️ **这三个函数原先住在 `lib/linker/service.ts` 里。**

  它们一句 Linker 的业务都没有 —— 槽位、占用判据、设置键全来自共用的
  `lib/site-paths.ts` 与注册表。住在某一个功能模块里的后果是：**第二个要用它的
  App 只能去 import 那一个模块**，而那不是模块边界该被打破的理由。

  搬到这里之后 Linker 那边只做转出，引它的地方一字不改。
  📌 与 `lib/bytes.ts` 那次同一条判断：一份实现只有一个家。
*/

/** 与 `LinkerWriteResult` 同一个形状 —— 字段名就是「哪里填错了」。 */
export type PathWriteResult<T> =
  | { ok: true; value: T }
  | { ok: false; problems: Record<string, string> };

/** 一个槽位当前生效的地址。 */
export async function getSlotPath(slotId: string): Promise<string> {
  const slot = pathSlot(slotId);

  /*
    ⚠️ 查不到的槽位**抛错**，不返回一个空串。
    空串会被调用方当成一个地址用（`href=""` 是当前页，一个看起来正常但完全不对的
    链接）。而这是一个**代码写错**（槽位 id 拼错），不是运行时的数据问题 ——
    那种错应当当场炸掉，而不是在页面上留下一个安静的坏链接。
  */
  if (!slot) throw new Error(`没有这个路径槽位：${slotId}`);

  const stored = await getSettingValue<string>(slot.settingKey, slot.defaultPath);

  const trimmed = stored.trim();

  return trimmed === "" ? slot.defaultPath : trimmed;
}

/**
 * 改一个槽位的地址。
 *
 * ⚠️ **占用检查跑在写库之前。** 先写再检查的话，被拒时库里已经是一条无效值了，
 * 而站点会当场换到那个地址上去。
 */
export async function saveSlotPath(
  slotId: string,
  candidate: string,
): Promise<PathWriteResult<string>> {
  const slot = pathSlot(slotId);

  /*
    ⚠️ 槽位 id 写错是**代码问题**（后台那个页面传错了 id），不是站主填错了什么。
    抛错而不是返回一句「地址不合法」—— 后者会让人去改一个其实没问题的地址。
  */
  if (!slot) throw new Error(`没有这个路径槽位：${slotId}`);

  if (!slot.editable) {
    return { ok: false, problems: { path: "地址不允许修改。" } };
  }

  const result = await db.transaction(async (tx): Promise<PathWriteResult<string>> => {
    await lockPathClaims(tx);
    const result = await checkPathConflicts({
      path: candidate,
      owner: slot.owner as PathOwner,
      ownSlotId: slot.id,
      tx,
    });
    if (!result.available) {
      return { ok: false, problems: { path: conflictMessage(result.conflict) } };
    }

    const value = normalizePathname(candidate.trim());
    await writeRegisteredSetting(slot.settingKey, value, tx);
    return { ok: true, value };
  });
  if (result.ok) invalidateSettings();
  return result;
}

/**
 * 某一个功能自己的槽位 —— 后台要列出来给站主改的那些。
 *
 * ⚠️ **`owner` 是必填的，不是可选的。**
 *
 * 这一支起先没有参数，返回全部槽位，由调用方自己按 `owner` 过滤 —— 而两个调用方
 * 里有一个忘了这一步，于是 Linker 的设置页上多出了 Live Text 的「一言页」地址。
 * 漏掉的那一处**不报错**：多出来的一行看起来只是个多余的设置项，看不出是别人的。
 *
 * 做成必填之后，这条路上就没有「忘了过滤」这种可能 —— 取数这一层本来就知道
 * 每一行属于谁，让调用方替它记得这件事，本来就是把责任放错了地方。
 */
export async function listSlotPaths(owner: string): Promise<
  Array<{
    id: string;
    owner: string;
    label: string;
    description: string;
    editable: boolean;
    defaultPath: string;
    currentPath: string;
  }>
> {
  const values = await getSlotPathValues();

  return slotsForOwner(owner).map((slot) => ({
    id: slot.id,
    owner: slot.owner,
    label: slot.label,
    description: slot.description,
    editable: slot.editable,
    defaultPath: slot.defaultPath,
    currentPath: currentPathOf(slot, values),
  }));
}

/** 冲突转成一句话；写入口径与旧实现保持一致（同一句话显示在地址输入框下面）。 */
function conflictMessage(conflict: PathConflict): string {
  return conflict.message;
}

/**
 * 按注册表的元数据写一条设置。
 *
 * ⚠️ **元数据照注册表带过去**（分类 / 说明 / 暴露域）—— 不这么办的话，同一条设置
 * 在两条写入路径下会有两套元数据，而设置列表按分类分组、按暴露域判定时会看出差别。
 *
 * ⚠️ 值走 `valueSchemaFor()` 校验 —— 界面上那个控件给什么不作数，这是服务端。
 */
async function writeRegisteredSetting(
  key: string,
  value: unknown,
  tx: PathTransaction,
): Promise<void> {
  const descriptor = getDescriptor(key);

  if (!descriptor) throw new Error(`设置注册表里没有 "${key}"。`);

  const parsed = valueSchemaFor(descriptor).safeParse(value);

  if (!parsed.success) throw new Error(`「${descriptor.label}」的值不合法。`);

  const result = await upsertSettingsAtomically([{
    key,
    value: parsed.data,
    category: descriptor.group,
    description: descriptor.description,
    exposure: descriptor.exposure,
  }], tx);

  if (!result.ok) throw new Error(result.message);
}
