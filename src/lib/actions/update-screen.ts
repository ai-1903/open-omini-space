"use server";

import { revalidatePath } from "next/cache";

import { requireEditor } from "@/lib/auth/guard";
import { setUpdateScreenSeen } from "@/lib/services/update-screen";

export async function completeUpdateScreenAction(): Promise<
  { ok: true } | { ok: false; message: string }
> {
  const auth = await requireEditor("admin");
  if (!auth.ok) {
    return { ok: false, message: "需要管理员权限才能完成更新确认。" };
  }

  try {
    await setUpdateScreenSeen("1");
    revalidatePath("/dashboard", "layout");
    return { ok: true };
  } catch (error) {
    return {
      ok: false,
      message:
        error instanceof Error ? error.message : "保存更新确认状态失败，请重试。",
    };
  }
}
