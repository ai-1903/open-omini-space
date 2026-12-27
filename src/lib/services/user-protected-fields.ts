import "server-only";

import type { User } from "@/lib/db/schema";
import { openValue, sealValue } from "@/lib/keyring";
import { tryBlindIndex } from "@/lib/keyring/blind-index";
import { looksLegacySealed, looksSealedData } from "@/lib/keyring/seal";
import { genderSchema } from "@/lib/validation/auth";

/*
  用户公开档案里受蝴蝶锁保护的七列 —— 写入封装、读取解开。

  --- 为什么是七列，而且都不建盲索引 ---
  为什么是七列，而且都不建盲索引
  ---
  signature / gender / gender_custom / website_name / website_url /
  github_username / discord_id。

  上述七列在库里无任何等值查询（实核：全仓的 SQL 判据里不出现上述列），所以只需
  「写进去是密文、读出来是明文」，不需要为检索付出的盲索引 —— 盲索引会泄露等值
  模式，而上述七列换不到任何查询能力，是一笔净亏。

  gender 只有四个取值。密文仍然挡得住「库被单独拿走时看出取值」，但挡不住「拿着
  索引密钥离线枚举四个候选」—— 正是 gender 不建索引的理由：建了才等于把候选集写在
  纸上。

  --- 新旧两列并存的过渡期（本模块的读法）---
  新旧两列并存的过渡期（本模块的读法）
  ---
  加列与删列之间有一段窗口：旧列（明文）仍在，新列（`*_enc`）逐步回填。于是读取
  遵循一条固定的优先级：

     1. `*_enc` 是密文 -> 解开，用其；
    2. `*_enc` 为空 -> 用旧列（回填尚未覆盖该行）；
    3. `*_enc` 非空但不是密文 -> 视为异常，按明文用并打警告（不抛）。

   第 3 条刻意不抛：一个坏掉的新列不该让整页打不开。也不该被静默忽略 —— 所以留
  一行告警。旧列被删掉之后第 2、3 条自然失效，届时本模块只剩一条路径。
*/

/**
 * 一列受保护字段的描述。
 *
 * `key` 是新列在 drizzle 里的属性名（`signatureEnc` 一类），`plainKey` 是旧列的
  * 属性名。两者都写在上面，是为了让「封装哪一列、解开哪一列」只有一处定义 ——
  * 回填脚本、探针、清点与重写都从该表派生。
 */
export type UserProtectedField = {
  /** 稳定标识，出现在探针与日志里。 */
  id: string;
  /** 面向用户的名字。 */
  label: string;
  /** 一句话说明。 */
  description: string;
  /** 新列（密文）在 `users` 行上的属性名。 */
  key: "signatureEnc" | "genderEnc" | "genderCustomEnc" | "websiteNameEnc" | "websiteUrlEnc" | "githubUsernameEnc" | "discordIdEnc";
  /** 旧列（明文）在 `users` 行上的属性名。 */
  plainKey: "signature" | "gender" | "genderCustom" | "websiteName" | "websiteUrl" | "githubUsername" | "discordId";
};

export const USER_PROTECTED_FIELDS: readonly UserProtectedField[] = [
  {
    id: "signature",
    label: "个性签名",
    description: "个人资料页上的一段自我介绍。",
    key: "signatureEnc",
    plainKey: "signature",
  },
  {
    id: "gender",
    label: "性别",
    description: "公开档案里的性别档位。只加密，不建索引。",
    key: "genderEnc",
    plainKey: "gender",
  },
  {
    id: "gender_custom",
    label: "性别认同自述",
    description: "选择自我性别认同档位时填写的文本。",
    key: "genderCustomEnc",
    plainKey: "genderCustom",
  },
  {
    id: "website_name",
    label: "个人网站名称",
    description: "个人网站卡片上显示的名字。",
    key: "websiteNameEnc",
    plainKey: "websiteName",
  },
  {
    id: "website_url",
    label: "个人网站地址",
    description: "个人网站的链接。",
    key: "websiteUrlEnc",
    plainKey: "websiteUrl",
  },
  {
    id: "github_username",
    label: "GitHub 用户名",
    description: "用于拼出 GitHub 主页链接。",
    key: "githubUsernameEnc",
    plainKey: "githubUsername",
  },
  {
    id: "discord_id",
    label: "Discord ID",
    description: "用于拼出 Discord 主页链接的 snowflake。",
    key: "discordIdEnc",
    plainKey: "discordId",
  },
] as const;

/** 解开之后的七个值。键是 `id`。 */
export type OpenedUserFields = Record<string, string | null>;

/* --- 写：封装 --- */

/**
 * 把七个明文字段封装成可以直接写进 `*_enc` 列的形状（`null` 原样保留）。
 *
 * 调用方仍然要写旧列。加列与删列之间旧列是数据库 CHECK 与成对约束认识的形状
 * （`gender` 仍是 NOT NULL、网站名与地址还有成对约束），停写旧列要等人工切换。
 * 也就是说本函数只负责「多写一份密文」，不负责替换。
 */
export async function sealUserProtectedFields(
  values: Partial<Record<UserProtectedField["plainKey"], string | null>>,
): Promise<Partial<Record<UserProtectedField["key"], string | null>>> {
  const sealed: Partial<Record<UserProtectedField["key"], string | null>> = {};

  for (const field of USER_PROTECTED_FIELDS) {
    /*
        入参里无该项则跳过，不要当成 null。

        回填脚本一次只补「旧列有值、新列为空」的相应几列；若把没传的项按 null 处理，
        会把同一行里已经填好的密文列抹掉，属静默的数据损失。
    */
    if (!(field.plainKey in values)) continue;

    const plain = values[field.plainKey] ?? null;
    sealed[field.key] = plain === null ? null : await sealValue("data", plain);
  }

  return sealed;
}

/* --- 读：解开 --- */

/**
 * 解开一行里的七个字段。
 *
 * 优先级见文件头：密文优先，为空退回旧列，非密文的非空值按明文用并告警。
 */
export async function openUserProtectedFields(
  row: User,
): Promise<OpenedUserFields> {
  const opened: OpenedUserFields = {};

  for (const field of USER_PROTECTED_FIELDS) {
    const stored = row[field.key] as string | null;

    if (stored === null) {
      opened[field.id] = (row[field.plainKey] as string | null) ?? null;
      continue;
    }

    if (looksLegacySealed(stored)) {
      /*
        `enc:v1:` 是已经弃用的格式，本版本不兼容读取（与 lib/keyring/seal.ts 口径
         一致）。只可能来自手工改库或一次失败的迁移，所以此处也不抛：退回旧列，
        让页面照常打开。
      */
      console.warn(
        `[users] ${field.key} 是已弃用的 enc:v1 密文，本次退回旧列读取。`,
      );
      opened[field.id] = (row[field.plainKey] as string | null) ?? null;
      continue;
    }

    if (!looksSealedData(stored)) {
      console.warn(
        `[users] ${field.key} 非空但不是密文，按明文处理 —— 不该出现在库里。`,
      );
      opened[field.id] = stored;
      continue;
    }

    opened[field.id] = await openValue(stored);
  }

  /*
    gender 要能塞回枚举列的类型。解开出来的串若不在取值表里（手工改库，或者未来
     删掉某一档），退回旧列而不把该值往上层送 —— 上层按枚举渲染，一个不认识的
    取值会在界面上变成一个空白档位。
  */
  if (
    typeof opened.gender === "string" &&
    !genderSchema.safeParse(opened.gender).success
  ) {
    console.warn("[users] genderEnc 解开后不是合法档位，退回旧列读取。");
    opened.gender = row.gender;
  }

  return opened;
}

/**
 * 把解开出来的值放回旧列的名字上，返回一份新行。
 *
  * 如此调用方（页面、投影、目录）继续读 `user.signature` / `user.gender`，一行都
  * 不用改字段名 —— 旧列被删掉之后，改的也只有本模块。
 */
export function withOpenedUserFields(row: User, opened: OpenedUserFields): User {
  /*
     键是 `USER_PROTECTED_FIELDS` 里的 `id`（snake_case），不是旧列的属性名
    （camelCase）。写错的表现不是报错，而是读出来全是 null —— 探针的读回路断言
     第一次执行就把该条抓出来了。
  */
  return {
    ...row,
    signature: (opened.signature as string | null) ?? null,
    gender: (opened.gender as User["gender"]) ?? row.gender,
    genderCustom: (opened.gender_custom as string | null) ?? null,
    websiteName: (opened.website_name as string | null) ?? null,
    websiteUrl: (opened.website_url as string | null) ?? null,
    githubUsername: (opened.github_username as string | null) ?? null,
    discordId: (opened.discord_id as string | null) ?? null,
  };
}

/* --- 邮箱：比上面七列多一条盲索引 --- */

/*
  邮箱与该七列的形状不同，所以单独一组函数：

    · 其要能按值查（登录、注册查重、找回密码、后台检索），而密文每次都不一样
      —— 于是另存一列盲索引值，唯一索引建在索引列上；
    · 其的唯一性在过渡期有两条约束同时生效：旧的 `lower(email)` 与新的
      `users_email_index_unique`（部分唯一）。两条都留着，切换迁移才 drop 旧的。

   字典与状态码的代价见 `lib/keyring/blind-index.ts`：索引值不可逆，但泄露
  等值模式，而且低熵值可被持有主密钥的人离线枚举。
*/

/**
 * 邮箱列的坐标。`namespace` 参与 HMAC，上线后不可更改。
 */
export const USER_EMAIL = {
  plainKey: "email",
  key: "emailEnc",
  indexKey: "emailIndex",
  namespace: "users.email",
} as const;

/**
 * 一个邮箱的盲索引值；算不出来（主密钥没配）时返回 `null`。
 *
 * 调用方拿到 `null` 必须退回旧明文列 —— 主密钥没配只该表现为「查得慢一点」，
 * 不该表现为「登不进来」。
 */
export function emailIndexOf(email: string): string | null {
  return tryBlindIndex(USER_EMAIL.namespace, email);
}

/** 封装邮箱：一次给出 `email_enc` 与 `email_index` 两列的值。 */
export async function sealUserEmail(
  email: string,
): Promise<{ emailEnc: string; emailIndex: string | null }> {
  return {
    emailEnc: await sealValue("data", email),
    emailIndex: emailIndexOf(email),
  };
}

/**
 * 解开一个邮箱值。密文为空时退回明文列 —— 参数是两个原始列值，所以本函数也能用在
 * `email_verifications` 该类全行不在 User 形状里的地方。
 */
export async function openEmailValue(
  encrypted: string | null,
  plain: string | null,
): Promise<string | null> {
  if (encrypted === null) return plain;

  if (looksLegacySealed(encrypted)) {
    console.warn("[users] 邮箱是已弃用的 enc:v1 密文，本次退回旧列读取。");
    return plain;
  }

  if (!looksSealedData(encrypted)) {
    console.warn("[users] 邮箱非空但不是密文，按明文处理 —— 不该出现在库里。");
    return encrypted;
  }

  return openValue(encrypted);
}

/** 解开一行用户的邮箱。邮箱在库里是 NOT NULL，所以回退值一定有。 */
export async function openUserEmail(row: User): Promise<string> {
  return (await openEmailValue(row.emailEnc, row.email)) ?? row.email;
}

/** 读一整行：解开七个公开档案字段与邮箱，全部放回旧列的名字。 */
export async function openUserRow(row: User): Promise<User> {
  const opened = withOpenedUserFields(row, await openUserProtectedFields(row));

  return { ...opened, email: await openUserEmail(row) };
}

/* --- 口令散列（第三批） --- */

/*
  口令与上面上述字段的差别只有一条：解不开时不能让调用方以为「口令错」。

  所以此处不返回 `string | null`，而是四态。多出来的该态（密钥不可用）是该批
  唯一真风险：数据钥匙解不开时 `openValue` 会抛，而若把抛出去的异常吞掉当成
  「散列不对」，站长会在锁定态看到「用户名或密码不正确」，并一路去查口令 ——
  实际原因与口令毫无关系。宁可显式多一态。
*/
export type OpenedPasswordHash =
  /* 无本地口令（纯 OIDC 账号）：两列都空。 */
  | { kind: "none" }
  /* 明文 scrypt 散列（回填尚未覆盖该行，或手工写入）。 */
  | { kind: "plaintext"; hash: string }
  /** 密文解开成功。 */
  | { kind: "sealed"; hash: string }
  /** 密文在，但此刻打不开（数据钥匙没解锁、主密钥换了、或密文被改坏）。 */
  | { kind: "unavailable"; reason: string };

/** 封装一条口令散列，供 `password_hash_enc` 列写入。 */
export async function sealPasswordHash(hash: string): Promise<string> {
  return sealValue("data", hash);
}

/**
 * 解开一行的口令散列。判据只认前缀：以 `enc:v2:` 开头才是密文，其余按明文散列用
 * （并告警）—— 回填窗口内旧行仍是明文，该正是过渡期的定义。
 *
 * 本函数不抛：任何解不开的情况都落进 `unavailable`，由调用方决定怎么答。
 */
export async function openPasswordHash(row: User): Promise<OpenedPasswordHash> {
  const stored = row.passwordHashEnc;

  if (stored === null) {
    if (row.passwordHash === null) return { kind: "none" };
    return { kind: "plaintext", hash: row.passwordHash };
  }

  if (looksLegacySealed(stored)) {
    /*
      `enc:v1:` 是已弃用的格式，本版本不兼容读取。退回明文列并告警 —— 该态不算
      unavailable：旧列里的散列是能用的，不该因此拒绝登录。
    */
    console.warn("[users] 口令密文是已弃用的 enc:v1，退回明文散列读取。");

    return row.passwordHash === null
      ? { kind: "unavailable", reason: "enc:v1 且明文列为空" }
      : { kind: "plaintext", hash: row.passwordHash };
  }

  if (!looksSealedData(stored)) {
    console.warn("[users] 口令密文列非空但不是密文，按明文散列处理。");
    return { kind: "plaintext", hash: stored };
  }

  try {
    return { kind: "sealed", hash: await openValue(stored) };
  } catch (error) {
    return {
      kind: "unavailable",
      reason: error instanceof Error ? error.message : String(error),
    };
  }
}

/* 一行现在算不算「有本地口令」。两个投影共用，避免判据在两处漂移。 */
export function hasLocalPassword(row: User): boolean {
  return row.passwordHash !== null || row.passwordHashEnc !== null;
}
