import "server-only";

import { randomBytes } from "node:crypto";

import {
  custodyOf,
  lockState,
  rewrapToRecovery,
  rewrapToSystem,
  unlock,
  type LockState,
} from "@/lib/keyring";
import { isWellFormedRecoveryKey } from "@/lib/keyring/keys";
import { looksLegacySealed, looksSealedData } from "@/lib/keyring/seal";
import { logSystem } from "@/lib/logs/write";
import { SECRET_CONTROLS, SETTINGS } from "@/lib/settings/registry";
import { IDENTITY_NAME, LOCK_NAME } from "@/lib/brand";
import { fail, ok, type ActionResult } from "@/lib/errors";
import {
  countInterkeySealedByKeyId,
  countTotpSealedByKeyId,
  interkeyHasPending,
  migrateInterkeyPending,
  migrateTotpPending,
  reencryptInterkeySealedToCurrent,
  reencryptTotpSealedToCurrent,
  totpHasPending,
} from "@/lib/identity/protected-values";
import {
  countEssayPasswordSealedByKeyId,
  essayPasswordHasPending,
  migrateEssayPasswordPending,
  reencryptEssayPasswordSealedToCurrent,
} from "@/lib/security/essay-password";
import {
  backfillVerificationEmails,
  countVerificationEmailSealedByKeyId,
  hasPendingVerificationEmailEncryption,
  reencryptVerificationEmailSealedToCurrent,
} from "@/lib/email/verification";
import { recordEvent } from "@/lib/services/security-events";
import {
  countSealedByKeyId,
  getSetting,
  listSettings,
  reencryptSealedToCurrent,
  upsertSetting,
} from "@/lib/services/settings";
import {
  countStorageSealedByKeyId,
  migrateStorageSecretPending,
  reencryptStorageSealedToCurrent,
  storageSecretHasPending,
} from "@/lib/services/storage-backends";
import {
  backfillUserProtectedFields,
  countPasswordHashSealedByKeyId,
  countUserEmailSealedByKeyId,
  countUserSealedByKeyId,
  hasPendingPasswordHashEncryption,
  hasPendingUserEmailEncryption,
  reencryptPasswordHashSealedToCurrent,
  reencryptUserEmailSealedToCurrent,
  reencryptUserSealedToCurrent,
  usersHavePendingBackfill,
} from "@/lib/services/users";

/*
  「蝴蝶锁」那一页的服务层 —— **换钥匙的保管方式**。

  ══════════════════════════════════════════════════════════════════════════
  ⚠️ 这个文件在 2026-09-12 被重写过一次，语义整个换了
  ══════════════════════════════════════════════════════════════════════════

  ── 从前（错的）──────────────────────────────────────────────────────────
  数据**可以**是明文。这里的 enable 会把库里每一个密钥值逐个加密
  （`sealExistingValues`），disable 再逐个解回明文（`unsealExistingValues`）——
  两次全量迁移，各一次 O(数据量)。数据密钥（DEK）也不在密钥环里，而是自己另外
  存了两行在 `site_settings` 里（`security.encryption.wrappedKey` 等）。

  ── 现在 ─────────────────────────────────────────────────────────────────
  **数据永远加密，一次都不解开。** 开关切的是**钥匙由谁保管**：

    · 标准保护 —— 钥匙由 SYSTEM_KEY 包着。重启**自动**恢复，没人需要管。
    · 高级保护 —— 钥匙**只**由站长的恢复密钥包着。⚠️ 重启后要人工解锁。

  于是两件事同时发生：开关变成 **O(1)**（`lib/keyring` 里换一下 `wrap_kind`），
  以及那三个设置项**全部作废** —— `enabled` 不再是「加不加密」（数据永远加密），
  而它想表达的「保护级别」**本来就在密钥环里**（`data` 那一代的 `wrap_kind`）。

  ⚠️ **级别不另存一行设置。** 存了就有两个真相，而它们迟早会不一致 ——
  一个「开关说高级、钥匙却是 SYSTEM_KEY 包的」的站点，恰恰是这个功能最该防住的状态。
  迁移 `0032` 把那三行一并删掉。

  ══════════════════════════════════════════════════════════════════════════
  为什么它不在 `services/settings.ts` 里，而那才是唯一碰 `site_settings` 的地方
  ══════════════════════════════════════════════════════════════════════════
  那边是**每一次读写**都要经过的热路径，而这里是**一年点两次**的操作。数据边界靠的是
  「设置值一律经 `sealValue` / `openValue`」，不是靠物理上同处一个文件 ——
  这个模块**没有一条自己的 SQL**。
*/

/** 蝴蝶锁管的那把钥匙在密钥环里的名字。 */
const DATA_NAME = "data";

/* -------------------------------------------------------------------------- */
/* 读状态                                                                      */
/* -------------------------------------------------------------------------- */

/*
  受保护字段注册表。

  用户 2026-10-15：「『已加密』值不应当是固定值，而是通过实际调用消费方的数量
  实时显示，而不是开发时手工维护的值。」

  因此「哪些值受蝴蝶锁保护」只有单一事实来源：界面上的清单、轮换的清点、
  轮换的重写三处都据此派生。此前是三处各写一份 —— 界面三条清单是手写的，
  清点与重写各列了两个域，而真正在封存的域有四个，于是 storage_backends 与
  essays 两域的密文对轮换不可见，旧代钥匙永远删不掉。

  加一条注册项的做法：在下面数组里加一项，并保证该域已导出 countByKeyId 与
  reencryptToCurrent 两个函数。界面与计数会一起跟上，不需要改别处。
*/

export type ProtectedFieldIcon =
  | "shield"
  | "link"
  | "key"
  | "cloud"
  | "lock"
  | "user";

export type ProtectedField = {
  /** 稳定标识，用于探针与排序，不面向用户。 */
  id: string;
  /** 面向用户的名字。 */
  label: string;
  /** 面向用户的一句话说明，写「保护的是什么」，不写实现。 */
  description: string;
  /** 图标键。客户端组件按下标映射到具体图标，注册表本身不 import 图标库。 */
  icon: ProtectedFieldIcon;
  /** 本域里每个 `keyId` 各还有几个值。`rows` 只对设置域有意义，其余域忽略。 */
  countByKeyId: (
    rows?: readonly { value: unknown }[],
  ) => Promise<Map<string, number>>;
  /** 把本域里未用当前代封存的值，逐个改写成当前代。 */
  reencryptToCurrent: (
    currentKeyId: string,
  ) => Promise<{ rewritten: number; alreadyCurrent: number }>;
  /**
   * 本域还有无「旧形态、而且迁得动」的值（判定器用，见第五轮冻结契约第三节第 1 条）。
   *
   * 缺省表示本域无旧形态可言。实现必须是存在性查询（exists / limit 1）：
   * 该函数会在每次后台请求上执行一遍。
   *
   * 「旧形态」由各域自身定义，例如口令散列是「散列非空、密文为空」。
   *
   * 刻意不认该类「已经是密文但版本不对」的值（`enc:v1:`）：该代读起来直接抛，
   * 迁不动，认了就会把后台拦在一道永远过不去的门前。该类值该由别的机制暴露。
   */
  hasPending?: () => Promise<boolean>;
  /** 把本域的旧形态值加密过来，返回迁了几条。幂等；只加密，不改写已封存的值。 */
  migratePending?: () => Promise<number>;
};

export const PROTECTED_FIELDS: readonly ProtectedField[] = [
  {
    id: "settings.secrets",
    label: "应用与集成密钥",
    description:
      "应用、邮件与云集成等服务使用的 API 密钥与访问令牌，含人机验证、发信、天气、地图与影视。",
    icon: "key",
    countByKeyId: (rows) => countSealedByKeyId(rows),
    reencryptToCurrent: (currentKeyId) =>
      reencryptSealedToCurrent(currentKeyId),
    hasPending: settingsSecretsHavePending,
    migratePending: migrateSettingsSecretsPending,
  },
  {
    id: "identity.interkeys",
    label: `${IDENTITY_NAME}的互联凭据`,
    description: "接入应用的客户端密钥，以及本站作为从站时使用的互联密钥。",
    icon: "link",
    countByKeyId: () => countInterkeySealedByKeyId(),
    reencryptToCurrent: (currentKeyId) =>
      reencryptInterkeySealedToCurrent(currentKeyId),
    hasPending: interkeyHasPending,
    migratePending: migrateInterkeyPending,
  },
  {
    id: "identity.totp",
    label: "双重验证密钥",
    description: "绑定验证器应用时生成的共享密钥。",
    icon: "key",
    countByKeyId: () => countTotpSealedByKeyId(),
    reencryptToCurrent: (currentKeyId) =>
      reencryptTotpSealedToCurrent(currentKeyId),
    hasPending: totpHasPending,
    migratePending: migrateTotpPending,
  },
  {
    id: "storage.secretAccessKey",
    label: "存储目标访问密钥",
    description: "Air Data 里每个对象存储目标的访问密钥。",
    icon: "cloud",
    countByKeyId: () => countStorageSealedByKeyId(),
    reencryptToCurrent: (currentKeyId) =>
      reencryptStorageSealedToCurrent(currentKeyId),
    hasPending: storageSecretHasPending,
    migratePending: migrateStorageSecretPending,
  },
  {
    id: "users.protectedFields",
    label: "成员资料字段",
    description: "成员的个人签名、性别、网址与 Discord、GitHub 账号等资料。",
    icon: "user",
    countByKeyId: () => countUserSealedByKeyId(),
    reencryptToCurrent: (currentKeyId) =>
      reencryptUserSealedToCurrent(currentKeyId),
    /*
      只认公开档案七列。邮箱不在此处 —— `users.email` 与
      `email_verifications.email` 有自身的注册项（T19 落地），两处都认会让同一个域
      被两个注册项同时认领，而清点与退役闸门是按注册项算的。
    */
    hasPending: () =>
      usersHavePendingBackfill({
        includeEmail: false,
        includePasswordHash: false,
      }),
    migratePending: async () => {
      const result = await backfillUserProtectedFields({
        apply: true,
        includeEmail: false,
        includePasswordHash: false,
      });
      return result.written;
    },
  },
  {
    id: "users.email",
    label: "成员邮箱",
    description: "成员登录与找回密码用的邮箱地址。",
    icon: "user",
    countByKeyId: () => countUserEmailSealedByKeyId(),
    reencryptToCurrent: (currentKeyId) =>
      reencryptUserEmailSealedToCurrent(currentKeyId),
    hasPending: () => hasPendingUserEmailEncryption(),
    /*
      与命令行同一份实现：只迁本域（`includeEmail` 开，另外两域关）。域级收窄是
      允许的，封装与判据仍在共享函数里 —— 该正是「脚本能迁、按钮不能」不会出现的
      原因。
    */
    migratePending: async () => {
      const result = await backfillUserProtectedFields({
        apply: true,
        includeEmail: true,
        includePasswordHash: false,
      });
      return result.written;
    },
  },
  {
    id: "email_verifications.email",
    label: "发信地址记录",
    description: "验证信与找回密码该几张短时凭据上的收件地址。",
    icon: "shield",
    countByKeyId: () => countVerificationEmailSealedByKeyId(),
    reencryptToCurrent: (currentKeyId) =>
      reencryptVerificationEmailSealedToCurrent(currentKeyId),
    hasPending: () => hasPendingVerificationEmailEncryption(),
    /* 本域落在另一张表上，但走的是与命令行同一个回填函数。 */
    migratePending: async () => {
      const result = await backfillVerificationEmails({ apply: true });
      return result.written;
    },
  },
  {
    id: "users.passwordHash",
    label: "登录口令",
    description: "成员登录用的口令散列。",
    icon: "key",
    countByKeyId: () => countPasswordHashSealedByKeyId(),
    reencryptToCurrent: (currentKeyId) =>
      reencryptPasswordHashSealedToCurrent(currentKeyId),
    hasPending: () => hasPendingPasswordHashEncryption(),
    migratePending: async () => {
      const result = await backfillUserProtectedFields({
        apply: true,
        includeEmail: false,
        includePasswordHash: true,
      });
      return result.written;
    },
  },
  {
    id: "essays.privatePasswordHash",
    label: "私密随笔访问密码",
    description: "给私密随笔设置的阅读密码。",
    icon: "lock",
    countByKeyId: () => countEssayPasswordSealedByKeyId(),
    reencryptToCurrent: (currentKeyId) =>
      reencryptEssayPasswordSealedToCurrent(currentKeyId),
    hasPending: essayPasswordHasPending,
    migratePending: migrateEssayPasswordPending,
  },
];

/**
 * 全站受保护的值，按 `keyId` 计数。
 *
 * 四个域相加。轮换的 `totalSealed` / `staleCount` 与界面上的「已加密」都走本函数，
 * 于是「数字对不对」只取决于注册表全不全，而不取决于哪一处漏写了一行。
 */
export async function countProtectedByKeyId(
  rows?: readonly { value: unknown }[],
): Promise<Map<string, number>> {
  const counts = new Map<string, number>();

  for (const field of PROTECTED_FIELDS) {
    for (const [keyId, count] of await field.countByKeyId(rows)) {
      counts.set(keyId, (counts.get(keyId) ?? 0) + count);
    }
  }

  return counts;
}

/** 全站受保护的值有几个。即界面上的「已加密 N 个」。 */
export async function countProtectedValues(
  rows?: readonly { value: unknown }[],
): Promise<number> {
  let total = 0;

  for (const count of (await countProtectedByKeyId(rows)).values()) {
    total += count;
  }

  return total;
}

/** 把全部注册域里不是当前代的值，逐个改写成当前代。 */
export async function reencryptProtectedToCurrent(
  currentKeyId: string,
): Promise<{ rewritten: number; alreadyCurrent: number }> {
  let rewritten = 0;
  let alreadyCurrent = 0;

  for (const field of PROTECTED_FIELDS) {
    const result = await field.reencryptToCurrent(currentKeyId);

    rewritten += result.rewritten;
    alreadyCurrent += result.alreadyCurrent;
  }

  return { rewritten, alreadyCurrent };
}

/** 界面用的目录。只含可序列化的字段，服务端函数不进入本层。 */
export type ProtectedFieldCatalogEntry = Pick<
  ProtectedField,
  "id" | "label" | "description" | "icon"
>;

export function protectedFieldCatalog(): ProtectedFieldCatalogEntry[] {
  return PROTECTED_FIELDS.map((field) => ({
    id: field.id,
    label: field.label,
    description: field.description,
    icon: field.icon,
  }));
}

export type ProtectionState = {
  /** 标准保护 = 站点自己保管（重启自动恢复）；高级保护 = 你的恢复密钥是必需的。 */
  level: "standard" | "advanced";
  /**
   * 库里现在有几个受保护的值是密文（全部注册域合计）。
   *
   * 数据永远加密，因此该数不会因为开关而回落到 0；高级保护开启之后仍然一样。
   */
  sealedCount: number;
};

/**
 * 现在是什么保护级别。**它不抛错** —— 后台那一页要用它来显示，而一个显示不出自己
 * 状态的状态页是最没用的东西。
 *
 * ⚠️ 级别**从密钥环读**，不从设置项读（那个设置项已经不存在了）。
 *
 * `rows` 是可选的：设置页**已经**把整张表读出来了，再读一遍纯属浪费。传进来就用它的，
 * 不传就自己去读。
 */
export async function getProtectionState(
  rows?: readonly { value: unknown }[],
): Promise<ProtectionState> {
  /*
    不再只是「只数 site_settings」。
    2026-10-15 起，该数为注册表四个域之和 —— 设置域、身份域、存储域、随笔域。
    在补上后两个域之前，站主看到的数偏小：已封存的存储目标访问密钥与私密随笔密码
    从来不在里面。数字会跳，属于修正，不是改口径。
  */
  return {
    /*
      ⚠️ 判据是「**此刻真能打开吗**」，不是「有没有 `system` 那一行」——
      差别见 `lib/keyring` 的 `custodyOf`：主密钥轮换过之后，行在、却打不开。
      按「行在不在」判会告诉站长「标准保护、重启没事」，而实际后果是重启后
      前台全部 401。
    */
    level: (await custodyOf(DATA_NAME)) === "system" ? "standard" : "advanced",
    sealedCount: await countProtectedValues(rows),
  };
}

/* 「数据库需要更新」判定器与迁移 */

/*
  用户 2026-10-15：「做一个数据库更新与否的判定器……检查如果有旧的值无完成加密，
  在用户首次解锁蝴蝶锁后暂时不解除前站锁定。」

  --- 判定器只有两个调用点（热路径上不执行）---

  逐个域执行存在性查询，成本上限是「每个注册项一条 limit 1 查询」：当前 6 项；T19 落地
  （邮箱两域 + password_hash）之后是 9 项。该成本对后台的一次操作可以接受，但不能放在
  每一次渲染上 —— 前台每个访客的每次访问都会多出逐域的存在性查询，而前台本来只做
  `isLocked()`（内存判定、零查询）。

  因此判定结果落成一行普通设置（见 `MIGRATION_PENDING_KEY`），门槛只读该行：

    · 解锁成功时执行一次判定，写标记（调用点一）；
    · 后台门槛发现标记行不存在时执行一次判定并把其写下来（调用点二），
      每个进程只做一次（进程级 latch）。

  全新安装第一次进后台就把「假」落库，此后零成本；带着旧值的升级第一次进后台
  就被引导。标记写假之后立刻生效（设置写入会失效设置缓存），所以迁移完成该次
  跳转不会被弹回来；多进程之间也一致 —— 读的是库，不是各自的内存。
*/

/** 标记该行的键。刻意不用 `secret` 控件：锁定时要读得出来（同 `unlockPath` 的理由）。 */
const MIGRATION_PENDING_KEY = "security.encryption.migrationPending";

/** 本域是不是「旧形态且迁得动」。见注册表里 `hasPending` 的注释。 */
function isAnySealed(value: string): boolean {
  return looksSealedData(value) || looksLegacySealed(value);
}

/** 注册表里所有 `secret` 控件的键。判定器据此挑出该看哪些设置行。 */
function secretSettingKeys(): string[] {
  return SETTINGS.filter((descriptor) => SECRET_CONTROLS.has(descriptor.control)).map(
    (descriptor) => descriptor.key,
  );
}

/** 设置域（人机验证密钥该类 `secret` 控件）还有无明文形态的值。 */
async function settingsSecretsHavePending(): Promise<boolean> {
  const keys = new Set(secretSettingKeys());
  if (keys.size === 0) return false;

  for (const row of await listSettings()) {
    if (!keys.has(row.key)) continue;
    if (typeof row.value !== "string" || row.value === "") continue;
    if (isAnySealed(row.value)) continue;

    return true;
  }

  return false;
}

/** 把设置域里明文形态的 `secret` 值逐个交给设置服务重写（其会封装）。 */
async function migrateSettingsSecretsPending(): Promise<number> {
  const keys = new Set(secretSettingKeys());
  if (keys.size === 0) return 0;

  let migrated = 0;

  for (const row of await listSettings()) {
    if (!keys.has(row.key)) continue;
    if (typeof row.value !== "string" || row.value === "") continue;
    if (isAnySealed(row.value)) continue;

    /*
      走 upsertSetting，不自身写 SQL：本模块一条 SQL 都无（见文件头）。
      该层按控件类型封装，所以此处传的是明文。
    */
    const result = await upsertSetting({
      key: row.key,
      value: row.value,
      category: row.category,
      exposure: row.exposure,
      description: row.description ?? undefined,
    });

    if (!result.ok) throw new Error(`${row.key}: ${result.message}`);

    migrated += 1;
  }

  return migrated;
}

/**
 * 逐域判定的原始结果。抽成可注入的数组形式，判据才能拿一个「会抛错的域」直接验。
 *
 * 判定失败与「判定为无待迁」是两件事：前者意味着状态未知，不能推出「全部完成」。
 */
export type PendingDetection = {
  /** 判定为「有旧形态值」的域。 */
  pendingFieldIds: string[];
  /** 判定抛错的域 —— 状态未知，不得当作无待迁。 */
  failedFieldIds: string[];
};

/** 对一份注册项数组执行判定。生产路径传 `PROTECTED_FIELDS`，判据传注入数组。 */
export async function detectPendingEncryptionOverFields(
  fields: readonly ProtectedField[],
): Promise<PendingDetection> {
  const pendingFieldIds: string[] = [];
  const failedFieldIds: string[] = [];

  for (const field of fields) {
    if (!field.hasPending) continue;

    try {
      if (await field.hasPending()) pendingFieldIds.push(field.id);
    } catch (error) {
      console.warn(`[encryption] ${field.id} 的待迁判定失败，状态未知：`, error);
      failedFieldIds.push(field.id);
    }
  }

  return { pendingFieldIds, failedFieldIds };
}

/**
 * 现在有无「旧形态、而且迁得动」的值。判定器的唯一实现。
 *
 * 判定失败不在本层抛出：门槛路径上，一次读库抖动不该把后台变成 500。但失败也不能
 * 当成「无待迁」—— 状态未知时按保护方向返回真，失败域由 `pendingEncryptionFieldIds`
 * 保留下来。坏的域最终会由各域自身的读路径或迁移结果报出来。
 */
export function pendingDetectionStatus(
  detection: PendingDetection,
): "none" | "pending" | "unknown" {
  if (detection.pendingFieldIds.length > 0) return "pending";
  if (detection.failedFieldIds.length > 0) return "unknown";
  return "none";
}

export async function hasPendingEncryption(): Promise<boolean> {
  return pendingDetectionStatus(await detectPendingEncryptionOverFields(PROTECTED_FIELDS)) !== "none";
}

/**
 * 哪几个域还没迁完。只回 id，不回声（给日志与诊断用）。
 *
 * 判定失败的域也在此返回：表示「状态未知」，与「已确认迁完」不同。
 */
export async function pendingEncryptionFieldIds(): Promise<string[]> {
  const detection = await detectPendingEncryptionOverFields(PROTECTED_FIELDS);

  return [...detection.pendingFieldIds, ...detection.failedFieldIds];
}

/** 标记行的三态：真 / 假 / 行不存在（null）。 */
export async function readMigrationPendingMarker(): Promise<boolean | null> {
  const row = await getSetting(MIGRATION_PENDING_KEY);

  return typeof row?.value === "boolean" ? row.value : null;
}

/** 写标记。失败时抛给调用方 —— 本行的存在与否决定门槛行为，静默失败会让判断失真。 */
export async function writeMigrationPendingMarker(pending: boolean): Promise<void> {
  const result = await upsertSetting({
    key: MIGRATION_PENDING_KEY,
    value: pending,
    category: "security",
    exposure: "private",
  });

  if (!result.ok) throw new Error(result.message);
}

/**
 * 本站的保护级别是否要求「有人守在门前」才能加密旧值。
 *
 * 标准保护下数据钥匙由系统密钥包着，服务端解得开 —— 迁移只是一次常规写库，
 * 无需任何人证明持有一把钥匙。高级保护下钥匙只由站长的恢复密钥包着，重启后
 * 服务端读不出来，故必须由人先解锁，再由门内步骤完成迁移。
 *
 * 只读 `custodyOf`（一次设置层的读），不调 `getProtectionState()`：
 * 后者会顺带做全站密文计数，而本函数出现在门槛路径上。
 */
export async function migrationRequiresUnlock(): Promise<boolean> {
  return (await custodyOf(DATA_NAME)) !== "system";
}

/** 判定器的进程级 latch：同一个进程只执行一次（见下面该函数的注释）。 */
const markerLatch = { settled: false };

/** 标记兜底所需的三个依赖。抽成参数是为了让判据能注入一次持久化失败。 */
export type MigrationMarkerDeps = {
  read: () => Promise<boolean | null>;
  detect: () => Promise<PendingDetection>;
  write: (pending: boolean) => Promise<void>;
};

/**
 * 标记兜底的实际流程。
 *
 * 单独抽出来（与 `runMigrationOverFields` 同一种做法）是因为「持久化失败」在真实
 * 数据库上难以稳定制造，正是 E02 的形状：写失败之后不得把进程内状态结算成完成。
 */
export async function settleMigrationPendingMarker(
  deps: MigrationMarkerDeps,
  latch: { settled: boolean },
): Promise<boolean> {
  const existing = await deps.read();

  if (existing !== null) return existing;
  if (latch.settled) return false;

  const detection = await deps.detect();
  /*
    状态未知（有域判定失败）时按待迁写：未知不得落成已完成的标记。
  */
  const pending = pendingDetectionStatus(detection) !== "none";

  try {
    await deps.write(pending);
  } catch (error) {
    console.warn("[encryption] 待迁标记写入失败，本次按待迁处理并保留重试：", error);
    /*
      写入失败不结算进程内缓存：下一请求继续按待迁处理并重试写入，不能回落到 false。
    */
    return true;
  }

  latch.settled = true;

  return pending;
}

/**
 * 门槛用的一次性兜底：标记行不存在就执行一次判定器并写下来，此后只读行。
 *
 * 进程级 latch：同一个进程里只执行一次判定器。多进程各自第一次会各执行一次，但两者写
 * 的是同一行、同一个结论（判定器读的是库），所以不会来回弹。
 *
 * 返回真只表示「库里有旧值」，不代表授权来源。授权按保护级别分工：
 * 高级保护由解锁凭据授权（该门本就只在解锁之后出现），标准保护不存在解锁，
 * 由管理员会话授权。两种模式的交互完全一致：同一门、同一页、同一颗按钮。
 */
export async function ensureMigrationPendingMarker(): Promise<boolean> {
  return settleMigrationPendingMarker(
    {
      read: readMigrationPendingMarker,
      detect: () => detectPendingEncryptionOverFields(PROTECTED_FIELDS),
      write: writeMigrationPendingMarker,
    },
    markerLatch,
  );
}

/** 一个域迁不动时记下的原因。返回给调用方，同时进日志。 */
export type MigrationSkip = { id: string; message: string };

export type MigrationOutcome =
  | { ok: true; migrated: number; skipped: MigrationSkip[] }
  | { ok: false; message: string };

/**
 * 把全部注册域里旧形态的值加密过来。
 *
 * 三条性质：
 *   · 幂等 —— 判据是每一行自身的列状态，第二次执行迁 0 条；
 *   · 只加密、不删任何东西（旧列一个字节都不碰）；
 *   · 逐域容错 —— 某一个域失败不中断其他域，失败域进 `skipped` 并写 error 级
 *     日志。一个坏值让整批迁不动，等于把后台永久锁在更新页上。
 *
 * 锁定态返回失败而不抛：该时钥匙拿不到，任何加密都会抛，而调用方是一个按钮。
 */
export async function runPendingEncryptionMigration(): Promise<MigrationOutcome> {
  if (await isLocked()) {
    return { ok: false, message: "站点还处于锁定状态，先解锁再更新。" };
  }

  return settleMigration(await runMigrationOverFields(PROTECTED_FIELDS));
}

/**
 * 逐域执行该半。接受一份注册项数组，于是探针可以拿一份「其中一个域会抛」的
 * 数组直接验容错：某一个域失败时其它域照迁、失败域进 `skipped`，整体仍是成功。
 *
 * 生产路径传的就是 `PROTECTED_FIELDS`（见上）。
 */
export async function runMigrationOverFields(
  fields: readonly ProtectedField[],
): Promise<{ migrated: number; skipped: MigrationSkip[] }> {
  let migrated = 0;
  const skipped: MigrationSkip[] = [];

  for (const field of fields) {
    if (!field.migratePending) continue;

    try {
      migrated += await field.migratePending();
    } catch (error) {
      skipped.push({
        id: field.id,
        message: error instanceof Error ? error.message : String(error),
      });
    }
  }

  return { migrated, skipped };
}

/** 执行完之后的收尾：写回标记、按失败与否记日志、拼返回值。 */
async function settleMigration(run: {
  migrated: number;
  skipped: MigrationSkip[];
}): Promise<MigrationOutcome> {
  const { migrated, skipped } = run;

  /*
    写回标记：还有待迁（含失败域）就是真，否则假。写假之后门槛立刻放行 —— 靠的是
    设置写入失效缓存，无 TTL，也不会在多进程之间来回弹。
  */
  try {
    await writeMigrationPendingMarker(await hasPendingEncryption());
  } catch (error) {
    console.warn("[encryption] 待迁标记写入失败：", error);
  }

  if (skipped.length > 0) {
    void logSystem({
      level: "error",
      event: "encryption.migrationPartial",
      message: `数据库更新有 ${skipped.length} 个域失败`,
      detail: { migrated, skipped: skipped.map((entry) => entry.id) },
    });
  } else {
    void logSystem({
      level: "success",
      event: "encryption.migrationDone",
      message: "数据库更新完成",
      detail: { migrated },
    });
  }

  return { ok: true, migrated, skipped };
}

/* 标准到高级 */

/**
 * 转成高级保护：钥匙改为**只**由恢复密钥保管。
 *
 * 返回值里带**明文恢复密钥** —— 那是它唯一一次离开服务端。面板必须让站长确认
 * 「已经存下来了」再放他走：一次误点、一次刷新，那枚密钥就再也拿不回来了。
 *
 * ⚠️ **数据一个字节都不动**，所以没有「迁移到一半」这种状态；要担心的只是钥匙
 * 本身，而那件事的失败模式与顺序写在 `lib/keyring` 的 `rewrapToRecovery` 上。
 *
 * ⚠️ 恢复密钥**每次都重新生成**：上一次那枚多半已经不在手边（或者被判定泄露），
 * 而这正是换掉它的时机。若库里残留着老的 `recovery` 行，它会被替换掉 ——
 * 于是**上一枚恢复密钥当场失效**。
 */
export async function enableAdvancedProtection(): Promise<
  ActionResult<{ recoveryKey: string }>
> {
  if ((await custodyOf(DATA_NAME)) === "recovery") {
    return fail("VALIDATION", `${LOCK_NAME}已经是高级数据保护了。`);
  }

  const recoveryKey = await rewrapToRecovery(DATA_NAME);

  void recordEvent({
    type: "identity.systemKeyEncryptionEnabled",
    feature: "settings.encryption",
  });

  return ok({ recoveryKey });
}

/* -------------------------------------------------------------------------- */
/* 高级 → 标准                                                                  */
/* -------------------------------------------------------------------------- */

/**
 * 转回标准保护：钥匙交回由 SYSTEM_KEY 保管。**必须先给出正确的恢复密钥。**
 *
 * ── 为什么这一步要验证，而「转成高级」不用 ────────────────────────────────
 * 站主定的规矩是「关闭时必须验证恢复密钥」，而它在**新语义下只剩这一个方向**
 * 还成立：
 *
 *   · 转成高级 —— 那时**还没有**恢复密钥（本步才生成一枚新的），无从验起。
 *   · 转回标准 —— 要动的正是「只有这枚密钥能打开的那把钥匙」。验它同时也是在
 *     证明**这枚密钥真的能救命**：如果它解不开，说明站长手上这枚已经是废的。
 *
 * ⚠️ 验证的是「这枚密钥能不能解出**每一代**的钥匙」，不是「它跟我记下的某个哈希
 * 对不对」。后者只在「密钥是对的、但库里的数据已经坏了」时才通过，而那正是最不该
 * 放行的时候。
 *
 * ⚠️ 转回标准之后，**那枚恢复密钥当场失效**（`recovery` 那几行被删掉）。
 * 那不是副作用 —— 它就是「标准保护」的定义：站点自己保管的钥匙，没有第二个人拿着。
 */
export async function disableAdvancedProtection(
  recoveryKey: string,
): Promise<ActionResult> {
  if ((await custodyOf(DATA_NAME)) === "system") {
    return fail("VALIDATION", `${LOCK_NAME}当前不是高级数据保护。`);
  }

  if (!isWellFormedRecoveryKey(recoveryKey)) {
    // 形状不对就直说，别让他去猜是抄错了还是记错了。
    return fail(
      "VALIDATION",
      "恢复密钥的格式不对。它应当是五组、每组四个字符，例如 a1b2-c3d4-e5f6-0718-293a。",
    );
  }

  if (!(await rewrapToSystem(DATA_NAME, recoveryKey))) {
    /*
      ⚠️ 这里**不区分**「恢复密钥不对」与「某一代的钥匙行被改坏了」—— 对站长来说
      要做的事一样（找出正确的那一枚），而分开报会泄露「哪一半错了」这种对尝试者
      免费的信息。（这条判据是从上一版沿用下来的。）
    */
    return fail("FORBIDDEN", "恢复密钥不正确。");
  }

  void recordEvent({
    type: "identity.systemKeyEncryptionDisabled",
    feature: "settings.encryption",
  });

  return ok();
}

/* -------------------------------------------------------------------------- */
/* 锁定：前台停止服务，后台只剩解锁页                                            */
/* -------------------------------------------------------------------------- */

/*
  ══════════════════════════════════════════════════════════════════════════
  什么叫「锁定」—— 判据在密钥环里，这里只是转发
  ══════════════════════════════════════════════════════════════════════════

  高级保护下重启之后，`data` 那一代只被站长的恢复密钥包着，服务端手上那把打不开
  它 —— 于是**任何要读加密设置的地方都会抛**。锁定不是一种「状态标记」，而是
  「这台机器现在读不出数据」这件事本身。

  ⚠️ 所以 `isLocked()` 判的是「**此刻真能打开吗**」（`lockState()` 里那句 try），
  不是「有没有标记」—— 而这也意味着它**不需要写任何东西**，可以放心地在每一次
  渲染的最前面调它。

  ⚠️ **前台 401 那件事不在这里做**，在 `(site)/layout.tsx` 里 ——
  这一层只回答「锁没锁」，怎么表现是页面的事。
*/

/** 存那一段随机串的设置项。 */
const UNLOCK_PATH_KEY = "security.encryption.unlockPath";

/** 随机串的字节数。8 字节 → 16 个十六进制字符。 */
const UNLOCK_SEGMENT_BYTES = 8;

/** 服务端此刻读不出数据钥匙吗。 */
export async function isLocked(): Promise<boolean> {
  return (await lockState()).kind === "locked";
}

/**
 * 锁定的细节。给解锁页显示用 —— 它要能区分两种情况：
 *
 *   `hasRecoveryWrap: true`  —— 等站长来输恢复密钥（正常的高级保护）
 *   `hasRecoveryWrap: false` —— **连恢复密钥那一份都不在**。那不是「等你来解锁」，
 *                              是配置坏了，而它**没有任何界面能救回来**。
 */
export async function getLockState(): Promise<LockState> {
  return lockState();
}

/**
 * 解锁页那一段随机串。**没有就生成一枚并存下来。**
 *
 * ⚠️ **它必须能在锁定状态下读出来** —— 所以这一行不能用 `secret` 控件
 * （加密层会封装所有 `secret` 控件的值，而那时我们正读不出密文）。
 * 它是「不显眼」，不是「机密」。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ **它是用完就丢的**（站主 2026-09-12 定，同日晚些时候更正过一次）
 * ══════════════════════════════════════════════════════════════════════════
 *
 * 站主原话：「我做随机跳转到后缀就是为了防止有人记住这个页面的，这个临时的随机页面
 * 用完就丢。」于是**解锁成功之后立刻换一串新的**（见 `rotateUnlockPath`），
 * 于是刚才那个地址当场作废。
 *
 * 📌 这一条**推翻了同一天早些时候记下的另一条**（「稳定存在库里、可重新生成，
 * 不是每次重启换一个 —— 书签恰恰是管理员最可能用来救急的东西」）。两条之所以
 * 能换，是因为**跳转的口径变了**：现在 `/dashboard/**` 下所有人的请求都会被送过来，
 * 所以**管理员根本不需要记住这个地址** —— 他随便进哪个后台页就到了。
 * 书签不再是退路，那个「稳定」的理由也就没有了。
 *
 * ⚠️ 它在**渲染路径**上写了一次库（第一次访问时）。那是刻意的：这一段路径是
 * 「站点被锁住」时才需要的东西，而那时没有任何人能在别处先把它建出来。
 * 后台是动态渲染的（`dashboard/layout.tsx` 里有 `await connection()`），
 * 所以这不是「在静态渲染里偷偷写库」。
 */
export async function ensureUnlockPath(): Promise<string> {
  const row = await getSetting(UNLOCK_PATH_KEY);
  const existing = typeof row?.value === "string" ? row.value : "";

  if (existing !== "") return existing;

  return rotateUnlockPath();
}

/**
 * 换一串新的随机串，返回它。**旧的当场作废。**
 *
 * ⚠️ 它由 `unlockWithRecoveryKey` 在**解锁成功之后**调用 —— 那个用过的地址从此
 * 404，所以「偷看到这个地址的人」手上那份也就废了。
 *
 * ⚠️ 调用点的失败处理是**吞掉**（见那边）：一次成功的解锁不该因为一次卫生操作
 * 失败而报错给站长看 —— 他手里那把钥匙是真的，门也真的开了。代价是那一串这次
 * 没换掉，而那**不是**安全边界（边界是那串值的熵，不是它的寿命）。
 */
export async function rotateUnlockPath(): Promise<string> {
  // 8 字节 = 16 个十六进制字符，与设计文档里那串示例同形。
  const generated = randomBytes(UNLOCK_SEGMENT_BYTES).toString("hex");

  await upsertSetting({
    key: UNLOCK_PATH_KEY,
    value: generated,
    category: "security",
    exposure: "private",
  });

  return generated;
}


/**
 * 用恢复密钥解锁。成功之后**钥匙只在这个进程的内存里** —— 重启就没了。
 *
 * ⚠️ **必须在 Server Action 里调，不能在 RSC 里调。**
 * 它改的是 `lib/keyring` 那个**模块级**的 Map。在渲染期间调它会「成功」，
 * 而下一个请求又是锁的 —— 因为那是**另一个请求里的另一次模块状态**。
 * 这是这个功能最容易写成「看起来能用」的地方。
 */
export async function unlockWithRecoveryKey(
  recoveryKey: string,
): Promise<ActionResult> {
  const state = await lockState();

  if (state.kind !== "locked") {
    return fail("VALIDATION", "本站当前不是锁定状态，不需要解锁。");
  }

  if (!isWellFormedRecoveryKey(recoveryKey)) {
    /*
      ⚠️ 措辞说「密码」而不是「恢复密钥」：这句话会显示在那一页伪装成口令界面的
      解锁页上（见 `components/dashboard/butterfly-unlock.tsx` 的文件头）。
      格式本身不是秘密（技术文档里写着），但那一页上不该出现「恢复密钥」四个字。
    */
    return fail(
      "VALIDATION",
      "这串密码的格式不对。它应当是五组、每组四个字符，例如 a1b2-c3d4-e5f6-0718-293a。",
    );
  }

  if (!(await unlock(recoveryKey))) {
    /*
      ⚠️ **「连恢复密钥那一份都不在」要单独说**，因为站长要做的事完全不同：
      前者是「仔细看看是不是抄错了」，后者是「这条界面上的路走不通了，
      得去别处想办法」。混成一句话会让他一直在抄写上找问题。
    */
    if (!state.hasRecoveryWrap) {
      return fail(
        "VALIDATION",
        "钥匙环里没有恢复密钥包的那一份。这条路救不回来。请改用备份或联系维护者。",
      );
    }

    return fail("FORBIDDEN", "恢复密钥不正确。");
  }

  /*
    ⚠️ **用过的地址当场作废**（站主 2026-09-12：「这个临时的随机页面用完就丢」）。

    吞掉失败是刻意的：走到这里钥匙已经解开了、门已经开了，而换一串地址是**卫生**
    而不是那道门本身 —— 为了它给站长报一个错，他会以为解锁失败了。
    （真失败的话那一串这次没换掉，下次解锁再换 —— 不影响任何判据。）
  */
  try {
    await rotateUnlockPath();
  } catch {
    // 见上：卫生动作失败不改变「已经解锁」这个事实。
  }

  void recordEvent({
    type: "identity.butterflyLockUnlocked",
    feature: "settings.encryption",
  });

  return ok();
}
