"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";

import { fail, ok, type ActionResult } from "@/lib/errors";
import { consumeRateLimit, rateLimitBucket } from "@/lib/identity/rate-limits";
import { grantUnlock } from "@/lib/security/essay-unlock";
import { passwordVersion, verifyEssayPassword } from "@/lib/security/essay-password";
import { ipBucketFromHeaders } from "@/lib/security/ip";
import { recordEvent } from "@/lib/services/security-events";
import {
  finishInlineUnlock,
  verifyEssayGate,
  type UnlockedEssayPayload,
  type VerifiedEssay,
} from "@/lib/data/essay-read";
import { findEssayGateSecret, loadUnlockedEssay } from "@/lib/services/essay-gate";

/**
 * 解一篇私密随笔的门。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它**刻意不做 `requireEditor`** —— 与蝴蝶锁那条同一条理由
 * ══════════════════════════════════════════════════════════════════════════
 * 这条路径的服务对象正是**没有登录的人**。要密码，就是因为它不认人只认那串字符。
 * 加一道登录，等于把「把这篇随笔分享给一个特定的人」这件事变成「先给他开个账号」。
 *
 * ⚠️ 代价说清楚：**它对外可达**。挡住滥用的是下面那道限流。
 *
 * ── 失败一律回同一句话 ──────────────────────────────────────────────────
 * 「这一篇不存在」「这一篇没有密码」「密码不对」三种情况返回**逐字相同**的文案。
 * 分开写的话，这个端点就成了一个探测器：拿一串地址去问，回「密码不对」的说明那里
 * 确实锁着一篇可以试的东西 —— 而「私密且没设密码」那一档的全部意义就是不承认自己
 * 存在（那种行在 SQL 层就被挡掉了，这里根本查不到）。
 */

/**
 * 每小时、每个网段的尝试次数。
 *
 * 10 次与蝴蝶锁那条取同一个数，但理由不同：那条挡的是脚本噪音（2^80 的空间里十次
 * 与一次没差别），这条挡的是**真的在猜** —— 一篇随笔的密码不会很长，所以「慢慢试」
 * 在这里是个现实的攻击，限流是主要防线之一（另一条是密码哈希外面那层封存）。
 */
const UNLOCK_ATTEMPTS_PER_HOUR = 10;

async function authenticateEssay(
  formData: FormData,
): Promise<ActionResult<VerifiedEssay>> {
  const rawSlug = formData.get("slug");
  const slug = typeof rawSlug === "string" ? rawSlug.trim() : "";
  const password = formData.get("password");

  const requestHeaders = await headers();
  const ipBucket =
    ipBucketFromHeaders(
      requestHeaders.get("x-forwarded-for"),
      requestHeaders.get("x-real-ip"),
    ) ?? "unknown";

  const verdict = await consumeRateLimit({
    bucketKey: rateLimitBucket("essay.unlock", "ip", ipBucket),
    limit: UNLOCK_ATTEMPTS_PER_HOUR,
    windowMs: 60 * 60 * 1000,
  });

  if (!verdict.allowed) {
    void recordEvent({
      type: "rate.limited",
      ipBucket,
      feature: "essays",
      metadata: { action: "essayUnlock" },
    });

    return fail("RATE_LIMITED", "尝试过于频繁，请稍后再试。");
  }

  if (!slug || typeof password !== "string" || !password) {
    return fail("VALIDATION", "请输入密码。");
  }

  return verifyEssayGate(
    slug,
    password,
    await findEssayGateSecret(slug),
    verifyEssayPassword,
    passwordVersion,
  );
}

export async function unlockEssayAction(formData: FormData): Promise<ActionResult> {
  const result = await authenticateEssay(formData);
  if (!result.ok) return result;
  const { id, slug, version } = result.data;
  await grantUnlock(id, version);
  revalidatePath(`/essays/${slug}`);
  return ok();
}

export async function requestEssayUnlock(
  input: { with: FormData },
): Promise<ActionResult<UnlockedEssayPayload>> {
  if (!(input?.with instanceof FormData)) return fail("VALIDATION", "请输入密码。");
  return finishInlineUnlock(
    await authenticateEssay(input.with),
    loadUnlockedEssay,
    grantUnlock,
  );
}

/**
 * 供 `useActionState` 绑定的服务端表单入口。
 *
 * 表单必须直接绑定服务端 action：hydration 完成前或脚本不可用时，浏览器也会
 * 走 POST 而不是原生 GET，密码不会进入地址栏与访问日志。
 */
export async function submitEssayUnlock(
  input: { for: string },
  _previous: ActionResult<UnlockedEssayPayload> | null,
  formData: FormData,
): Promise<ActionResult<UnlockedEssayPayload>> {
  try {
    if (typeof input?.for !== "string" || !(formData instanceof FormData)) {
      return fail("VALIDATION", "请输入密码。");
    }
    formData.set("slug", input.for);
    return await requestEssayUnlock({ with: formData });
  } catch {
    return fail("UNKNOWN", "验证失败，请稍后重试");
  }
}
