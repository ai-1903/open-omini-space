import "server-only";

import { headers } from "next/headers";
import { eq } from "drizzle-orm";

import { db } from "@/lib/db";
import { siteSettings } from "@/lib/db/schema";
import { hasAdmin } from "@/lib/services/users";

/**
 * 初始化（OOBE）状态的判定。
 *
 * 两个条件都要看，缺一不可：
 *
 * - `system.initialized` 配置项 —— 记录"初始化流程确实走完了"。
 * - 是否存在 admin 用户 —— 这是真正的凭据。只看配置项的话，管理员被删掉后
 *   系统会以为已经初始化完成，于是既进不了后台、也不会引导重新初始化，
 *   直接锁死。
 *
 * 反过来只看 admin 也不够：将来若增加"初始化时还要做别的事"（比如建默认
 * 分类），配置项才能表达"那些事也做完了"。
 */

export const INITIALIZED_KEY = "system.initialized";

/** 是否已经完成初始化。 */
export async function isInitialized(): Promise<boolean> {
  const [row] = await db
    .select({ value: siteSettings.value })
    .from(siteSettings)
    .where(eq(siteSettings.key, INITIALIZED_KEY))
    .limit(1);

  const flagSet = row?.value === true;

  // 配置项说了不算，还得真的有管理员。
  if (!flagSet) return false;

  return hasAdmin();
}

/**
 * 标记初始化完成。
 *
 * 幂等：重复调用不会报错，也不会覆盖已有记录。
 */
export async function markInitialized(): Promise<void> {
  await db
    .insert(siteSettings)
    .values({
      key: INITIALIZED_KEY,
      value: true,
      // 与 `lib/settings/registry.ts` 里该键的 descriptor 保持一致。那边刻意设了
      // `seed: false`：让种子脚本写入 `false` 在全新库上多余，在已初始化的库上
      // 更是错的（`onConflictDoNothing` 只挡得住第一次）。
      category: "developer",
      description: "是否已完成初始化流程。由 /oobe 写入，一般不需要手动修改。",
      // 内部状态，公开页面不需要知道，也不会送到浏览器。
      exposure: "system",
    })
    .onConflictDoUpdate({
      target: siteSettings.key,
      set: { value: true, updatedAt: new Date() },
    });
}

/** 授权状态的设置键。与 `lib/settings/registry.ts` 里那条 descriptor 的键一致。 */
export const ACTIVATION_KEY = "system.activationStatus";

/**
 * 把授权状态写为「已激活」（值为 1）。
 *
 * 由安装向导在初始化流程的最后调用一次，与 `markInitialized()` 并列。两者分开而不是
 * 合并成一个「初始化完成」的动作，是因为它们回答的是两个不同的问题：「这个站点装好
 * 了吗」与「这个站点的授权处于什么状态」。将来真出现需要授权才解锁的功能时，要改的是
 * 这个函数写入的值，而不是 `isInitialized` 的判据。
 *
 * 目前所有功能随程序一并提供，因此这个值在可预见的范围内恒为 1。它仍然是一次真实的
 * 写入而非界面上写死的一句话 —— 写死的状态没有地方可以变成别的值。
 *
 * 幂等：重复调用只是把 1 再写一遍。
 */
export async function activate(): Promise<void> {
  await db
    .insert(siteSettings)
    .values({
      key: ACTIVATION_KEY,
      value: 1,
      // 与注册表里那条 descriptor 保持一致。
      category: "general",
      description: "1 表示已激活。由安装向导在完成数据库初始化时写入。",
      // 内部状态，不送到浏览器。
      exposure: "system",
    })
    .onConflictDoUpdate({
      target: siteSettings.key,
      set: { value: 1, updatedAt: new Date() },
    });
}

/**
 * 从**当前请求**里认出这个站点被访问的地址。
 *
 * 用来看初始化向导上那个预填值 —— 站主要的是「自动识别，但用户发现不对也能改」。
 *
 * ── 为什么不能用 `resolveIssuer()` ────────────────────────────────────────
 * 那个函数是**反过来的**：它先读设置里的 `site.url`，读不到才退回请求 origin。
 * 而这里恰恰是要在设置**还没有**的时候给出一个值（OOBE 正是写它的那一步），
 * 拿它当来源的话会得到注册表里的默认值 —— 也就是这次要修掉的那个东西。
 *
 * ⚠️ **它只是一个默认值，不是一个结论。**
 * 反向代理后面 `Host` 可能是内网地址，`x-forwarded-proto` 也可能没设
 * （那样会按 `http` 猜）。所以那个输入框**必须可改** —— 见向导里那段注释。
 */
export async function detectSiteOrigin(): Promise<string> {
  const store = await headers();

  const host = store.get("host");
  if (!host) return "";

  const forwarded = store.get("x-forwarded-proto")?.split(",")[0]?.trim();
  const protocol = forwarded === "https" ? "https" : "http";

  return `${protocol}://${host}`;
}

/** 站点地址的设置键。与 `lib/settings/registry.ts` 里那条 descriptor 的键一致。 */
export const SITE_URL_KEY = "site.url";

/** 与注册表里那条 `constraints.maxLength` 同一个数。 */
const SITE_URL_MAX_LENGTH = 200;

/**
 * 把用户填的站点地址规范化；不合法返回 `null`。
 *
 * ⚠️ **这里判一次，`initializeAction` 那边也判一次**（好给用户一句人话）。
 * 不是重复：这个函数也可能被别的调用点用，而「一个不合法的站点地址进了库」
 * 的后果要到很久以后才看得见 —— 它会让身份中心的回调和规范链接指向一个
 * 不存在的地址，而那时没人会想到是初始化那一步写坏的。
 *
 * 规范化的两件事：去掉首尾空白、去掉末尾斜杠（`resolveIssuer` 也是这么干的，
 * 不统一的话同一个地址会有两种写法，而 `iss` 的逐字校验会因此失败）。
 */
export function normalizeSiteUrl(raw: unknown): string | null {
  if (typeof raw !== "string") return null;

  const trimmed = raw.trim().replace(/\/+$/, "");
  if (trimmed.length === 0 || trimmed.length > SITE_URL_MAX_LENGTH) return null;

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    return trimmed;
  } catch {
    return null;
  }
}

/**
 * 写入站点地址。由初始化向导在创建管理员那一步调用。
 *
 * ══════════════════════════════════════════════════════════════════════════
 * ⚠️ 在此之前，**这个键从来没有被写过**
 * ══════════════════════════════════════════════════════════════════════════
 * 2026-09-13 查出来的：OOBE / `lib/setup/` / `lib/actions/` 里一处都没写过
 * `site.url`，所以它永远停在注册表那条 `default` 上 —— 而那个默认值是
 * `http://localhost:5500`，**正式测试栈的端口**。
 *
 * 后果不是「显示得不对」，是**一台跑在 6600 的开发栈，它的对外地址指向另一个
 * 栈**，而统一身份中心的自调用会照那个地址把浏览器送过去 ——
 * 那串「连不上统一身份中心」就是这么来的，且报错完全指不到真正的原因。
 *
 * 幂等：重复调用覆盖为新值。这与 `markInitialized` 的 `onConflictDoUpdate`
 * 同一条形状 —— 站点地址是**可以改的**（换域名、上反代），不像「初始化完了」
 * 那样只该发生一次。
 */
export async function setSiteUrl(url: string): Promise<void> {
  await db
    .insert(siteSettings)
    .values({
      key: SITE_URL_KEY,
      value: url,
      // 与注册表里那条 descriptor 保持一致（group 是 `general`）。
      category: "general",
      description:
        "站点的对外完整地址，须以 http:// 或 https:// 开头。用于生成规范链接与社交预览地址。",
      // 公开：前台要拿它生成规范链接，身份中心要拿它当 issuer。
      exposure: "public",
    })
    .onConflictDoUpdate({
      target: siteSettings.key,
      set: { value: url, updatedAt: new Date() },
    });
}

/**
 * 检查数据库连接是否可用。
 *
 * OOBE 第一步就是确认这件事 —— 如果连不上，后面的建表、建管理员都无从谈起，
 * 早点失败并给出明确原因，比让用户在后续步骤里遇到一堆莫名其妙的错误要好。
 */
export async function checkDatabase(): Promise<
  { ok: true } | { ok: false; message: string }
> {
  try {
    await db.select({ id: siteSettings.id }).from(siteSettings).limit(1);
    return { ok: true };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);

    // 表不存在说明迁移没跑，这是最常见的情况，直接说清楚怎么做。
    if (message.includes("does not exist")) {
      return {
        ok: false,
        message:
          "数据库已连接，但数据表尚未创建。需先执行数据库迁移。",
      };
    }

    return { ok: false, message: `无法连接数据库：${message}` };
  }
}
