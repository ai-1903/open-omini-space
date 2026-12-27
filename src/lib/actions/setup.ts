"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { createSession } from "@/lib/auth/session";
import { fail, type ActionResult } from "@/lib/errors";
import {
  checkDatabase,
} from "@/lib/services/setup";
import { hasAdmin, registerUser } from "@/lib/services/users";
import { oobeAdminSchema } from "@/lib/validation/auth";
import type { UserContract } from "@/lib/data/collections";

/**
 * 初始化（OOBE）的动作。
 *
 * 这是系统里唯一在"没有管理员"时也能执行写操作的入口 —— 否则第一个管理员
 * 永远建不出来。代价是它必须自己把守门条件写死：存在管理员就一律拒绝，
 * 无论调用者是谁。
 */

export type SetupFormState = ActionResult<UserContract> | null;

/** 数据库连接自检，供 OOBE 第一步调用。 */
export async function checkDatabaseAction(): Promise<
  ActionResult<{ ok: true }>
> {
  const result = await checkDatabase();
  if (!result.ok) return fail("UNKNOWN", result.message);

  return { ok: true, data: { ok: true } };
}

/**
 * 创建第一个管理员并完成初始化。
 *
 * 三重把关，缺一不可：
 *   1. 已经有管理员 → 拒绝（防止有人在初始化完成后重新调用它造一个后门账号）
 *   2. 数据库可用   → 否则后面必然失败，早点说清楚
 *   3. 必须勾选协议 → 由 schema 的 literal("on") 强制
 */
export async function initializeAction(
  _prevState: SetupFormState,
  formData: FormData,
): Promise<SetupFormState> {
  // 1. 这是最关键的一道门。没有它，任何人都能在系统上线后重新跑一遍初始化，
  //    给自己创建一个 admin 账号。
  if (await hasAdmin()) {
    return fail("FORBIDDEN", "系统已完成初始化，无法重复执行。");
  }

  // 2. 数据库不可用时，registerUser 会以晦涩的错误失败，不如提前拦下。
  const db = await checkDatabase();
  if (!db.ok) return fail("UNKNOWN", db.message);

  // 3. 协议勾选由 schema 校验。
  const parsed = oobeAdminSchema.safeParse({
    username: formData.get("username"),
    email: formData.get("email"),
    nickname: formData.get("nickname"),
    password: formData.get("password"),
    confirmPassword: formData.get("confirmPassword"),
    acceptTerms: formData.get("acceptTerms"),
  });

  if (!parsed.success) {
    const { fieldErrors } = z.flattenError(parsed.error);
    return fail(
      "VALIDATION",
      "请检查已填写的内容。",
      fieldErrors as Record<string, string[]>,
    );
  }

  const result = await registerUser(parsed.data, { role: "admin" });
  if (!result.ok) return result;

  /*
    ══════════════════════════════════════════════════════════════════════════
    ⚠️ 这个函数**只建管理员**，别的什么都不做（2026-09-13 改）
    ══════════════════════════════════════════════════════════════════════════

    它以前还顺手做三件事：`markInitialized()`、`activate()`、`setSiteUrl()`。
    那在「向导只有四步、建管理员是最后一步」时是对的 —— 收尾与建人本就是一步。

    拆成十三步之后**这个组合会毁掉向导**：`markInitialized()` 一写，
    `isInitialized()` 立刻为真，而 `/oobe` 的守卫第一句就是
    「已初始化 → 跳回首页」。于是站主建完管理员**当场被踢出向导**，
    后面三步（数据保护 / 站点信息 / 外观）一次都看不到。

    站主 2026-09-13 报的正是这个：「创建管理员账号后，直接就登录进入站点主页了，
    后面的设置全部被跳」。

    ── 那三件事现在各自有归宿 ──────────────────────────────────────────────
      `activate()`         → 第 5 步（激活）
      `setSiteUrl()`       → 第 4 步（站点地址）
      `markInitialized()`  → **最后一步**（`finishOobeAction`，走完第 13 步才写）

    ⚠️ `markInitialized()` 排在最后是**必须的**，不是偏好：它是「向导关门」的
    那个开关，提前关就等于把用户关在门外。

    ⚠️ 也因为这个，`siteUrl` 那个隐藏字段一起撤了 —— 它由第 4 步写，
    而这里再写一遍会用**服务端渲染时的旧值**覆盖掉用户在第 4 步的改动。
  */

  // 直接登录，省掉一次多余的输入。
  await createSession(result.data.id, "admin");

  revalidatePath("/", "layout");
  return result;
}
