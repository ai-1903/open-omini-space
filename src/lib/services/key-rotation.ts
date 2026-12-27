import "server-only";

import {
  listGenerations,
  removeGeneration,
  rotateKey,
} from "@/lib/keyring";
import { fail, ok, type ActionResult } from "@/lib/errors";
import { recordEvent } from "@/lib/services/security-events";
import {
  countProtectedByKeyId,
  reencryptProtectedToCurrent,
} from "@/lib/services/settings-encryption";

/**
 * 数据钥匙轮换 —— **清点、重写、退役**。
 *
 * 设计依据：`docs/butterfly-lock.md` §5.1。判据是它那一句原话：
 *
 *   > **旧钥还能解开任何东西，这把锁就没换。**
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么「清点」要跨两个文件、而不能一个大查询
 * ══════════════════════════════════════════════════════════════════════════
 *
 * 受保护的值散在**两张表**里：
 *
 *   · `site_settings.value`                          —— 设置域
 *   · `identity_interkeys.secret_encrypted`          —— 身份域
 *   · `identity_totp_credentials.secret_encrypted`   —— 身份域
 *
 * 而 `identity_*` 的表名**只许出现在 `lib/identity/` 下**（站主定的边界，
 * 由 `pnpm check:identity` 强制）。所以这里**一行 SQL 都没有**：
 * 它只是把两个域各自的答案加在一起。⚠️ 底下那两条 import 是这条约束的直接后果，
 * 不是「顺手分层」。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 轮换**不动数据**
 * ══════════════════════════════════════════════════════════════════════════
 *
 * `rotateKey` 只是「新增一代、把旧的标 `retired`」—— 库里的密文一个字节没变，
 * 因为它们自带 `keyId`（`enc:v2:data:N:`），读到老值时自己去取老钥匙。
 *
 * 所以轮换本身是 **O(1)** 的，「还有几个值挂在旧钥匙上」是**之后**才需要处理的事，
 * 而且**不处理也不影响站点运行** —— 只是那几代钥匙不能删。
 * 这个分工是刻意的：轮换必须是一次瞬间的操作，而重写可以是「有空再点」。
 */

/** 轮换管的是哪把钥匙。今天只有数据钥匙会轮换。 */
const DATA_NAME = "data";

/* -------------------------------------------------------------------------- */
/* 清点                                                                        */
/* -------------------------------------------------------------------------- */

export type GenerationUsage = {
  keyId: string;
  generation: number;
  /** 新写入现在用它。**
   *
   * ⚠️ 退役（`retired`）**不等于**这一代可以删 —— 见 `valueCount`。 */
  active: boolean;
  /** 此刻还有几个值挂在这一代上。**0 才是「这一代退休完了」。** */
  valueCount: number;
};

export type RotationStatus = {
  /** 当前在用的那一代。 */
  current: string;
  currentGeneration: number;
  /** 从旧到新，含退役的。 */
  generations: GenerationUsage[];
  /**
   * 挂在**非当前代**上的值总数。
   *
   * ⚠️ 它 > 0 时**不应删除任何一代钥匙** —— 那些值还得靠它们解。
   * 它是那一页上「还有 N 个值在用旧钥匙」那个数字。
   */
  staleCount: number;
  /** 库里所有受保护的值的总数（两个域相加）。 */
  totalSealed: number;
};

/**
 * 把所有受保护域的清点加起来。键是 `keyId`。
 *
 * 四个域由 `PROTECTED_FIELDS` 注册表枚举：设置、身份、存储目标、私密随笔。
 * 此前此处手工列了两个域，另外两个域的密文既不在计数里、也不在重写里 ——
 * 后果是旧代钥匙永远删不掉。加域时只改注册表。
 *
 * `rows` 是可选的设置行 —— 与 `getProtectionState` 同一个理由：蝴蝶锁那一页
 * **已经**把整张设置表读出来了，再读一遍是白花一次查询。传进来就用它的。
 */
async function countAllSealedByKeyId(
  rows?: readonly { value: unknown }[],
): Promise<Map<string, number>> {
  return countProtectedByKeyId(rows);
}

/**
 * 现在这一把钥匙是什么光景。
 *
 * ⚠️ **它不抛错。** 一个显示不出自己状态的状态页是最没用的东西 ——
 * 与 `getProtectionState` 同一个判据。所以「还没建过钥匙」这种情形
 * 由调用方从 `generations` 为空看出来，而不是靠一个异常。
 */
export async function getRotationStatus(
  name: string = DATA_NAME,
  rows?: readonly { value: unknown }[],
): Promise<RotationStatus> {
  const [generations, counts] = await Promise.all([
    listGenerations(name),
    countAllSealedByKeyId(rows),
  ]);

  const current = generations.find((entry) => entry.active) ?? null;

  const usages: GenerationUsage[] = generations.map((entry) => ({
    keyId: entry.keyId,
    generation: entry.generation,
    active: entry.active,
    valueCount: counts.get(entry.keyId) ?? 0,
  }));

  const totalSealed = [...counts.values()].reduce((sum, n) => sum + n, 0);

  return {
    current: current?.keyId ?? "",
    currentGeneration: current?.generation ?? 0,
    generations: usages,
    staleCount: totalSealed - (current ? (counts.get(current.keyId) ?? 0) : 0),
    totalSealed,
  };
}

/* -------------------------------------------------------------------------- */
/* 换一代                                                                      */
/* -------------------------------------------------------------------------- */

/**
 * 换到下一代数据钥匙。**库里的值一个字节都不动。**
 *
 * ⚠️ 换完之后**老那一代的行仍然在库里**（`status` 变成 `retired`）。
 * 那是刻意的：此刻多半还有值挂在它上面。删它要走 `removeGenerationIfEmpty`，
 * 而那个函数会先看计数。
 */
export async function rotateDataKey(): Promise<ActionResult<RotationStatus>> {
  const before = await getRotationStatus();

  if (before.current === "") {
    return fail(
      "VALIDATION",
      "这一站还没有数据钥匙。先用一次（保存一个密钥值、或开一次高级数据保护）再轮换。",
    );
  }

  try {
    await rotateKey(DATA_NAME);
  } catch (error) {
    /*
      ⚠️ 用 `UNKNOWN` 而不是编一个新码。`rotateKey` 抛的那两句话本身就把原因
      说清楚了（「没有钥匙」/「取不到材料」），而它们对站长要做的事不一样 ——
      所以原样透传那句话，而不是套一句「轮换失败」。
    */
    return fail("UNKNOWN", error instanceof Error ? error.message : "轮换失败。");
  }

  void recordEvent({
    type: "identity.dataKeyRotated",
    feature: "settings.encryption",
    metadata: { name: DATA_NAME, from: before.current },
  });

  return ok(await getRotationStatus());
}

/* -------------------------------------------------------------------------- */
/* 重写                                                                        */
/* -------------------------------------------------------------------------- */

/**
 * 把还挂在旧钥匙上的值逐个改写到当前那一代。
 *
 * ⚠️ **幂等、可重跑。** 判据是「这个值的 `keyId` 是不是当前那一代」，
 * 而不是「我处理过没有」—— 所以再点一次的结果是「全部跳过」，
 * 而中途失败之后重跑会接着来，不需要记任何进度。
 *
 * ⚠️ **它是轮换的第二步，不是第一步。** 先 `rotateDataKey` 换出新一代，
 * 这里才有「当前那一代」可写。没换就点它，结果是「全部跳过、0 个重写」——
 * 那是对的，不是错误。
 *
 * ⚠️ 一部分值今天**无法**被重写：那一行解不开（主密钥换过、或者数据坏了）。
 * 那种情况下这个函数**会抛**，而已经改好的那些保持改好的样子 ——
 * 于是「还剩几个」这个数字会**变小**，再点一次未必能再小。
 * 📌 剩下的一直不归零，说明有一代钥匙是真的取不回来了，那时该做的是**体检**
 * （见 `docs/butterfly-lock.md` §5.3 第 1 步），不是继续点。
 */
export async function reencryptAllToCurrent(): Promise<
  ActionResult<{ rewritten: number; alreadyCurrent: number; status: RotationStatus }>
> {
  const status = await getRotationStatus();

  if (status.current === "") {
    return fail("VALIDATION", "这一站还没有数据钥匙，没有「当前那一代」可写。");
  }

  const result = await reencryptProtectedToCurrent(status.current);

  const rewritten = result.rewritten;

  if (rewritten > 0) {
    void recordEvent({
      type: "identity.dataValuesReencrypted",
      feature: "settings.encryption",
      metadata: { name: DATA_NAME, to: status.current, rewritten },
    });
  }

  return ok({
    rewritten,
    alreadyCurrent: result.alreadyCurrent,
    status: await getRotationStatus(),
  });
}

/* -------------------------------------------------------------------------- */
/* 真删                                                                        */
/* -------------------------------------------------------------------------- */

/**
 * 删掉某一代 —— **但只在它已经没有任何值挂着的时候**。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 它是这个功能里**唯一会丢东西**的一步
 * ══════════════════════════════════════════════════════════════════════════
 *
 * 设计文档里那句判据就是冲它来的：
 *
 *   > **不删就退役 = 没退役。** 老钥匙还躺在库里，那就还是一把能开的钥匙。
 *   > **旧钥还能解开任何东西，这把锁就没换。**
 *
 * 两句话合起来是这个函数存在的全部理由：**退役只是标记，删除才是那件事本身**；
 * 而删除必须有闸 —— 删早了，用那一代加密的值**永久打不开，而且不报错**。
 *
 * ⚠️ 所以计数是**在这里现算的**，不是让界面传一个它以为的数字进来。
 * 界面上的数字可能已经过期（另一个标签页刚重写了一批），而这一步不能靠它。
 */
export async function removeGenerationIfEmpty(
  generation: number,
  name: string = DATA_NAME,
): Promise<ActionResult<{ deleted: number; status: RotationStatus }>> {
  const status = await getRotationStatus(name);

  const target = status.generations.find(
    (entry) => entry.generation === generation,
  );

  if (!target) {
    return fail("NOT_FOUND", `「${name}:${generation}」不在密钥环里。`);
  }

  if (target.active) {
    return fail(
      "VALIDATION",
      `「${target.keyId}」是当前在用的那一代，不能删。先轮换到下一代。`,
    );
  }

  if (target.valueCount > 0) {
    /*
      ⚠️ 这句话要说清**两件事**：还有几个、以及该去点哪个按钮。
      只说「还有值没搬完」，站长会以为自己看错了（界面上那一栏明明是退役的）。
    */
    return fail(
      "VALIDATION",
      `「${target.keyId}」上还挂着 ${target.valueCount} 个值。` +
        "删除后数据将永久无法打开。请先执行「重新加密尚未迁移的值」。",
    );
  }

  const deleted = await removeGeneration(name, generation);

  void recordEvent({
    type: "identity.dataKeyGenerationRemoved",
    feature: "settings.encryption",
    metadata: { name, keyId: target.keyId, deleted },
  });

  return ok({ deleted, status: await getRotationStatus(name) });
}
