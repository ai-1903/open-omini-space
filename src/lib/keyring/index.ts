import "server-only";

import { readSystemKey } from "@/lib/identity/system-key";
import {
  generateKeyMaterial,
  generateRecoveryKey,
  isWellFormedRecoveryKey,
  kekFromRecoveryKey,
  kekFromSystemKey,
  kekFromSystemKeyMaterial,
} from "./keys";
import { openData, readKeyId, sealData } from "./seal";
import { open, seal } from "./seal";
import {
  deleteEntriesByWrapKind,
  deleteEntry,
  findActiveEntry,
  findEntriesByKeyId,
  insertEntry,
  listAllEntries,
  listEntries,
  retireEntry,
  type KeyringEntry,
} from "./store";

/** 上面那些原语的判据，原样转发 —— 调用方只认「密钥环」这一个入口。 */
export { looksSealedData, looksLegacySealed } from "./seal";

/**
 * 密钥环 —— 「本身密钥」的取用口。
 *
 * 设计全文见 `docs/butterfly-lock.md`。这里只说三件**读代码时最容易搞错**的事。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  一、一把钥匙可以有**多行**，而挑哪一行是解密逻辑的事
 * ══════════════════════════════════════════════════════════════════════════
 *
 * `data:3` 完全可能同时躺着两行：`system` 包的与 `recovery` 包的，
 * 或者 `v1`（上一代主密钥）包的与 `v2` 包的。那不是脏数据，是**两种合法状态**
 * （保护级别切换期间、主密钥轮换期间）在数据上的样子。
 *
 * 所以 `resolve()` **逐行试**：手上有什么钥匙，就用它去开；开得开就用那一把。
 * 试不通不是错误 —— 那是「这一行不是给我手上的钥匙准备的」。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  二、解锁状态在**进程的内存**里，不在库里
 * ══════════════════════════════════════════════════════════════════════════
 *
 * 高级保护下 `data` 钥匙只被恢复密钥包着，服务端启动时打不开。站长在后台输一次
 * 恢复密钥，**解出来的钥匙放进这个进程的内存** —— 于是：
 *
 *   • 重启一次就要再输一次（内存没了）；
 *   • 多副本 / 开发栈与正式栈**各自要解一次**（各是各的进程）。
 *
 * ⚠️ 这是「钥匙不在机器上」的必然代价，**不是实现偷懒**。要是为了让重启自动恢复
 * 而把解开的钥匙写进库或写进 `.env`，那「高级保护」四个字就没有任何意义了。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  三、它是**懒建**的：第一次真正要用的时候才建第一代
 * ══════════════════════════════════════════════════════════════════════════
 *
 * 一个从没用过身份中心、也没开过蝴蝶锁的站点，`keyring_entries` 是**空的** ——
 * 那是对的，不该在启动时凭白生成钥匙。第一代在第一次 `ensure()` 时建出来。
 */

/* -------------------------------------------------------------------------- */
/* 进程内的解锁缓存                                                            */
/* -------------------------------------------------------------------------- */

/**
 * 进程内的解锁状态。**它必须挂在 `globalThis` 上，不能是普通的模块作用域变量。**
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 为什么 —— 这是 2026-09-12 在开发栈上真撞出来的一次
 * ══════════════════════════════════════════════════════════════════════════
 *
 * 症状：在解锁页输对了那串值，页面提示解锁成功，**然后后台又把你送回了那一页** ——
 * 刷新也一样。而库里能查到那次解锁真的成功了（解锁地址已经被轮换掉了）。
 *
 * 根因：**Next 的开发服务器给每个路由入口各自一份模块实例**（生产构建是把服务端
 * 打成一个共享运行时，所以只有 dev 这样）。于是：
 *
 *   · Server Action 那一份模块里的 `unlocked` 被填上了 —— 它写库、它成功；
 *   · **渲染页面的是另一份**，那份的 `unlocked` 还是空的 → `lockState()` 说「锁着」
 *     → 后台布局又把请求 307 回解锁页。
 *
 * 一句话：**「解锁成功」这件事发生在了一个渲染时看不见的地方。**
 *
 * ⚠️ 这一族坑这个项目已经踩过一次 —— `lib/db/client.ts` 的连接池当年也是
 * 「dev 里各入口各一份模块，缓存永远不命中」，修法同样是 `globalThis` 兜住
 * （见 `co-work.md` 坑 1）。**判据是「这份状态是不是必须跨入口共享」，而不是
 * 「它在不在模块作用域」。**
 *
 * ⚠️ 挂在 `globalThis` 上**仍然是按进程的** —— 它不会落库、不会跨进程、重启即失。
 * 「高级保护下重启要人工解锁」这条语义一点没变。
 */
type KeyringMemory = {
  /** `keyId` → 已解开的钥匙材料。 */
  unlocked: Map<string, Buffer>;
  /**
   * 解锁时从恢复密钥派生出来的那把 KEK。
   *
   * ⚠️ 它解的是 `recovery` 那些行。解锁只解**当前那一代**（`data:N`），
   * 而库里可能还有**更早的几代**仍然被老数据用着 —— 读到那些值时，
   * `resolve()` 得能再解一次。没有它的话，解锁之后**只有当前那一代读得出来**，
   * 而老数据会以「取不到钥匙」告终 —— 那看起来像数据坏了，其实是少记了一把 KEK。
   */
  recoveryKek: Buffer | null;
};

function memory(): KeyringMemory {
  const host = globalThis as unknown as {
    __iceryaKeyringMemory?: KeyringMemory;
  };

  host.__iceryaKeyringMemory ??= { unlocked: new Map(), recoveryKek: null };

  return host.__iceryaKeyringMemory;
}

/** 探针用：把缓存清空，模拟「刚重启」。 */
export function forgetUnlockedKeys(): void {
  memory().unlocked.clear();
}

/** 当前手上已经解开了哪些钥匙。给状态页显示用。 */
export function unlockedKeyIds(): string[] {
  return [...memory().unlocked.keys()];
}

/* -------------------------------------------------------------------------- */
/* 解析                                                                        */
/* -------------------------------------------------------------------------- */

/** 这一行被谁包着 —— 我们要拿对应的那把 KEK 去试。 */
function kekFor(entry: KeyringEntry): Buffer | null {
  if (entry.wrapKind === "system") {
    try {
      return kekFromSystemKey();
    } catch {
      /*
        SYSTEM_KEY 没配。返回 `null` 而不是抛：这个函数是**试解循环**里的一步，
        而「这一行开不了」在循环里是正常结果。没配主密钥时所有 `system` 行都开不了，
        于是循环走完、由上层给出「锁定」这个结论。
      */
      return null;
    }
  }

  /*
    `recovery` 行要站长的恢复密钥。启动时没有 —— 但**解锁之后就有了**，
    所以这里要认 `recoveryKek`。少了这一句，解锁之后只有当前那一代读得出来，
    而更早几代（老数据仍在用的）会以「取不到钥匙」告终。
  */
  return memory().recoveryKek;
}

/**
 * 按 `keyId` 取钥匙。取不到**抛**（上层据此判定「锁定」）。
 */
export async function resolve(keyId: string): Promise<Buffer> {
  const cache = memory();
  const cached = cache.unlocked.get(keyId);
  if (cached) return cached;

  for (const entry of await findEntriesByKeyId(keyId)) {
    const kek = kekFor(entry);
    if (!kek) continue;

    try {
      const material = open(entry.wrapped, kek);
      cache.unlocked.set(keyId, material);
      return material;
    } catch {
      /*
        ⚠️ 这一行**认证失败** —— 可能是主密钥换过了，也可能是这一行被改坏了。
        继续试下一行，而不是当场抛：多代并存时，「这一行解不开、下一行解得开」
        正是轮换期间**正常**的样子。
      */
      continue;
    }
  }

  throw new Error(
    `取不到钥匙「${keyId}」。要么本站处于锁定状态，要么它被当前的主密钥包着而主密钥已换。`,
  );
}

/** 同上，但解不开时返回 `null` 而不是抛。给「判断锁没锁」这种地方用。 */
export async function tryResolve(keyId: string): Promise<Buffer | null> {
  try {
    return await resolve(keyId);
  } catch {
    return null;
  }
}

/* -------------------------------------------------------------------------- */
/* 建第一代                                                                    */
/* -------------------------------------------------------------------------- */

/** 包 `system` 那一份时记的「是哪一代主密钥包的」。主密钥轮换靠它分辨。 */
function currentMasterVersion(): string {
  return `v${readSystemKey()?.version ?? 1}`;
}

/**
 * 当前该用哪一代钥匙。没有就**建第一代**。
 *
 * ⚠️ **并发安全靠唯一索引 + `onConflictDoNothing`**，不靠先查后写：
 * 一个全新站点上两个请求同时到达时，两边都会看到「没有」，于是都想建 ——
 * 而数据库只让一个成功。输的那个再去读赢家那一行，两边拿到**同一把**钥匙。
 *
 * 要是写成「先查、没有就插」，两个请求会各插一行**不同的**钥匙，而
 * `status` 都是 `active` —— 于是「哪一把才是当前的」没有答案，加密用一个、
 * 解密找另一个。那种故障要等到有人读一个刚写的值才会出现，而且看起来像「数据坏了」。
 */
export async function ensure(name: string): Promise<string> {
  const existing = await findActiveEntry(name);
  if (existing) return existing.keyId;

  const material = generateKeyMaterial();
  const keyId = `${name}:1`;

  const ok = await insertEntry({
    name,
    generation: 1,
    keyId,
    wrapped: seal(material, kekFromSystemKey()),
    wrapKind: "system",
    wrappedBy: currentMasterVersion(),
  });

  if (ok) {
    memory().unlocked.set(keyId, material);
    return keyId;
  }

  // 输给了并发的那个请求 —— 读它建的那一行。
  const winner = await findActiveEntry(name);

  if (!winner) {
    throw new Error(`建「${name}」的第一代钥匙没成功，也读不到别人建的那一行。`);
  }

  return winner.keyId;
}

/* -------------------------------------------------------------------------- */
/* 加解密                                                                      */
/* -------------------------------------------------------------------------- */

/**
 * 用 `name` 当前那一代钥匙加密一个值，返回带 `keyId` 的密文。
 *
 * ⚠️ **每次写入都现取一次当前代号**（`ensure` 里那次 `findActiveEntry`），
 * 而不是把 `keyId` 缓存在模块里。理由：轮换之后手上那份缓存会过期，
 * 于是**新值仍然用旧钥匙加密** —— 而轮换的全部意义就是「新值用新钥匙」。
 * 代价是每次写入多一次 `limit 1` 的查询，换来的是轮换立刻生效。
 */
export async function sealValue(
  name: string,
  plaintext: string,
): Promise<string> {
  const keyId = await ensure(name);
  return sealData(plaintext, keyId, await resolve(keyId));
}

/**
 * 解开一个由 `sealValue` 写出来的密文。
 *
 * ⚠️ 它**自己从密文里读 `keyId`** —— 调用方不需要知道「这个值是哪一代的」。
 * 那正是把 `keyId` 写进密文的收益：读到旧值的人不必去问「当年是哪一把」。
 */
export async function openValue(payload: string): Promise<string> {
  return openData(payload, await resolve(readKeyId(payload)));
}

/* -------------------------------------------------------------------------- */
/* 锁定与解锁                                                                  */
/* -------------------------------------------------------------------------- */

export type LockState =
  /** 还没建过钥匙 —— 什么都不用解，也没锁。 */
  | { kind: "no-key" }
  /** 手上解得开，正常。 */
  | { kind: "unlocked"; keyId: string }
  /**
   * 打不开。`hasRecoveryWrap` 为假时**连恢复密钥都救不了**（那一行不在）——
   * 那是配置坏了，不是「等你来解锁」。
   */
  | { kind: "locked"; keyId: string; hasRecoveryWrap: boolean };

/**
 * 「数据」这一把现在是什么状态。
 *
 * ⚠️ 判据是**手上这把钥匙能不能解开它**，不是「有没有 recovery 那一行」——
 * 标准保护下两种包法都可能存在，而那时它根本没锁。
 */
export async function lockState(): Promise<LockState> {
  const entry = await findActiveEntry("data");
  if (!entry) return { kind: "no-key" };

  if (await tryResolve(entry.keyId)) {
    return { kind: "unlocked", keyId: entry.keyId };
  }

  const rows = await findEntriesByKeyId(entry.keyId);

  return {
    kind: "locked",
    keyId: entry.keyId,
    hasRecoveryWrap: rows.some((row) => row.wrapKind === "recovery"),
  };
}

/** 用站长的恢复密钥解锁。成功返回 `true`，并把钥匙放进本进程的内存。 */
export async function unlock(recoveryKey: string): Promise<boolean> {
  const kek = kekFromRecoveryKey(recoveryKey);
  const entry = await findActiveEntry("data");
  if (!entry) return false;

  const rows = await findEntriesByKeyId(entry.keyId);

  for (const row of rows) {
    if (row.wrapKind !== "recovery") continue;

    try {
      const cache = memory();
      cache.unlocked.set(row.keyId, open(row.wrapped, kek));
      // 记下来：老代（退役但仍有数据在用的那些）也要靠它解。
      cache.recoveryKek = kek;
      return true;
    } catch {
      continue;
    }
  }

  return false;
}

/** 解锁过之后，恢复密钥派生的那把 KEK 还在吗。 */
export function hasRecoveryKek(): boolean {
  return memory().recoveryKek !== null;
}
/**
 * 只读校验：一串恢复密钥此刻能不能解开 `data` 当前代的包裹材料。
 *
 * -- 用途：给「再输一次，确认是否抄对」用，不是一条解锁路径 --
 *
 * 与 `unlock()` 的差别只有一条，但是决定性的：本函数不写任何进程内存。
 * `unlock()` 成功之后会把解开的材料放进 `memory().unlocked`，还会把恢复密钥派生的
 * KEK 记在 `memory().recoveryKek` 上（正是「解锁」的含义）；而此处只是试解一次、
 * 把结果丢掉 —— 于是调用本函数不会让一个锁定的进程变成已解锁。
 *
 * 该条必须守住：界面上的确认步骤发生在「刚生成密钥、还没走远」的时刻。若把材料缓存
 * 起来，站长就再也看不到「重启后需要人工解锁」的真实边界了。
 *
 * 绝不要用关闭高级保护来实现校验：`disableAdvancedProtection()` 会把保护级别转回
 * 标准，并当场让手上该枚密钥失效 —— 拿该函数当「检查一下」用，等于用户按错一次就把刚保存
 * 的钥匙毁掉。本函数是唯一正确的原语。
 *
 * 判据是「解不解得开」，不是「是否含 recovery 行」：标准保护下当前代可能并无该
 * 行，即说明该枚密钥此刻用不上，返回假。
 *
 * 形状不对（空串、太短、非十六进制）先早退，不拿去试解 —— 试解一次要做 HKDF 与
 * GCM 认证，而此类输入注定失败。
 *
 * `name` 默认 `data`。第二参数仅供探针与测试（在探针专属名字上造夹具），生产调用
 * 只传一个参数；该参数不是可选的生产配置。
 */
export async function canOpenWithRecoveryKey(
  recoveryKey: string,
  name: string = "data",
): Promise<boolean> {
  if (typeof recoveryKey !== "string") return false;
  if (!isWellFormedRecoveryKey(recoveryKey)) return false;

  const kek = kekFromRecoveryKey(recoveryKey);
  const entry = await findActiveEntry(name);

  if (!entry) return false;

  /*
    只试解当前代。老代（退役但仍有数据在用的）不参与判断：站长要确认的
    是「该枚密钥能不能把站点开起来」，而开起来靠的正是当前代。
  */
  const rows = await findEntriesByKeyId(entry.keyId);

  for (const row of rows) {
    if (row.wrapKind !== "recovery") continue;

    try {
      // 解开就丢掉，不写 memory()，理由见上方注释。
      open(row.wrapped, kek);
      return true;
    } catch {
      // 同一代可能有多份包裹材料（主密钥轮换过就会有），其中一份解不开就试下一份。
      continue;
    }
  }

  return false;
}

/** 探针用：连同恢复密钥那把 KEK 一起清掉。 */
export function forgetEverything(): void {
  memory().unlocked.clear();
  memory().recoveryKek = null;
}

/* -------------------------------------------------------------------------- */
/* 清点                                                                        */
/* -------------------------------------------------------------------------- */

/** 某一代钥匙还在不在。退役与删除之前要问这个。 */
export async function generationExists(
  name: string,
  generation: number,
): Promise<boolean> {
  const rows = await listEntries(name);
  return rows.some((row) => row.generation === generation);
}

/** 一把钥匙的各代概览（含退役的、含两种包法合成一条）。给轮换那一页用。 */
export type GenerationSummary = {
  keyId: string;
  generation: number;
  /** 这一代现在是不是「新值用它」。一把钥匙最多只有一代是这个。 */
  active: boolean;
  /**
   * 退役时刻。**没退役就是 `null`。**
   *
   * ⚠️ 它是**签名钥匙轮换那个宽限期的时钟** —— 见 `lib/identity/oauth/jwt.ts`
   * 的 `publishableSigningJwks`。旧公钥还要在 JWKS 里多留一段时间，而
   * 「留到什么时候」需要一个起点；`retired_at` 那一列本来就是为这件事存在的。
   */
  retiredAt: Date | null;
};

export async function listGenerations(name: string): Promise<GenerationSummary[]> {
  const merged = new Map<number, GenerationSummary>();

  for (const row of await listEntries(name)) {
    const known = merged.get(row.generation);

    if (known) {
      // 同一代可能有两行（`system` 与 `recovery` 各一份）—— 合成一条，
      // 但只要其中**任一**行是 active，这一代就是 active。
      known.active ||= row.status === "active";
      known.retiredAt ??= row.retiredAt;
      continue;
    }

    merged.set(row.generation, {
      keyId: row.keyId,
      generation: row.generation,
      active: row.status === "active",
      retiredAt: row.retiredAt,
    });
  }

  return [...merged.values()].sort((a, b) => a.generation - b.generation);
}

/**
 * **真删**掉某一代（它所有的行，两种包法都算）。返回删掉了几行。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 它**只**拒绝一件事：删当前那一代
 * ══════════════════════════════════════════════════════════════════════════
 *
 * 「还有没有值挂在这一代上」**不在这里判** —— 那把尺子在这个模块外面
 * （值散在设置与身份两张表、两个域里，见 `lib/services/key-rotation.ts`）。
 * 把那个判断硬塞进来，就得让密钥环认识那些域，而它比它们都靠下。
 *
 * ⚠️ 所以调用方**必须**先确认计数归零。设计文档里那句判据是这一条的由来：
 * **「旧钥还能解开任何东西，这把锁就没换。」**
 * 删错了的后果是用旧钥匙加密的那些值**永久打不开，而且不报错**。
 *
 * 删当前那一代是另一回事：那会让 `ensure()` 以为「从没建过」而建一把全新的，
 * 于是新写的值用第三把钥匙 —— 那不需要「有没有值挂着」来判，任何时候都不该做。
 */
export async function removeGeneration(
  name: string,
  generation: number,
): Promise<number> {
  const rows = (await listEntries(name)).filter(
    (row) => row.generation === generation,
  );

  if (rows.length === 0) return 0;

  if (rows.some((row) => row.status === "active")) {
    throw new Error(
      `「${name}:${generation}」是当前在用的那一代，不能删。` +
        "删了之后新写入会另建一把，而这一轮轮换到底换到哪儿就没有答案了。",
    );
  }

  for (const row of rows) {
    await deleteEntry(row.id);
  }

  /*
    ══════════════════════════════════════════════════════════════════════════
      ⚠️ **还要把这一代从进程内存里赶出去** —— 删了行不等于这一代就没了
    ══════════════════════════════════════════════════════════════════════════

    2026-09-12 由 `probe-key-rotation.ts` 的 G 节抓出来的。

    `resolve()` 会把解开的材料放进 `memory().unlocked`（那是这个模块的缓存，
    `ensure()` 也会往里放）。**只删库里的行，那份材料仍然在那个 Map 里** ——
    于是 `resolve(keyId)` 照样命中缓存、照样解得开。

    后果：「**旧钥还能解开任何东西，这把锁就没换**」这句判据在这一进程里**是假的**，
    而且要等到重启才变真。一个「删掉了、但它还在内存里」的钥匙，恰恰是删除这个
    动作想避免的东西。

    ⚠️ 它**不会**在正常流程里造成数据损坏（删除本来就被计数闸门挡在「这一代已经
    没有值挂着」之后，没有值要用它解了）。但一条**只在重启之后才成立**的判据
    是这个功能里最不该有的东西 —— 出事的时候没人会想到「重启一下试试」。

    ⚠️ 顺带一列：`recoveryKek` **不清**。那是从恢复密钥派生出来的、给**别的代**
    用的（解锁之后老几代都要靠它解），与单独一代的生死无关。
  */
  memory().unlocked.delete(`${name}:${generation}`);

  return rows.length;
}

/* -------------------------------------------------------------------------- */
/* 轮换（换一代）                                                              */
/* -------------------------------------------------------------------------- */

/**
 * 换到下一代：新增 `<name>:N+1` 并设成 `active`，把当前那一代标 `retired`。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 轮换**不是**「换掉钥匙」—— 是「以后新值用新的，老值继续由老的解」
 * ══════════════════════════════════════════════════════════════════════════
 *
 * 数据一个字节都不动：密文自带 `keyId`（`enc:v2:data:N:`），所以老值读到之后
 * 自己会去找 `data:N` —— 而那一代的行**还在**（只是 `status` 变了）。
 *
 * 所以判据是：**旧那一代还能解开任何东西，这把钥匙就没换完。**
 * 这一层只负责换；「还有几个值在用旧钥匙」是各域自己的事（见
 * `lib/services/settings-encryption.ts` 的 `countValuesOnKey`）——
 * 因为那些值散在 `site_settings`、`identity_*` 三张表里，而那张表的边界
 * 由 `check:identity` 强制，一个模块扫不了全库。
 *
 * ⚠️ **旧那一代的行不许删**，直到计数归零。删了 = 用旧钥匙加密的那些值
 * 永久打不开，而且不报错。
 */
export type RotationResult = {
  /** 换之前那一代。 */
  from: string;
  /** 换之后那一代。 */
  to: string;
};

export async function rotateKey(name: string): Promise<RotationResult> {
  const current = await findActiveEntry(name);

  if (!current) {
    throw new Error(
      `「${name}」还没有钥匙。轮换是从「有」换到「更新」，先让某处用它一次（\`ensure\`）再谈。`,
    );
  }

  /*
    ⚠️ **先找出哪一行真的能打开，再用同一种包法包新钥匙。**

    不能想当然地拿 SYSTEM_KEY 包：高级保护下 `data` 只有 `recovery` 那一行，
    用 SYSTEM_KEY 包出来的新钥**当次就能用**，但一下次重启就没人打得开了 ——
    而那种故障要等到重启才出现。

    这一圈同时也在验「确实打得开」：解不开就轮换不了（锁定状态下就是这样），
    而那是对的 —— 轮换需要手上真的有钥匙。
  */
  let openedWith: KeyringEntry | null = null;
  let material: Buffer | null = null;

  for (const row of await findEntriesByKeyId(current.keyId)) {
    const kek = kekFor(row);
    if (!kek) continue;

    try {
      material = open(row.wrapped, kek);
      openedWith = row;
      break;
    } catch {
      continue;
    }
  }

  if (!material || !openedWith) {
    throw new Error(
      `取不到「${current.keyId}」的材料，轮换不了。要么本站处于锁定状态，要么它被当前的主密钥包着而主密钥已换。`,
    );
  }

  /*
    代号的取法是 `max(已有代号) + 1`，**不是** `当前代号 + 1`。
    两者在正常路径上一样，但库里可能已经有更高的代号（例如上一代退役了、
    而有人手工插过一行）—— 取 max 不会撞唯一索引。
  */
  const generation =
    Math.max(...(await listEntries(name)).map((row) => row.generation)) + 1;
  const keyId = `${name}:${generation}`;

  const kek = kekFor(openedWith);

  if (!kek) {
    throw new Error(`「${name}」那一行刚刚还开得开，现在取不到对应的 KEK。不该发生。`);
  }

  /*
    ⚠️ **先把新一代插好，再退役旧的。**

    反过来（先退役、再插）的话，中间崩掉会留下一段**没有 `active` 那一代**的窗口 ——
    `ensure()` 会以为「从没建过」而建一把全新的，于是新写的值用了第三把钥匙，
    而这一轮轮换到底换到哪儿了没人说得清。按这个顺序，任何一步失败都还是旧那代在用。
  */
  const inserted = await insertEntry({
    name,
    generation,
    keyId,
    wrapped: seal(generateKeyMaterial(), kek),
    wrapKind: openedWith.wrapKind,
    wrappedBy: currentMasterVersion(),
  });

  if (!inserted) {
    throw new Error(
      `「${keyId}」插不进去（撞了唯一索引）。旧那一代仍然是当前代，没有任何值受影响。`,
    );
  }

  await retireEntry(current.id);

  return { from: current.keyId, to: keyId };
}

/* -------------------------------------------------------------------------- */
/* 主密钥轮换（应急）                                                           */
/* -------------------------------------------------------------------------- */

/*
  ══════════════════════════════════════════════════════════════════════════
   它换的是**包钥匙的那把钥匙**，不是钥匙本身
  ══════════════════════════════════════════════════════════════════════════

  SYSTEM_KEY 只用来包住密钥环（`kekFromSystemKey`），而密钥环里放着数据钥匙、
  签名钥匙那些真正在用的东西。所以换主密钥**不碰任何数据、也不换任何一把钥匙** ——
  它只是把密钥环里那几行**重包一遍**。

  ⚠️ 于是它的正确性判据与数据钥匙轮换一模一样：**旧那把主密钥还能解开任何东西，
  这把锁就没换。**

  ══════════════════════════════════════════════════════════════════════════
   为什么必须**多代并存**，而不能「改 .env 再重包」
  ══════════════════════════════════════════════════════════════════════════

  改 `.env` 是不可回滚的一步：`.env` 一改、容器一重启，进程就再也派生不出旧的
  那把 KEK 了。要是重包跑到一半崩了、或者新密钥抄错了一位，**站点当场起不来，
  而旧主密钥已经被覆盖掉了** —— 那不是「修一下」，那是数据没了。

  所以顺序是**反过来的**：

    1. 先用**还没写进 .env** 的新主密钥，把每一行 `system` 包的重包一份，
       **新增**行（旧行一行不删）；
    2. 这时候库里两种都有：旧的那把解旧的、新的那把解新的 —— 两边都读得出来；
    3. 站长改 `.env`、重启；
    4. 确认无误，**再显式**删掉旧主密钥包的那些行。

  ⚠️ 第 4 步不做完，轮换就等于没做（旧钥还在，还能开）。但**做早了更糟** ——
  第 2 步与第 3 步之间的任何时刻崩掉，旧行都还在，改回 `.env` 就是。

  ⚠️ 只有 `wrapKind === "system"` 的行会被重包。`recovery` 那些行是**站长的
  恢复密钥**包的，与主密钥无关 —— 把它们也重包一遍的话，「高级保护下服务端
  打不开数据」这句话会**当场变成假的**。
*/

/** 体检报告。 */
export type KeyringAudit = {
  /** 密钥环里有几行。 */
  totalRows: number;
  /** 有几个代号 —— 每个代号可以有多行（两种包法 / 两代主密钥）。 */
  totalKeys: number;
  /**
   * ⚠️ **一把都打不开的那些代号。空数组才是健康。**
   *
   * 判据是「**有没有把钥匙弄丢**」，不是「每一行都开得了」。
   * 这两者在**轮换期间恰好相反** —— 见下。
   */
  lostKeys: { keyId: string; rows: { wrapKind: string; wrappedBy: string }[] }[];
  /**
   * 此刻开不了、但**同一个代号另有行打得开**的那些行。
   *
   * ⚠️ 这个数在轮换期间**本来就该大于 0**，它不是坏消息：
   *
   *   · 第 ② 步刚做完时 —— 新包的那几行开不了（进程手上还是旧主密钥）；
   *   · 第 ③ 步重启之后 —— 旧包的那几行开不了（进程手上已经换成新的了）。
   *
   * 报告它是为了让「为什么有几行开不了」这件事**看得见**，而不是让调用方
   * 拿它当失败判据。**判失败看 `lostKeys`。**
   */
  unopenableRows: number;
};

/**
 * **体检**：把密钥环里每一行都试开一遍，按**代号**汇总。
 *
 * 设计文档 §5.3 第 1 步：「把库里所有受保护的值逐个试解一遍，**有解不开的就停下**
 * —— 轮换会把『暂时读不出来』变成『永远读不出来』。」
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 判据是「这一把钥匙还拿得到吗」，**不是**「每一行都开得了」
 * ══════════════════════════════════════════════════════════════════════════
 *
 * 第一版写成了后者，被 `probe-key-rotation` / 主密钥轮换的端到端测试当场抓出来：
 * 那样定义的话，**轮换做完第 ② 步之后体检必然不过**（新包的那几行进程打不开），
 * 而 `.env` 换到新版之后**旧行同样打不开** —— 于是 `--finish` 会被自己的体检
 * **永远挡住**，轮换根本走不完最后一步。而最后一步不做，轮换就等于没做。
 *
 * 「这一行我此刻开不了」在轮换期间是**正常的**，因为 `resolve()` 本来就是
 * 「逐个代号试每一行，开得了就用那一把」。真正要命的是**某个代号一行都开不了**
 * —— 那才是钥匙丢了。
 *
 * ⚠️ **它不抛错。** 读不出来正是它要报告的东西 —— 抛错的话调用方拿到的是一个
 * 异常而不是一份清单，而「哪几个代号坏了」才是需要看的东西。
 */
export async function auditKeyring(): Promise<KeyringAudit> {
  const rows = await listAllEntries();

  const byKeyId = new Map<string, { openable: boolean; rows: KeyringEntry[] }>();
  let unopenableRows = 0;

  for (const row of rows) {
    const bucket = byKeyId.get(row.keyId) ?? { openable: false, rows: [] };
    bucket.rows.push(row);
    byKeyId.set(row.keyId, bucket);

    const kek = kekFor(row);
    const opened =
      kek !== null &&
      (() => {
        try {
          open(row.wrapped, kek);
          return true;
        } catch {
          return false;
        }
      })();

    if (opened) bucket.openable = true;
    else unopenableRows += 1;
  }

  const lostKeys: KeyringAudit["lostKeys"] = [];

  for (const [keyId, bucket] of byKeyId) {
    if (bucket.openable) continue;

    lostKeys.push({
      keyId,
      rows: bucket.rows.map((row) => ({
        wrapKind: row.wrapKind,
        wrappedBy: row.wrappedBy,
      })),
    });
  }

  return {
    totalRows: rows.length,
    totalKeys: byKeyId.size,
    lostKeys,
    unopenableRows,
  };
}

/** 密钥环里出现过的所有主密钥版本（`wrapped_by` 的去重）。 */
export async function masterVersionsInUse(): Promise<string[]> {
  const versions = new Set((await listAllEntries()).map((row) => row.wrappedBy));

  return [...versions].sort();
}

/**
 * 用一把**还没写进 `.env` 的**新主密钥，把 `system` 包的行都重包一份。
 *
 * @param material 新主密钥的材料，**已剥掉 `vN:` 前缀**。
 * @param version  新主密钥的版本号。写进 `wrapped_by` —— 删除旧行时按它挑。
 *
 * ⚠️ **只新增，不删任何行。** 这是可回滚的全部依据：旧行还在，`.env` 改错了
 * 改回去就行。删除是单独一步（`dropMasterGeneration`）。
 *
 * ⚠️ 幂等：同一行已经有一个 `wrapped_by = v<新版本>` 的副本时会**跳过**
 * （靠 `insertEntry` 撞唯一索引返回 `false` 认出来）。所以重跑一次不会多出几行。
 */
export async function rewrapToNewMaster(
  material: string,
  version: number,
): Promise<{ rewrapped: number; skipped: number }> {
  const newKek = kekFromSystemKeyMaterial(material);
  const target = `v${version}`;

  let rewrapped = 0;
  let skipped = 0;

  for (const row of await listAllEntries()) {
    // `recovery` 行归站长的恢复密钥管 —— 见上面那一段，别碰。
    if (row.wrapKind !== "system") continue;

    // 已经是这一把包的了（重跑）。
    if (row.wrappedBy === target) {
      skipped += 1;
      continue;
    }

    /*
      ⚠️ **素材从旧那一行里解出来，而不是从内存缓存里拿。**

      缓存里可能有更早几代解出来的东西，而这里要的恰恰是「**这一行**里包的
      是哪一把材料」。用缓存会把它写成另一把钥匙的副本 —— 而那种错误要到
      「某一把钥匙丢了、另一把还在」的时候才暴露，而那正是轮换要防的场景。
    */
    const kek = kekFor(row);
    if (!kek) {
      throw new Error(
        `「${row.keyId}」此刻打不开（${row.wrappedBy}），没法定体检就重包。` +
          "先解决它，否则重包会留下一行谁都开不了的东西。",
      );
    }

    const materialOfRow = open(row.wrapped, kek);

    const inserted = await insertEntry({
      name: row.name,
      generation: row.generation,
      keyId: row.keyId,
      // ⚠️ `seal`（包钥匙的格式），不是 `sealData` —— 这一层包的是钥匙，不是数据。
      wrapped: seal(materialOfRow, newKek),
      wrapKind: row.wrapKind,
      wrappedBy: target,
    });

    if (inserted) rewrapped += 1;
    else skipped += 1;
  }

  return { rewrapped, skipped };
}

/**
 * 删掉**某一代主密钥**包的那些行。返回删了几行。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 这是主密钥轮换里**唯一会丢东西**的一步
 * ══════════════════════════════════════════════════════════════════════════
 *
 * 判据与数据钥匙那边同一句：**旧钥还能解开任何东西，这把锁就没换。**
 *
 * ⚠️ 但它的安全阀**不是计数，而是版本号本身**：删的是「`wrapped_by = v<旧版本>`
 * 的行」，而只有当同一个 `keyId` **在别处还有一个能开的副本**时才允许删。
 * 少了那条检查，一次手滑的调用会把某一把钥匙的**唯一**一份包法删掉 ——
 * 那一代钥匙从此永久打不开，而且不报错。
 *
 * ⚠️ 所以这个函数是**逐行判**的，不是一条 `DELETE ... WHERE`。
 */
export async function dropMasterGeneration(version: number): Promise<number> {
  const target = `v${version}`;
  const rows = await listAllEntries();

  const doomed = rows.filter((row) => row.wrappedBy === target);
  if (doomed.length === 0) return 0;

  /*
    先把「哪些行删得」算出来，再动手 —— 中途抛错时前面已经删掉的几行不该
    让判断依据跟着变。

    判据：同一个 `keyId` 上，**目标版本之外**还有至少一行**此刻开得开**的。
  */
  const deletable: string[] = [];

  for (const row of doomed) {
    const siblings = rows.filter(
      (other) => other.keyId === row.keyId && other.id !== row.id,
    );

    const safe = siblings.some((other) => {
      const kek = kekFor(other);
      if (!kek) return false;

      try {
        open(other.wrapped, kek);
        return true;
      } catch {
        return false;
      }
    });

    if (!safe) {
      throw new Error(
        `「${row.keyId}」只剩 ${target} 这一份包法了。删了它就再也打不开。` +
          "先确认新的主密钥已生效，且环境变量已更换。",
      );
    }

    deletable.push(row.id);
  }

  for (const id of deletable) {
    await deleteEntry(id);
  }

  return deletable.length;
}

/* -------------------------------------------------------------------------- */
/* 换包法（保护级别切换）                                                       */
/* -------------------------------------------------------------------------- */

/*
  ══════════════════════════════════════════════════════════════════════════
   这一节只做一件事：把一把钥匙从「服务端自己包着」换成「只有恢复密钥包着」，
   或者反过来。**一个字节的数据都不动。**
  ══════════════════════════════════════════════════════════════════════════

  从前这件事在外面的 `services/settings-encryption.ts` 里做，而那里做的是
  **全量迁移**（逐个把值加密 / 逐个解回明文）。那是旧语义的产物 ——
  它假设「开关」的含义是「加不加密」。

  现在数据**永远加密**，开关切的是**钥匙由谁保管**，于是这件事退化成
  「同一代的钥匙多插一行、少删一行」，O(1) 而不是 O(数据量)。

  ⚠️ **换的是所有代，不只是当前那一代。** 一条老数据要是还被 `data:1` 密文引着，
  而 `data:1` 仍然是 `system` 包的，那么「服务端打不开数据」就是一句假话 ——
  而那句话正是这个功能的全部意义。
*/

/** 这把钥匙现在**谁能打开**。 */
export type Custody =
  /** 服务端自己就能（SYSTEM_KEY 包的）。重启自动恢复。 */
  | "system"
  /** 只有站长的恢复密钥能（`recovery` 包的）。⚠️ 重启后要人工解锁。 */
  | "recovery";

/**
 * 这把钥匙现在归谁保管。
 *
 * ⚠️ 判据是「**此刻真能打开吗**」，不是「有没有 `system` 那一行」。
 * 差别在一处真实的情形：主密钥轮换过、而某一行还是老主密钥包的 ——
 * 那一行在，但**打不开**。按「行在不在」判会得出「服务端能开」，
 * 而实际后果是重启后站点照样 401，站长还以为一切正常。
 */
export async function custodyOf(name: string): Promise<Custody> {
  const rows = await listEntries(name);

  // 从没建过 —— 什么都没加密，而下一次写入会懒建一份 `system` 包的。
  if (rows.length === 0) return "system";

  for (const row of rows) {
    if (row.wrapKind !== "system") continue;

    try {
      open(row.wrapped, kekFromSystemKey());
      return "system";
    } catch {
      /*
        这一行开不了：可能是主密钥换过了，也可能是它被改坏了。
        继续试下一行 —— 多代并存时「这一行开不了、下一行开得了」是正常状态。
      */
      continue;
    }
  }

  return "recovery";
}

/** 一把钥匙的全部代号（含退役的）。换包法要逐代做。 */
async function generationsOf(
  name: string,
): Promise<{ keyId: string; generation: number }[]> {
  const seen = new Map<string, number>();

  for (const row of await listEntries(name)) {
    if (!seen.has(row.keyId)) seen.set(row.keyId, row.generation);
  }

  return [...seen].map(([keyId, generation]) => ({ keyId, generation }));
}

/**
 * 交给恢复密钥保管 —— **不再由服务端自己包**。返回**新生成**的恢复密钥。
 *
 * ⚠️ 恢复密钥**每次都重新生成**（与 `enableEncryption` 从前的做法一致）：
 * 上一次那枚多半已经不在手边，而「换成高级保护」正是换掉它的时机。
 * 库里那份老的 `recovery` 行会被替换掉，于是旧的恢复密钥当场失效。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 每一代的顺序都是「先插 recovery、再删 system」，不能反
 * ══════════════════════════════════════════════════════════════════════════
 *
 * 反过来（先删 system）的话，中间崩掉 = 这一代钥匙**只剩一枚站长还没见过的
 * 恢复密钥**能开 —— 而那枚密钥此刻只在这个函数的栈上，返回不了给任何人。
 * 结果是**数据永久打不开**，而且没有任何报错。
 *
 * 按这个顺序，任何一步崩掉留下的都是「两行都在」或「只有 system 行」——
 * 两种都正常读得出来，重跑一次也不会更糟（这几步都是幂等的）。
 */
export async function rewrapToRecovery(name: string): Promise<string> {
  // 没有就懒建一份 `system` 包的 —— 于是「从没开过」和「标准保护」走同一条路。
  await ensure(name);

  const recoveryKey = generateRecoveryKey();
  const kek = kekFromRecoveryKey(recoveryKey);

  for (const { keyId, generation } of await generationsOf(name)) {
    // 材料此刻还取得回来：`system` 那一行还在。
    const material = await resolve(keyId);

    /*
      先清掉可能残留的旧 `recovery` 行。

      ⚠️ 不清的话 `insertEntry` 会**撞唯一索引并静默跳过**（那三列是
      keyId + wrapKind + wrappedBy，残留行的三列一模一样），于是下面删掉
      `system` 行之后，这一代就只剩一枚**被旧恢复密钥包着**的行 ——
      而我们刚把这枚新密钥交给站长。他拿到的是一枚打不开自己数据的密钥。
    */
    await deleteEntriesByWrapKind(keyId, "recovery");

    const inserted = await insertEntry({
      name,
      generation,
      keyId,
      wrapped: seal(material, kek),
      wrapKind: "recovery",
      wrappedBy: currentMasterVersion(),
    });

    if (!inserted) {
      throw new Error(
        `把「${keyId}」换成恢复密钥保管时插不进那一行。现在它仍然由 SYSTEM_KEY 包着，没有数据受影响。`,
      );
    }

    // 到这一步这一代有两行，两个包法都解得开 —— 现在才可以删 system。
    await deleteEntriesByWrapKind(keyId, "system");
  }

  return recoveryKey;
}

/**
 * 交回给 SYSTEM_KEY 保管。**必须先给对恢复密钥。**
 *
 * ⚠️ 它是**全有或全无**的：动手之前先逐代验一遍这枚密钥能不能解开，
 * 有一代解不开就整体不动。改了前几代才发现有一代不行，会留下一半一个样 ——
 * 而那种状态没有任何界面能表达清楚。
 *
 * 返回 `false` = 这枚恢复密钥不对（**没有做任何改动**），不是抛错：
 * 输错一枚密钥是**预期内的输入**，不是异常。
 */
export async function rewrapToSystem(
  name: string,
  recoveryKey: string,
): Promise<boolean> {
  const kek = kekFromRecoveryKey(recoveryKey);
  const generations = await generationsOf(name);

  if (generations.length === 0) return false;

  // ① 逐代试开，全都能开才动手。**这一步不写任何东西。**
  const materials = new Map<string, Buffer>();

  for (const { keyId } of generations) {
    let material: Buffer | null = null;

    for (const row of await findEntriesByKeyId(keyId)) {
      if (row.wrapKind !== "recovery") continue;

      try {
        material = open(row.wrapped, kek);
        break;
      } catch {
        continue;
      }
    }

    if (!material) return false;

    materials.set(keyId, material);
  }

  // ② 真正的改动。每一代的顺序同样是「先插 system、再删 recovery」。
  for (const { keyId, generation } of generations) {
    const material = materials.get(keyId);
    if (!material) return false;

    // 清掉可能残留的 system 行（例如主密钥换过、那一行已经开不了的）。
    await deleteEntriesByWrapKind(keyId, "system");

    const inserted = await insertEntry({
      name,
      generation,
      keyId,
      wrapped: seal(material, kekFromSystemKey()),
      wrapKind: "system",
      wrappedBy: currentMasterVersion(),
    });

    if (!inserted) {
      throw new Error(
        `把「${keyId}」交回 SYSTEM_KEY 保管时插不进那一行。它仍然由恢复密钥包着，没有数据受影响。`,
      );
    }

    // 到这一步服务端自己就能开了 —— 现在才可以把恢复密钥那一份摘掉。
    await deleteEntriesByWrapKind(keyId, "recovery");
  }

  return true;
}
