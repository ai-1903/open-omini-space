import "server-only";

import { redirect } from "next/navigation";

import { isInitialized } from "@/lib/services/setup";
import { hasAdmin } from "@/lib/services/users";

/**
 * 在需要"系统已初始化"的页面上调用。
 *
 * 用途是让首次部署的访客落到 /oobe 而不是看到一堆报错：数据库里还没有任何
 * 管理员，后台、内容管理都无从谈起。
 *
 * 注意它不做权限判断 —— 那是 `requireEditor()` 的职责。这个函数只回答一个
 * 问题："这套系统装好了吗"。
 *
 * ══════════════════════════════════════════════════════════════════════════
 * ⚠️ 判据是 **`hasAdmin()`**，不是 `isInitialized()`（2026-09-13 修死循环）
 * ══════════════════════════════════════════════════════════════════════════
 *
 * `isInitialized()` = `system.initialized` **且** 有管理员。而 `system.initialized`
 * 是十三步向导走完最后一步才写的 —— 于是**向导走到一半时它是 0**，而那时管理员
 * 已经建出来了。两个守卫于是互相打架：
 *
 *     /   → 没初始化 → 跳 /oobe
 *     /oobe → 有管理员但没有编辑会话 → 跳 /
 *
 * 站主 2026-09-13 撞上的就是它。**一个没有管理员会话的访客会被两边来回弹。**
 *
 * ── 为什么 `hasAdmin()` 才是对的判据 ────────────────────────────────────
 * 这个函数要回答的是「要不要把访客送去装站点」。而**没有管理员 = 这站点还没装**；
 * 有管理员之后，站点是可用的（内容、前台都正常），只是初始化还没被标记完成 ——
 * 那件事该在 /oobe 里继续，不该由 `/` 来催。
 *
 * `isInitialized()` 仍然是对的判据 —— 但用在**别的地方**：判断向导要不要关门
 * （见 `/oobe` 的守卫）。两者不是同一件事，混用就会出现上面那个循环。
 */
export async function requireInitialized(): Promise<void> {
  if (!(await hasAdmin())) {
    redirect("/oobe");
  }
}

/** 判断式版本，供不方便直接重定向的场景（例如生成 metadata）。 */
// ⚠️ 这个仍是 `isInitialized()`（「装完了吗」是它的问题），与上面那个判据不同。
export async function setupComplete(): Promise<boolean> {
  return isInitialized();
}
