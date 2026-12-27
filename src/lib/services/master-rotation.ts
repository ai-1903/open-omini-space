import "server-only";

import {
  auditKeyring,
  dropMasterGeneration,
  masterVersionsInUse,
  rewrapToNewMaster,
  type KeyringAudit,
} from "@/lib/keyring";
import {
  describeSystemKey,
  fingerprintOfMaterial,
  generateSystemKey,
} from "@/lib/identity/system-key";
import { fail, ok, type ActionResult } from "@/lib/errors";
import { recordEvent } from "@/lib/services/security-events";

/**
 * 主密钥（SYSTEM_KEY）轮换 —— **应急路径，正常不跑**。
 *
 * 设计依据：`docs/butterfly-lock.md` §5.3。判据与数据钥匙那边同一句：
 *
 *   > **旧钥还能解开任何东西，这把锁就没换。**
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它为什么是一个脚本，而不是一个后台按钮
 * ══════════════════════════════════════════════════════════════════════════
 *
 * 因为**第 3 步（改 `.env`）与第 4 步（重启）在主机上，不在浏览器里**。
 * 界面上放一个「开始轮换」的按钮，点了之后站长拿到的是一串密钥，然后他还是要
 * 去主机上改文件、重启 —— 而**中间那段时间库里是两种包法并存的**，
 * 页面上没有任何东西能表达那个状态。
 *
 * ⚠️ 所以这里只做**服务层**，入口是 `scripts/rotate-master-key.ts`
 * （`pnpm master:rotate` / `pnpm master:rotate --finish`）。与 `mfa:reset`
 * 同一个判断：**动作的另一半本来就在主机上，那界面就该在那儿。**
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 顺序不能反 —— 理由在 `lib/keyring/index.ts` 那一段
 * ══════════════════════════════════════════════════════════════════════════
 *
 *   1. 体检          —— 有解不开的就**停下**（轮换会把「暂时读不出来」变成「永远读不出来」）
 *   2. 重包并存      —— 用新主密钥各包一份，**只新增、不删**
 *   3. 改 .env + 重启 —— 由站长在主机上做
 *   4. 删掉旧的       —— **显式**一步，做完轮换才成立
 *
 * 第 2 步「只新增」是**回滚**的全部依据：`.env` 写错了、重启起不来，改回去就是。
 */

/* -------------------------------------------------------------------------- */
/* 状态                                                                        */
/* -------------------------------------------------------------------------- */

export type MasterState = {
  /** `.env` 里那一把。没配是 `null`。 */
  current: { version: number; chars: number; fingerprint: string | null } | null;
  /**
   * 库里出现过的所有 `wrapped_by`（去重、已排序）。
   *
   * ⚠️ **多于一个就说明轮换进行到一半** —— 那不是一个错误状态，但它意味着
   * 「旧的还没删」，而删除是轮换的最后一步。
   */
  versions: string[];
  /** 体检结果。⚠️ `lostKeys` 非空时**不要往下走**。 */
  health: KeyringAudit;
};

/**
 * 现在主密钥是什么光景。
 *
 * ⚠️ **体检覆盖的是密钥环整张表，而这对主密钥轮换是充分的。**
 *
 * 主密钥只用来包密钥环里那些行（`kekFromSystemKey`），它**不直接加密任何数据**。
 * 所以「每一把钥匙都还拿得到」恰好就是这件事需要的全部健康判断。
 *
 * ⚠️ 判据是**按代号汇总的 `lostKeys`**，不是「每一行都开得了」——
 * 后者在轮换进行到一半时必然为假（新包的那几行进程打不开），
 * 于是 `--finish` 会被自己的体检永远挡住。理由写在 `lib/keyring/index.ts`
 * 的 `auditKeyring` 上，那是这一条被真实测试抓出来之后改的。
 *
 * 📌 而**数据钥匙**轮换要的体检更宽 —— 那边还要逐个试解 `site_settings` 与
 * `identity_*` 里的值（一把拿得到的钥匙也可能对应一批坏掉的密文）。
 * 那一个还没做，记在任务 #9 的描述里。
 */
export async function getMasterState(): Promise<MasterState> {
  const described = describeSystemKey();
  const [versions, health] = await Promise.all([
    masterVersionsInUse(),
    auditKeyring(),
  ]);

  return {
    current: described.configured
      ? {
          version: described.version ?? 0,
          chars: described.chars,
          fingerprint: described.fingerprint,
        }
      : null,
    versions,
    health,
  };
}

/* -------------------------------------------------------------------------- */
/* 第 1 + 2 步：体检 → 重包并存                                                 */
/* -------------------------------------------------------------------------- */

export type PreparedRotation = {
  /** ⚠️ **只返回一次** —— 它要写进 `.env`，服务端不留副本。 */
  newKey: string;
  version: number;
  rewrapped: number;
  skipped: number;
};

/**
 * 准备轮换：**体检 → 生成新主密钥 → 把密钥环重包一份（只新增）**。
 *
 * ⚠️ 这一步做完之后，**`.env` 还是旧的**，站点照旧正常运行 ——
 * 两条路都通（旧的解旧行、新的解新行）。这正是可回滚的地方。
 *
 * ⚠️ **体检不过就整个停下，一个字节都不写。** 设计文档原话：
 * 「有解不开的就停下 —— 轮换会把『暂时读不出来』变成『永远读不出来』」。
 * 一行现在只是「暂时读不出来」（例如高级保护下还没解锁），轮换之后它的**唯一**
 * 一份包法会被删掉，那就变成永久的了。
 */
export async function prepareMasterRotation(): Promise<
  ActionResult<PreparedRotation>
> {
  const state = await getMasterState();

  if (!state.current) {
    return fail(
      "VALIDATION",
      "SYSTEM_KEY 没配置。没有「旧的那一把」，也就谈不上轮换。",
    );
  }

  if (state.health.lostKeys.length > 0) {
    /*
      ⚠️ 把**哪几行**说出来，而不是只说「有 3 行坏了」。
      站长要做的事是「去把那几行弄明白」，而一个数字帮不上任何忙。
    */
    const detail = state.health.lostKeys
      .map((key) => `${key.keyId}（${key.rows.length} 行）`)
      .join("、");

    return fail(
      "VALIDATION",
      `体检没过，一个字节都没动：有 ${state.health.lostKeys.length} 把钥匙此刻一行都打不开。${detail}。` +
        "请先查明无法打开的原因（高级保护下未解锁？主密钥不匹配？），再执行轮换。",
    );
  }

  // 生成的是**下一代版本号**，而不是固定的 2 —— 第三次轮换要是还生成 v2，
  // 它会与第一次留下的行撞在同一个 `wrapped_by` 上，而删除是按它挑的。
  const version = state.current.version + 1;
  const newKey = generateSystemKey(version);

  // `generateSystemKey` 的产物一定带着前缀，所以这里必然解析得出来。
  const material = newKey.slice(newKey.indexOf(":") + 1);

  const { rewrapped, skipped } = await rewrapToNewMaster(material, version);

  void recordEvent({
    type: "identity.masterKeyRotated",
    feature: "settings.encryption",
    metadata: {
      from: `v${state.current.version}`,
      to: `v${version}`,
      rewrapped,
      /*
        ⚠️ 两个指纹记的都是**材料本身**，不是密钥 —— 公开它不泄露任何东西，
        而它是站长核对「我粘进 .env 的是不是这一串」的唯一办法
        （重启之后 `getMasterState().current.fingerprint` 应当等于 `toFingerprint`）。
      */
      fromFingerprint: state.current.fingerprint,
      toFingerprint: fingerprintOfMaterial(material),
    },
  });

  return ok({ newKey, version, rewrapped, skipped });
}

/* -------------------------------------------------------------------------- */
/* 第 4 步：删掉旧的                                                             */
/* -------------------------------------------------------------------------- */

/**
 * 删掉**上一代主密钥**包的那些行。⚠️ 轮换的最后一步，也是唯一会丢东西的一步。
 *
 * ⚠️ 调用它的前提是「`.env` 已经换成新的、而且重启过」。这个函数只能检查
 * 「新那一份包法在不在」—— 而**检查不了「那个进程是不是已经在用新密钥跑」**。
 * 所以它把版本号当参数**要**过来，而不是自己从 `.env` 猜：猜的话，
 * 忘了改 `.env` 的人会看到「旧的删掉了」而实际上站点再起不来。
 *
 * ⚠️ 下面那道「`.env` 里那一版必须已经**不是**要删的那一版」的检查，正是
 * 上面那句话的落点 —— 它挡不住「改了 .env 但没重启」，但那种情况下
 * 新的那一份包法是好的、进程重启后会用它，所以删旧的仍然是安全的。
 * 它挡住的是**「还没改 .env 就把旧的删了」**，那才是真正致命的：
 * 进程手上那把解不开任何新行。
 */
export async function dropPreviousMaster(
  version: number,
): Promise<ActionResult<{ deleted: number }>> {
  const state = await getMasterState();

  if (!state.current) {
    return fail("VALIDATION", "SYSTEM_KEY 没配置，看不出当前是哪一版。");
  }

  if (state.current.version === version) {
    return fail(
      "VALIDATION",
      `要删的是 v${version}，而 .env 里当前配的也是 v${version}。` +
        "说明新的主密钥尚未生效。先更换环境变量并重启，确认站点正常后再删除。",
    );
  }

  const target = `v${version}`;

  if (!state.versions.includes(target)) {
    return fail("NOT_FOUND", `密钥环里没有 ${target} 包的行。`);
  }

  try {
    const deleted = await dropMasterGeneration(version);

    void recordEvent({
      type: "identity.masterKeyGenerationDropped",
      feature: "settings.encryption",
      metadata: { version: target, deleted },
    });

    return ok({ deleted });
  } catch (error) {
    /*
      ⚠️ 原样透传那句话。它说的是「哪一行只剩这一份包法了」—— 那是站长
      唯一需要知道的事，而套一句「删除失败」会把它盖掉。
    */
    return fail(
      "VALIDATION",
      error instanceof Error ? error.message : "删除失败。",
    );
  }
}
