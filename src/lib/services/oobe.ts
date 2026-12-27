import "server-only";

import { eq } from "drizzle-orm";

import { db } from "@/lib/db";
import { siteSettings } from "@/lib/db/schema";
import { OOBE_STEP_COUNT } from "@/lib/oobe/steps";

/*
  初始化向导的**进度暂存**。

  ══════════════════════════════════════════════════════════════════════════
  为什么要落库，而不是留在客户端 state
  ══════════════════════════════════════════════════════════════════════════
  站主 2026-09-13 要求「OOBE 要能做到节点暂存进度」。这条要求的实际用途有三个，
  而且每一个都是真实场景：

    1. **第 7 步（数据库）会把用户赶出浏览器** —— 那一步给出的是一份要填进
       `.env` 的配置，填完必须重启容器。不暂存的话，他回来时从第 1 步重来。
    2. 中途刷新、关掉标签页、换一台机器继续。
    3. 第 10 步建出管理员之后，后面的步骤靠它的会话 —— 但会话会过期。

  所以它存在 `site_settings` 里（跟着数据库走），而不是 cookie 或 localStorage。

  ══════════════════════════════════════════════════════════════════════════
  ⚠️ 它为什么不走 `upsertSetting()`
  ══════════════════════════════════════════════════════════════════════════
  那个函数要求该键在设置注册表（`lib/settings/registry.ts`）里有 descriptor ——
  它会把 category / description / exposure 一起带过去。而这一项**不是站长可配的
  设置**，它是向导自己的状态。

  所以这里照 `services/setup.ts` 的 `markInitialized()` 那个形状写：直接
  `insert ... onConflictDoUpdate`。**那一套已经被 OOBE 在用**（`system.initialized`
  与 `system.activationStatus` 就是这么写的），这里保持一致。

  ══════════════════════════════════════════════════════════════════════════
  ⚠️ 读的时候必须**校验**，不能信库里那个值
  ══════════════════════════════════════════════════════════════════════════
  它是一个可以被手工改、被旧版本写坏、被半途中断的写入留下残缺的值。
  而它直接决定「向导渲染第几步」—— 一个 `step: 99` 会让向导渲染出一片空白，
  而那种故障看起来像「页面坏了」，没人会想到是数据库里一个数字的事。

  所以下面 `normalize()` 把任何不认识的值收回到合法范围。
*/

/** 进度所在的设置键。`system.` 前缀那一族是内部状态，不出现在设置页上。 */
export const OOBE_PROGRESS_KEY = "system.oobe.progress";

export type OobeProgress = {
  /** 当前停在第几步（**1 起**，理由见 `lib/oobe/steps.ts` 的 `stepAt`）。 */
  step: number;
  /**
   * 走到过的最远那一步。
   *
   * ⚠️ **锁只认它。** 用户退回去看了一眼前面几步，不该把他已经建立的锁解开 ——
   * 那是「别重复创建核心数据」这条规则的要点。所以每次前进都要把它抬高，
   * 而退回**只改 `step`**。
   */
  furthest: number;
};

/** 全新站点的起点。 */
export const INITIAL_OOBE_PROGRESS: OobeProgress = { step: 1, furthest: 1 };

/**
 * 把一个来路不明的值收成合法的进度。
 *
 * 两条判据：整数、落在 `1..总步数`。不满足的一律当没写过 ——
 * 从第 1 步重来，比从第 99 步渲染一片空白好得多。
 */
function normalize(raw: unknown): OobeProgress {
  if (typeof raw !== "object" || raw === null) return INITIAL_OOBE_PROGRESS;

  const candidate = raw as { step?: unknown; furthest?: unknown };

  const clamp = (value: unknown, fallback: number): number => {
    if (typeof value !== "number" || !Number.isInteger(value)) return fallback;
    if (value < 1) return 1;
    if (value > OOBE_STEP_COUNT) return OOBE_STEP_COUNT;
    return value;
  };

  const step = clamp(candidate.step, INITIAL_OOBE_PROGRESS.step);
  const furthest = clamp(candidate.furthest, step);

  /*
    ⚠️ `furthest` 不可能小于 `step` —— 停在某一步就意味着最多走到过那一步。
    收一下，免得一个手工改坏的行让 `lockBeforeFor` 算出一个比当前步还靠前的锁，
    于是「退回到未来」这种事在类型上成立。
  */
  return { step, furthest: Math.max(step, furthest) };
}

/** 当前进度。没写过、或写坏了，都返回起点。 */
export async function getOobeProgress(): Promise<OobeProgress> {
  const [row] = await db
    .select({ value: siteSettings.value })
    .from(siteSettings)
    .where(eq(siteSettings.key, OOBE_PROGRESS_KEY))
    .limit(1);

  return normalize(row?.value);
}

/**
 * 记下进度。
 *
 * ⚠️ **`furthest` 只会变大**，由这个函数保证 —— 调用方传什么都不会把它降低。
 * 让调用方自己记得「传 `max(旧, 新)`」的话，只要漏一处，那一条路径上的锁就失效了，
 * 而症状是「某些情况下能退回去重复建管理员」。
 */
export async function saveOobeProgress(step: number): Promise<OobeProgress> {
  const previous = await getOobeProgress();

  const current = normalize({ step, furthest: step }).step;

  /*
    ⚠️ 只抬高、不降低 —— 这一句就是「锁不可逆」的实现。
    退回上一步时 `current` 变小，而 `furthest` 不动，于是那几把锁还在。
  */
  const value: OobeProgress = {
    step: current,
    furthest: Math.max(previous.furthest, current),
  };

  await db
    .insert(siteSettings)
    .values({
      key: OOBE_PROGRESS_KEY,
      value,
      category: "developer",
      description:
        "初始化向导的进度。由 /oobe 写入，站点完成初始化后一般不再变动。",
      // 内部状态：公开页面不需要知道，也不会送到浏览器。
      exposure: "system",
    })
    .onConflictDoUpdate({
      target: siteSettings.key,
      set: { value, updatedAt: new Date() },
    });

  return value;
}
