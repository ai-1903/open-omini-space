import "server-only";

import { eq } from "drizzle-orm";

import { db } from "@/lib/db";
import { siteSettings } from "@/lib/db/schema";
import { UPDATE_SCREEN_SEEN_KEY } from "@/lib/update/release-screen";

/**
 * 读取「更新屏幕」显示状态：`"0"` 表示更新后尚未显示过，`"1"` 表示已确认或无需显示。
 */
export async function getUpdateScreenSeen(): Promise<"0" | "1"> {
  const [row] = await db
    .select({ value: siteSettings.value })
    .from(siteSettings)
    .where(eq(siteSettings.key, UPDATE_SCREEN_SEEN_KEY))
    .limit(1);

  if (row?.value === "0" || row?.value === 0) return "0";
  return "1";
}

/**
 * 写入「更新屏幕」显示状态：
 * - 更新程序完成后写入 `"0"`；
 * - 管理员在 `/omini-update` 完成版本摘要阅读与用户许可证重新授权后写入 `"1"`。
 */
export async function setUpdateScreenSeen(value: "0" | "1"): Promise<void> {
  await db
    .insert(siteSettings)
    .values({
      key: UPDATE_SCREEN_SEEN_KEY,
      value,
      category: "developer",
      description: "更新屏幕显示状态：0 表示待显示，1 表示已完成。",
      exposure: "system",
    })
    .onConflictDoUpdate({
      target: siteSettings.key,
      set: { value, updatedAt: new Date() },
    });
}
