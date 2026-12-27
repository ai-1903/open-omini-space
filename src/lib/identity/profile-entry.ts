import "server-only";

import { fail, type ActionResult } from "@/lib/errors";
import { getFederation } from "@/lib/identity/federation";
import { committedIdentityMode } from "@/lib/identity/mode";
import { decideProfileEdit, type ProfileEntry } from "@/lib/profile-entry";

/**
 * 当前这台站上，「档案在哪里改」。
 *
 * 判定本身在 `lib/profile-entry.ts`（纯函数、可被探针喂任意输入），这里只负责把
 * 两个事实读出来交给它 —— 与 `lib/identity/sso-entry.ts` 是同一条分工。
 *
 * ── 两处读库的取舍 ──────────────────────────────────────────────────────
 * 一、读的是**已发布版本**（`committedIdentityMode()`），不是后台那份工作副本。
 *     前台看到的东西不该被一份还没「应用」的草稿改掉，这条与运行模式、显示名
 *     那些设置项一致。
 *
 * 二、**主站不查联邦。** 主站就是档案的来源，联邦那一条记录为谁而存与它无关，
 *     而 `getFederation()` 会解密那枚互联密钥 —— 在一个每次渲染都要走的判定里
 *     做一次没用的解密，是白付的代价，而且它失败时还会把错误吞进日志。
 */
export async function resolveProfileEdit(): Promise<ProfileEntry> {
  const mode = await committedIdentityMode();

  if (!mode.enabled || mode.role === "hub") {
    return decideProfileEdit({ mode, remoteIssuer: null });
  }

  const federation = await getFederation();

  return decideProfileEdit({ mode, remoteIssuer: federation?.issuer ?? null });
}

/**
 * 档案能不能在本站改 —— 写操作那一侧的那道闸。
 *
 * ⚠️ 这个判定要在**每一个写入口**上各走一遍，不能只在页面上做。前台当然也会读
 * `resolveProfileEdit()` 来决定渲染成编辑表单还是「去身份中心改」的入口，但那是
 * **呈现**：一个从站上，任何人构造一次请求就能绕开界面。
 *
 * 三句失败的话各自对应一件不同的事：
 *
 * - `null`（从站但没连上远端）→ 「此功能当前未启用」。这句话有意含糊：它出现在
 *   有人绕过界面直接调的时候，而那时解释「本站是一台没连上主站的从站」既没有用，
 *   也把部署细节说给了一个不该知道的人。
 * - `remote`（从站，有远端）→ 指路。
 * - 其它（本地可改）→ 通过。
 */
export async function guardLocalProfileWrite(): Promise<
  { ok: true } | { ok: false; result: ActionResult<never> }
> {
  const entry = await resolveProfileEdit();

  if (entry !== null && entry.kind === "local") return { ok: true };

  return {
    ok: false,
    result: fail(
      "FORBIDDEN",
      entry === null
        ? "此功能当前未启用。"
        : "你的资料由统一身份中心管理。请在身份中心修改。",
    ),
  };
}
