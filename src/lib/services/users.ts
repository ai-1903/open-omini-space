import "server-only";

import { and, count, eq, isNotNull, isNull, lte, min, ne, or, sql } from "drizzle-orm";
import { z } from "zod";

import { checkPasswordStrength, hashPassword, verifyPassword } from "@/lib/auth/password";
import {
  blockedStatusMessage,
  isUserStatus,
  statusBlocksSignIn,
  USER_STATUS_META,
} from "@/lib/auth/user-status";
import { USER, type UserContract } from "@/lib/data/collections";
import { project } from "@/lib/data/project";
import { db } from "@/lib/db";
import {
  users,
  userRoleEnum,
  type User,
  type UserGender,
  type UserRole,
  type UserStatus,
} from "@/lib/db/schema";
import {
  fail,
  isPgError,
  ok,
  validationFailure,
  violatedConstraint,
  type ActionResult,
} from "@/lib/errors";
import { logOperation } from "@/lib/logs/write";
import { openValue, sealValue } from "@/lib/keyring";
import { looksSealedData, readKeyId } from "@/lib/keyring/seal";
import { recordEvent } from "@/lib/services/security-events";
import {
  emailIndexOf,
  hasLocalPassword,
  openUserEmail,
  openPasswordHash,
  openUserRow,
  sealPasswordHash,
  sealUserEmail,
  sealUserProtectedFields,
  USER_PROTECTED_FIELDS,
} from "@/lib/services/user-protected-fields";
import {
  discordIdSchema,
  emailSchema,
  genderCustomSchema,
  genderSchema,
  githubUsernameSchema,
  nicknameSchema,
  registerSchema,
  signatureSchema,
  usernameSchema,
  websiteNameSchema,
  websiteUrlSchema,
} from "@/lib/validation/auth";

/**
 * 用户数据访问。
 *
 * 所有 SQL 都在这里；组件和 action 通过这些函数操作数据。
 */

/**
 * 裁剪成可以安全送到前端的形状。
 *
 * ── 这个形状**搬到了契约里**（`collections.ts` 的 `USER` / `UserContract`）────
 * 它从前是 `lib/db/schema.ts` 里的 `PublicUser`。搬走的理由与它自己的判据是同一条：
 * 那是**对外形状**，不是表结构。表怎么改，改动止步于 `adapters.ts`；而这个形状
 * 由契约拥有，将来给 `users` 加一列时，它不会自动出现在这里 —— 必须有人手动
 * 把它加进 `USER.fields`。搬过来，而不是再写一遍。
 *
 * 裁剪仍然只发生在 `project()` 一处：下面这份「值的形状」（`User` 整行 → 契约要的
 * 那几个键）是这一层的职责，**键的取舍**交给唯一的裁剪点。
 */
export function toPublicUser(user: User): UserContract {
  return project(USER, {
    id: user.id,
    uid: user.uid,
    username: user.username,
    nickname: user.nickname,
    avatarUrl: user.avatarUrl,
    role: user.role,
  });
}

/* -------------------------------------------------------------------------- */
/* 查询                                                                        */
/* -------------------------------------------------------------------------- */

/* --- 公开档案七列的清点与重写（轮换用）--- */

/*
  注意：该两个函数住在用户中心的服务层，不在 user-protected-fields.ts。
  pnpm check:identity 的规矩是「用户数据只能经 lib/services/users.ts 或
  lib/auth/ 访问」，别处一律不许直接 .from(users) / .update(users)。字段清单
  与封装、解开仍在 user-protected-fields.ts，SQL 在本层。
*/

/**
 * 公开档案七列里，每个 keyId 各有几个值仍在使用。
 *
 * 轮换的清点必须覆盖该七列，否则重演「漏算域导致旧代钥匙永远删不掉」缺陷。
 */
/* --- 邮箱的受保护域（批次 2 补齐）--- */

/*
   邮箱该两列曾经漏在注册表可达范围之外（独立推导 + 实核在 T19 抓到）：

    · `USER_PROTECTED_FIELDS` 只有批次 1 的七列，而邮箱走的是 sealUserEmail /
      openUserEmail 该条独立链路，注册表里一处都没引用；
    · 后果不是「数字少一个」：轮换的退役闸门是注册表驱动的 —— 某一代钥匙上只
      存着邮箱密文时，闸门数到 0 就会允许删该代，而 email_enc 仍引用其，
      上述邮箱永久打不开。

  邮箱在两张表上各有一列，所以各有一份清点与重写：users 一份、
  email_verifications 一份（后者行短命，但同样要能计与迁）。
*/

/* `users.email_enc` 里每个 keyId 各还有几个值在用。 */
export async function countUserEmailSealedByKeyId(): Promise<Map<string, number>> {
  const counts = new Map<string, number>();

  const rows = await db
    .select({ value: users.emailEnc })
    .from(users)
    .where(isNotNull(users.emailEnc));

  for (const row of rows) {
    const value = row.value as string | null;
    if (value === null || !looksSealedData(value)) continue;

    const keyId = readKeyId(value);
    counts.set(keyId, (counts.get(keyId) ?? 0) + 1);
  }

  return counts;
}

/** 把 `users.email_enc` 里未用当前代封存的值逐个改写成当前代。 */
export async function reencryptUserEmailSealedToCurrent(
  currentKeyId: string,
): Promise<{ rewritten: number; alreadyCurrent: number }> {
  let rewritten = 0;
  let alreadyCurrent = 0;

  const rows = await db
    .select({ id: users.id, value: users.emailEnc })
    .from(users)
    .where(isNotNull(users.emailEnc));

  for (const row of rows) {
    const value = row.value as string | null;

    if (value === null || !looksSealedData(value)) continue;

    if (readKeyId(value) === currentKeyId) {
      alreadyCurrent += 1;
      continue;
    }

    const plaintext = await openValue(value);
    await db
      .update(users)
      .set({ emailEnc: await sealValue("data", plaintext) })
      .where(eq(users.id, row.id));

    rewritten += 1;
  }

  return { rewritten, alreadyCurrent };
}

/* 是否还有「旧形态」的成员邮箱：邮箱非空、密文为空。存在性查询。 */
export async function hasPendingUserEmailEncryption(): Promise<boolean> {
  const [row] = await db
    .select({ id: users.id })
    .from(users)
    .where(and(isNotNull(users.email), isNull(users.emailEnc)))
    .limit(1);

  return row !== undefined;
}

/* --- 口令散列的受保护域（第三批）--- */

/*
  口令散列和上面七列同属「成员」该域，但其的读法与清点单独成对函数：其的旧形态
  判据是「散列非空、密文为空」，而清点只看密文列。
*/

/**
 * 口令散列里，每个 keyId 各还有几个值在用其。
 *
 * 轮换清点必须覆盖其，否则重演「漏算域导致旧代钥匙永远删不掉」。
 */
export async function countPasswordHashSealedByKeyId(): Promise<Map<string, number>> {
  const counts = new Map<string, number>();

  const rows = await db
    .select({ value: users.passwordHashEnc })
    .from(users)
    .where(isNotNull(users.passwordHashEnc));

  for (const row of rows) {
    const value = row.value as string | null;
    if (value === null || !looksSealedData(value)) continue;

    const keyId = readKeyId(value);
    counts.set(keyId, (counts.get(keyId) ?? 0) + 1);
  }

  return counts;
}

/** 把口令散列里未用当前代封存的值逐个改写成当前代。只写密文列。 */
export async function reencryptPasswordHashSealedToCurrent(
  currentKeyId: string,
): Promise<{ rewritten: number; alreadyCurrent: number }> {
  let rewritten = 0;
  let alreadyCurrent = 0;

  const rows = await db
    .select({ id: users.id, value: users.passwordHashEnc })
    .from(users)
    .where(isNotNull(users.passwordHashEnc));

  for (const row of rows) {
    const value = row.value as string | null;

    if (value === null || !looksSealedData(value)) continue;

    if (readKeyId(value) === currentKeyId) {
      alreadyCurrent += 1;
      continue;
    }

    const plaintext = await openValue(value);
    const resealed = await sealValue("data", plaintext);

    await db
      .update(users)
      .set({ passwordHashEnc: resealed })
      .where(eq(users.id, row.id));

    rewritten += 1;
  }

  return { rewritten, alreadyCurrent };
}

/**
 * 还有无「旧形态」的口令散列：散列非空、密文为空。
 *
 *  存在性查询（`limit 1`），不是 count：判定器会在每次后台请求上执行一遍。
 * 全新安装无任何旧形态的行 -> 假。
 */
export async function hasPendingPasswordHashEncryption(): Promise<boolean> {
  const [row] = await db
    .select({ id: users.id })
    .from(users)
    .where(and(isNotNull(users.passwordHash), isNull(users.passwordHashEnc)))
    .limit(1);

  return row !== undefined;
}

export async function countUserSealedByKeyId(): Promise<Map<string, number>> {
  const counts = new Map<string, number>();

  for (const field of USER_PROTECTED_FIELDS) {
    const rows = await db
      .select({ value: users[field.key] })
      .from(users)
      .where(isNotNull(users[field.key]));

    for (const row of rows) {
      const value = row.value as string | null;
      if (value === null || !looksSealedData(value)) continue;

      const keyId = readKeyId(value);
      counts.set(keyId, (counts.get(keyId) ?? 0) + 1);
    }
  }

  return counts;
}

/**
 * 把该七列里不是用当前代钥匙加密的值逐个改写成当前代。
 *
 * 与设置域、身份域两份同三条性质：逐条、幂等、可重放。只写 `*_enc` 列 —— 旧列
 * 是明文的投影，不参与轮换。
 *
 * `*_enc` 非空但不是密文时跳过：该行要等回填脚本处理，重写等于把一个来路不明的
 * 值重新封装，而其原本是什么无从判断。
 */
export async function reencryptUserSealedToCurrent(
  currentKeyId: string,
): Promise<{ rewritten: number; alreadyCurrent: number }> {
  let rewritten = 0;
  let alreadyCurrent = 0;

  for (const field of USER_PROTECTED_FIELDS) {
    const rows = await db
      .select({ id: users.id, value: users[field.key] })
      .from(users)
      .where(isNotNull(users[field.key]));

    for (const row of rows) {
      const value = row.value as string | null;

      if (value === null || !looksSealedData(value)) continue;

      if (readKeyId(value) === currentKeyId) {
        alreadyCurrent += 1;
        continue;
      }

      /*
        顺序与别处一致：先解开、再重新封装，两步都成功才写回。中间抛错时该行保持
        原样，仍然由旧代锁着 —— 安全的失败方向。
      */
      const plaintext = await openValue(value);
      const resealed = await sealValue("data", plaintext);

      await db
        .update(users)
        .set({ [field.key]: resealed })
        .where(eq(users.id, row.id));

      rewritten += 1;
    }
  }

  return { rewritten, alreadyCurrent };
}

export async function getDelegatedUserProfile(id: string): Promise<UserContract | null> {
  if (!z.uuid().safeParse(id).success) return null;

  const [profile] = await db.select({
    id: users.id,
    uid: users.uid,
    username: users.username,
    nickname: users.nickname,
    avatarUrl: users.avatarUrl,
    role: users.role,
  }).from(users).where(and(eq(users.id, id), eq(users.status, "active"))).limit(1);
  return profile ? project(USER, profile) : null;
}

export async function getUserById(id: string): Promise<User | null> {
  if (!z.uuid().safeParse(id).success) return null;

  const [row] = await db.select().from(users).where(eq(users.id, id)).limit(1);

  /*
    读出来就把受保护的七列解开（见 user-protected-fields.ts）。放在本层而不是每个
    页面各做一次：漏掉一处的表现是界面上出现一串 enc:v2:，而该漏在旧列被删掉之后
    才显形。
  */
  return row ? await openUserRow(row) : null;
}

/**
 * 按用户名或邮箱查找，两种情况都不区分大小写。
 *
 * 唯一索引建在 `lower(username)` 上，这里的查询必须同样小写化，否则索引
 * 用不上，而且 `Alice` 与 `alice` 会被当成两个不同的账号。
 */
export async function findUserByLogin(identifier: string): Promise<User | null> {
  const normalized = identifier.trim().toLowerCase();
  if (normalized === "") return null;

  const index = emailIndexOf(normalized);

  /*
    第一段：按盲索引找。已经回填的行都走该条，其不依赖旧明文列。
  */
  if (index !== null) {
    const [byIndex] = await db
      .select()
      .from(users)
      .where(
        or(
          sql`lower(${users.username}) = ${normalized}`,
          eq(users.emailIndex, index),
        ),
      )
      .limit(1);

    if (byIndex) return { ...byIndex, email: await openUserEmail(byIndex) };
  }

  /*
    第二段：按旧明文列找。未回填的行（email_index 为空）靠该条照旧能登录、
    能查到 —— 加列与回填之间上述行不能因此登不进来。

     此处只解 email，不解该七个公开档案字段：每个调用方都要 email（找回
    密码该几处拿其与输入的地址比、发信也用其），而七个字段只有档案页要用 ——
    登录热路径不为用不到的字段付解密开销。

     行查不到时的失败路径不做任何解密，所以「该账号在不在」的判据与
    解密成本都跟以前一样，无多出枚举信号。
  */
  const [row] = await db
    .select()
    .from(users)
    .where(
      or(
        sql`lower(${users.username}) = ${normalized}`,
        sql`lower(${users.email}) = ${normalized}`,
      ),
    )
    .limit(1);

  return row ? { ...row, email: await openUserEmail(row) } : null;
}

/**
 * 按 `sso_id` 查人。
 *
 * ── 谁用它 ──────────────────────────────────────────────────────────────
 * **本站作为身份中心时的自调用回调**（`api/identity/federation/callback`）。
 * 那种情况下 ID Token 的 `sub` 就是本站发给这个人的 `sso_id`
 * （见 `oauth/jwt.ts` 的 `IdTokenClaims.sub` 与 `schema.ts` 里那一列上
 * 「留给未来的统一登录」那句注释）—— 令牌是我们自己签的、用我们自己的 JWKS
 * 验的，所以这个 `sub` 是一个**我们已经信得过的**内部标识，而不是远端来的输入。
 *
 * ⚠️ **它刻意不查任何状态**（封禁、激活）。与 `getUserById` 同一条分工：
 * 这里只回答「这个标识对应谁」，「他现在能不能登录」由调用方判 —— 少了那道判断
 * 的后果很具体，见 callback 里那段注释。
 *
 * ⚠️ **不要拿它当远端登录的认人方式。** 远端的 `sub` 与本站的 `sso_id` 是两套
 * 无关的命名空间，拿远端 `sub` 来查这一列只会查不到人。远端那条路走 JIT
 * （`findOrCreateLocalUser`）。
 */
export async function findUserBySsoId(ssoId: string): Promise<User | null> {
  // 这一列是 uuid。传进来一个非 uuid（比如远端那套别的形状的 sub）时直接返回
  // null，而不是让 Postgres 在参数解析那一步抛 `22P02` —— 那条错误从调用点看
  // 是「查不到人」与「数据库炸了」混在一起。
  if (!z.uuid().safeParse(ssoId).success) return null;

  const [row] = await db
    .select()
    .from(users)
    .where(eq(users.ssoId, ssoId))
    .limit(1);

  return row ?? null;
}

/* */
/* 身份锚点（主站自动绑定用）                                                  */
/* */

/**
 * 该用户的身份锚点。`null` = 查不到该人。
 *
 *
 *  为什么单独开一个函数，而不是让身份中心读 `users.sso_id`
 *
 * 「全部的用户数据经用户中心自身的对外 API 模块访问」是站主定的边界，`check:identity`
 * 把其落成了硬规则：`lib/identity/` 不能直接查 `users`。主站自动绑定该条路
 * 需要读该列 —— 于是其必须由用户中心提供一个最小形状的读口，而不是让
 * 身份中心自身写一条 select。
 *
 * ── 为什么只有一列，而不是把全行带出去
 * 调用方要的只有「该人跨站的身份标识」。邮箱、口令散列、状态都与他无关 ——
 * 一个只返回需要的该列的接口，没法被误用成「顺带把用户表读出去」。
 * 见 `toPublicUser()` 上面该段「显式挑字段」的同一条理由。
 *
 * `ssoId` 是 uuid 且 `notNull`，但查询仍然先挡非 uuid：该函数会被
 * 会话流程调用，而一个坏 id 让其走到 Postgres 参数解析该步会抛 `22P02` ——
 * 该是「数据库炸了」与「查不到」混在一起。与 `getUserById` 同一条判据。
 */
export async function getUserIdentityAnchor(
  userId: string,
): Promise<{ ssoId: string } | null> {
  if (!z.uuid().safeParse(userId).success) return null;

  const [row] = await db
    .select({ ssoId: users.ssoId })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);

  return row ?? null;
}

/**
 * 全站用户的身份锚点，供主站模式的存量回填使用。
 *
 * ── 为什么不叫 `listUsersForAdmin`
 * 该函数返回的是后台界面的形状（邮箱、公开档案七列、口令有无……）。回填
 * 只要「id + ssoId」两列，用一个更窄的口径能保证该数据不会从回填脚本漏到别的
 * 地方去（其无任何可展示的用户信息）。
 *
 * ── 为什么排除 `deleted`
 * 已注销的账号不能登录，也不会再走任何登录路径 —— 给上述情形建绑定行是无效数据，
 * 而且清理注销账号时还要多删一张表的行。`banned` / `suspended` 不排除：上述情形
 * 可能被管理员恢复，而恢复之后不该再补一遍绑定。
 *
 * 不分页（个人站点用户数以十计，见 `listUsersForAdmin` 该段同样的判断）。
 * 回填脚本一次读完，把「谁还没绑」的判据留在身份中心该侧（其才知道 issuer）。
 */
export async function listUserIdentityAnchors(): Promise<
  { userId: string; ssoId: string }[]
> {
  const rows = await db
    .select({ userId: users.id, ssoId: users.ssoId })
    .from(users)
    .where(ne(users.status, "deleted"))
    .orderBy(users.uid);

  return rows;
}

/**
 * 系统里是否已经存在管理员。
 *
 * OOBE 与后台登录页都靠它判断该走哪条路径。
 */
export async function hasAdmin(): Promise<boolean> {
  const [row] = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.role, "admin"))
    .limit(1);

  return Boolean(row);
}

/** 第一个管理员，用于后台登录页显示头像。 */
export async function getPrimaryAdmin(): Promise<User | null> {
  const [row] = await db
    .select()
    .from(users)
    .where(eq(users.role, "admin"))
    .orderBy(users.uid)
    .limit(1);

  return row ?? null;
}

/**
 * 一共有几个用户。
 *
 * 身份中心的仪表盘要显示这个数，而它**不能自己去数** —— 站主定的边界是
 * 「全部的用户数据经用户中心自己的对外 API 模块访问」，所以数数这件事也得由这边提供。
 * 它在 `lib/identity/directory.ts` 里被转手一次（那边是对外的唯一出口，自己不写 SQL）。
 *
 * 没有筛选条件：仪表盘问的是「站上有多少人」，不是「有多少编辑者」。
 */
export async function countUsers(): Promise<number> {
  const [row] = await db.select({ total: count() }).from(users);

  return row?.total ?? 0;
}

/**
 * 最早注册用户的创建时间，用于站点年龄统计。
 *
 * 站点统计在只读事务里取快照，因此允许传入同一个事务读取，避免跨连接看见
 * 不同时间点的数据。
 */
export async function getEarliestUserCreatedAt(
  reader: typeof db | Parameters<Parameters<typeof db.transaction>[0]>[0] = db,
): Promise<Date | null> {
  const [row] = await reader.select({ first: min(users.createdAt) }).from(users);

  return row?.first ?? null;
}

/* -------------------------------------------------------------------------- */
/* 注册                                                                        */
/* -------------------------------------------------------------------------- */

export async function registerUser(
  input: unknown,
  options?: { role?: UserRole; status?: UserStatus },
): Promise<ActionResult<UserContract>> {
  const parsed = registerSchema.safeParse(input);
  if (!parsed.success) return validationFailure(parsed.error);

  const data = parsed.data;

  // 口令强度是独立于"输入形状"的业务规则，单独检查。
  const weak = checkPasswordStrength(data.password);
  if (weak) {
    return fail("VALIDATION", weak, { password: [weak] });
  }

  // 先查一次给出友好的字段级提示；真正的唯一性由数据库唯一索引保证 ——
  // 这里查到"没有"到插入之间仍有竞态，靠下面的 23505 捕获兜底。
  const existing = await findUserByLogin(data.username);
  if (existing) {
    const field =
      existing.username.toLowerCase() === data.username.toLowerCase()
        ? "username"
        : "email";
    return fail("VALIDATION", "该账号已存在。", {
      [field]: [
        field === "username" ? "此用户名已被占用。" : "此邮箱已被注册。",
      ],
    });
  }

  const byEmail = await db
    .select({ id: users.id })
    .from(users)
    .where(sql`lower(${users.email}) = ${data.email}`)
    .limit(1);

  if (byEmail.length > 0) {
    return fail("VALIDATION", "该邮箱已被注册。", {
      email: ["此邮箱已被注册。"],
    });
  }

  /*
    散列算在此处而不是插值里：`password_hash` 与 `password_hash_enc` 两列要写
    同一个散列（过渡期双写），算一次、用两次。
  */
  const passwordHash = await hashPassword(data.password);

  try {
    const [row] = await db
      .insert(users)
      .values({
        username: data.username,
        email: data.email,
        ...(await sealUserEmail(data.email)),
        nickname: data.nickname,
        passwordHash,
        passwordHashEnc: await sealPasswordHash(passwordHash),
        role: options?.role ?? "user",
        /*
          注册时的初始状态由调用方决定：开了「强制注册时验证」时传 `pending`，
          其余情况仍为 `active`。默认 active 是安全的方向 —— 邮箱策略关着时，
          一个刚注册的账号本来就该能用。
        */
        status: options?.status ?? "active",
      })
      .returning();

    return ok(toPublicUser(row));
  } catch (error) {
    const constraint = isPgError(error) ? violatedConstraint(error) : null;

    if (constraint === "users_username_lower_unique") {
      return fail("VALIDATION", "该用户名已被占用。", {
        username: ["此用户名已被占用。"],
      });
    }

    if (
      constraint === "users_email_lower_unique" ||
      constraint === "users_email_index_unique"
    ) {
      return fail("VALIDATION", "该邮箱已被注册。", {
        email: ["此邮箱已被注册。"],
      });
    }

    throw error;
  }
}

/* -------------------------------------------------------------------------- */
/* 登录                                                                        */
/* -------------------------------------------------------------------------- */

/**
 * 一个**永远校验不通过**的假散列。
 *
 * 用户不存在时也要跑一次它，让「用户不存在」与「密码错误」的耗时接近 ——
 * 否则响应时间本身就是一个账号枚举接口。
 *
 * ⚠️ **两处用到它**（用户不存在 / 用户没有本地口令），必须是同一份常量。
 * 抄成两段字符串的话，改了其中一处，两条路径的耗时就不再相等 ——
 * 而这段代码的全部目的就是让它们相等。
 */
const DUMMY_PASSWORD_HASH = "scrypt$16384$8$1$AAAAAAAAAAAAAAAAAAAAAA==$AAAA";

/**
 * 登录失败的内部分档。
 *
 * 该分档不能出现在给用户的响应里。用户不存在与口令错误共用一句话，是防账号
 * 枚举的判据强制的（见 `authenticate` 的注释）。分档只走回调交给审计日志 ——
 * 有了该回调，事后才分得清「有人在撞库」与「一个被停用的老账号在重试」。
 */
export type AuthFailureReason =
  | "unknown_identifier"
  | "no_local_password"
  | "bad_password"
  | "disabled"
  /*
    口令密文打不开（数据钥匙没解锁、主密钥换了、密文被改坏）。**与 bad_password
    分开**：答「口令错」会把排查引到口令上，而原因与口令无关。
  */
  | "hash_unavailable";

/**
 * 校验凭据。
 *
 * 用户不存在与密码错误返回同一条消息：把两者区分开等于提供了一个账号枚举
 * 接口，攻击者可以借此确认哪些用户名真实存在。
 *
 * `onFailure` 是给审计日志用的分档回调：回调拿到的原因只进日志，与返回值里
 * 该句千篇一律的话互不影响。
 */
export async function authenticate(
  identifier: string,
  password: string,
  onFailure?: (reason: AuthFailureReason) => void,
): Promise<ActionResult<UserContract>> {
  const user = await findUserByLogin(identifier);

  if (!user) {
    // 仍然跑一次哈希校验，让"用户不存在"和"密码错误"的耗时接近，避免通过
    // 响应时间反推账号是否存在。
    await verifyPassword(password, DUMMY_PASSWORD_HASH);
    onFailure?.("unknown_identifier");
    return fail("VALIDATION", "用户名或密码不正确。");
  }

  const openedHash = await openPasswordHash(user);

  /*
     密文打不开该档（第三批的唯一真风险）：密文在，但此刻解不开。

    绝不能落进下面「口令错误」该档 —— 该不是口令的问题，答错了会把排查引到
    口令上；也绝不能让其抛成 500。仍然执行一次假散列，与其其失败分支保持同样的
    耗时结构（否则该档会成为新的账号类型信号）。
  */
  if (openedHash.kind === "unavailable") {
    await verifyPassword(password, DUMMY_PASSWORD_HASH);
    onFailure?.("hash_unavailable");
    return fail("FORBIDDEN", "站点当前处于锁定状态，请先解锁后再登录。");
  }

  /*
    纯 OIDC 用户没有本地口令 —— `password_hash` 是从 2026-09-12（统一身份中心）
    起才可空的。**这类账号不能用密码这条路登录**，所以在这里就断掉。

    但**仍然跑一次假哈希**：不跑的话，「账号存在、但走统一登录」这条路径会比
    「密码错误」快得多，响应时间于是又变成一个能分辨账号类型的接口 ——
    与上面那条防枚举的理由逐字相同。
  */
  if (openedHash.kind === "none") {
    await verifyPassword(password, DUMMY_PASSWORD_HASH);
    onFailure?.("no_local_password");
    return fail("VALIDATION", "用户名或密码不正确。");
  }

  const valid = await verifyPassword(password, openedHash.hash);
  if (!valid) {
    onFailure?.("bad_password");
    return fail("VALIDATION", "用户名或密码不正确。");
  }

  if (statusBlocksSignIn(user.status)) {
    /*
       口令是对的、账号被锁定 —— 该档比口令错误重：说明凭据有效，
      而有人在拿一个已经被停用的账号继续尝试。
    */
    onFailure?.("disabled");
    return fail("FORBIDDEN", blockedStatusMessage(user.status));
  }

  return ok(toPublicUser(user));
}

/**
 * 校验当前登录用户的本地密码（用于后台高风险安全操作的二次身份确认）。
 *
 * 严格要求账号存在、未锁定且已设置本地密码；纯 OIDC 无本地密码账号直接拒绝。
 */
export async function verifyUserPasswordById(
  userId: string,
  password: string,
): Promise<ActionResult<true>> {
  const trimmed = password.trim();
  if (trimmed.length === 0) {
    return fail("VALIDATION", "请输入管理员密码。");
  }

  const [user] = await db
    .select()
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);

  if (!user) {
    await verifyPassword(password, DUMMY_PASSWORD_HASH);
    return fail("FORBIDDEN", "当前账号不存在或会话已失效。");
  }

  if (statusBlocksSignIn(user.status)) {
    await verifyPassword(password, DUMMY_PASSWORD_HASH);
    return fail("FORBIDDEN", blockedStatusMessage(user.status));
  }

  const openedHash = await openPasswordHash(user);
  if (openedHash.kind === "unavailable") {
    await verifyPassword(password, DUMMY_PASSWORD_HASH);
    return fail("FORBIDDEN", "站点当前处于锁定状态，请先解锁后再操作。");
  }
  if (openedHash.kind === "none") {
    await verifyPassword(password, DUMMY_PASSWORD_HASH);
    return fail(
      "FORBIDDEN",
      "当前账号未设置本地密码，无法解锁不安全兼容模式。请使用已设置密码的管理员账号操作。",
    );
  }

  const valid = await verifyPassword(password, openedHash.hash);
  if (!valid) {
    return fail("VALIDATION", "管理员密码不正确。");
  }

  return ok(true);
}

/* -------------------------------------------------------------------------- */
/* 更新                                                                        */
/* -------------------------------------------------------------------------- */

/**
 * 建一个**纯 OIDC 用户**（没有本地口令）。
 *
 * ── 为什么它在这里，不在 `lib/identity/` ──────────────────────────────────
 * 因为它是写 `users` 表 —— 用户数据归用户中心，`pnpm check:identity` 会把
 * 别的模块里直接写这张表的代码挑出来。（`lib/identity/jit.ts` 第一版就是那么
 * 写的，守卫当场拦下了。）
 *
 * ── 它与 `registerUser` 的区别只有一个：没有密码 ──────────────────────────
 * 不做强度校验、不做查重（那是调用方的事 —— 它已经从远端拿到了一个「已经
 * 确认过」的身份）。但**仍然走同一张表、同一套唯一约束**，所以一个远端来的
 * 昵称撞上本地用户名时，失败方式与本地注册一模一样。
 *
 * ⚠️ 建出来的账号**不能用密码登录**：`passwordHash` 是 `null`，而
 * `authenticate()` 对这类账号会走「没有本地口令」那条分支并拒绝。
 */
export async function createFederatedUser(input: {
  username: string;
  email: string;
  nickname: string;
}): Promise<User> {
  const [created] = await db
    .insert(users)
    .values({
      username: input.username,
      email: input.email,
      ...(await sealUserEmail(input.email)),
      nickname: input.nickname,
      passwordHash: null,
    })
    .returning();

  return created;
}

/* -------------------------------------------------------------------------- */
/* 绑定缓冲期                                                                  */
/* -------------------------------------------------------------------------- */

/**
 * 这个人的绑定截止时间，没定过就是 `null`。
 *
 * ⚠️ **它只回答「那一列现在是什么」**，不回答「他该不该被锁」—— 那套判定在
 * `lib/identity/binding.ts` 里（它还知道本站是不是从站、他绑没绑过）。
 * 分开的理由是这个文件只管数据，而「该不该锁」是业务。
 */
export async function getBindingDeadline(userId: string): Promise<Date | null> {
  const [row] = await db
    .select({ deadline: users.bindingDeadline })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);

  return row?.deadline ?? null;
}

/**
 * 定下截止时间 —— **但只在它还是空的时候**。
 *
 * ⚠️ `WHERE … IS NULL` 是这个函数存在的全部意义，不是顺手写的防御。
 *
 * 调用它的是登录流程，而登录会并发（同一个人开两个标签页、或者刷新按快一步）。
 * 换成「先 `getBindingDeadline` 判空、再 `update`」的写法，两个请求会同时读到
 * `null`，于是**后到的那个把截止时间又往后推了一次**。单次偏差是几毫秒，
 * 无所谓 —— 但它意味着「每次登录都把 30 天推后一次」这条路径是通的，
 * 哪天有人把这段逻辑挪到「每次访问」上，倒计时就永远不会到期，
 * 而**没有任何地方看得出来**。
 *
 * 所以这里让数据库来判谁先到：返回 `true` 表示**这次是我们定下的**。
 */
export async function setBindingDeadlineIfUnset(
  userId: string,
  deadline: Date,
): Promise<boolean> {
  const updated = await db
    .update(users)
    .set({ bindingDeadline: deadline, updatedAt: new Date() })
    .where(and(eq(users.id, userId), isNull(users.bindingDeadline)))
    .returning({ id: users.id });

  return updated.length > 0;
}

/**
 * 清掉绑定信息 —— 绑定**成功**之后调它。
 *
 * 留着也无害（绑好了的人判定时直接返回 `not_required`，压根不看这一列），
 * 但清掉有两个好处：切换主站之后不会拿旧数据说事，以及**数据库里看得出来
 * 「这个人已经走完了流程」**——排查问题时不用再去 join 一次 `identity_links`。
 */
export async function clearBindingDeadline(userId: string): Promise<void> {
  await db
    .update(users)
    .set({ bindingDeadline: null, updatedAt: new Date() })
    .where(eq(users.id, userId));
}

/* -------------------------------------------------------------------------- */
/* 账号注销                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * 注销冷静期。判定口径的唯一来源。
 *
 * ⚠️ 到期时刻不落库，由「申请时刻 + 这个数」算出来 —— 见
 * `users.deletionRequestedAt` 上面那段：存两列的话，改这个数就得回头重算历史行。
 *
 * 注意：账号设置页与注销二次确认的说明文字里写明了天数（「14 天后自动注销」）。
 * 修改本常量必须同时修改上述两处文案，否则界面承诺的期限与实际删除时刻不一致。
 * 两处落点：`components/account/account-settings-view.tsx` 与
 * `components/account/account-deletion-actions.tsx`。
 */
export const DELETION_GRACE_DAYS = 14;

const MS_PER_DAY = 24 * 60 * 60 * 1000;

/** 到期时刻 = 申请时刻 + 冷静期。纯函数，不查库。 */
export function deletionDueAt(requestedAt: Date): Date {
  return new Date(requestedAt.getTime() + DELETION_GRACE_DAYS * MS_PER_DAY);
}

/**
 * 到期线：申请时刻早于它的，现在就该真删了。
 *
 * 与 `deletionDueAt()` 是同一件事的两面 —— 一个从申请时刻往后推，一个从此刻往前推。
 * **两个函数都在这里**，所以「冷静期这个数怎么参与运算」只有一处实现。
 */
export function deletionCutoff(now: Date = new Date()): Date {
  return new Date(now.getTime() - DELETION_GRACE_DAYS * MS_PER_DAY);
}

/* -------------------------------------------------------------------------- */
/* iCerya ID 的改名间隔                                                        */
/* -------------------------------------------------------------------------- */

/**
 * 两次修改 iCerya ID 之间要隔多久。
 *
 * 这是全项目唯一写下这个数字的地方 —— 校验消息里那个「12 个月」、界面上的
 * 「下一次可修改时间」都由它算出来，谁都不许再写一遍天数。
 *
 * ── 为什么是 365 天，而不是 SQL 的 `interval '1 year'` ────────────────────
 * 与上面 `DELETION_GRACE_DAYS` 同一条判据：常量在 JS 里、判据在 JS 里，就能喂一个
 * 任意的 `now` 做探针。交给数据库算的话，「今年能不能改」这件事只能连上库才验得了。
 *
 * 自然年（1 月 1 日清零）是另一种口径，本实现不取：那样一个人在 12 月 31 日改一次、
 * 1 月 1 日又能改一次，而两次之间只隔了一天 —— 间隔制没有这个缺口。
 */
export const USERNAME_CHANGE_INTERVAL_DAYS = 365;

/**
 * 改过之后，下一次可以再改的时刻。纯函数，不查库。
 *
 * 不出现在任何 SQL 里：判据走的是反过来的那一个（`usernameChangeCutoff()`），
 * 因为「他够不够格」在 `WHERE` 里问，比「他哪天够格」更直接。这个函数是给界面用的
 * —— 「下一次可修改时间为 2027 年 3 月 1 日」那句要它算。
 */
export function usernameChangeEligibleAt(changedAt: Date): Date {
  return new Date(
    changedAt.getTime() + USERNAME_CHANGE_INTERVAL_DAYS * MS_PER_DAY,
  );
}

/**
 * 资格线：改名时刻**早于**它的，现在就可以再改。
 *
 * 与 `usernameChangeEligibleAt()` 是同一件事的两面 —— 一个从上次改名往后推，一个从
 * 此刻往前推。**两个函数都在这里**，所以「这个间隔怎么参与运算」只有一处实现，
 * 和上面删除那套是同一个形状。
 */
export function usernameChangeCutoff(now: Date = new Date()): Date {
  return new Date(
    now.getTime() - USERNAME_CHANGE_INTERVAL_DAYS * MS_PER_DAY,
  );
}

/**
 * 这个人的注销状态。
 *
 * ⚠️ 它**只回答「那一列现在是什么」**，不回答「能不能申请」「到期了没有」——
 * 前者要看登录状态与别的限制，后者是拿 `dueAt` 与此刻比一下的事。分开的理由与
 * `getBindingDeadline()` 那段一样：这个文件只管数据。
 */
export type DeletionState =
  | { kind: "none" }
  | { kind: "pending"; requestedAt: Date; dueAt: Date };

export async function getDeletionState(
  userId: string,
): Promise<DeletionState> {
  const [row] = await db
    .select({ requestedAt: users.deletionRequestedAt })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);

  if (!row?.requestedAt) return { kind: "none" };

  return {
    kind: "pending",
    requestedAt: row.requestedAt,
    dueAt: deletionDueAt(row.requestedAt),
  };
}

/**
 * 申请注销。**幂等** —— 已经在冷静期里就回当前状态，不报错、也不把起点往后推。
 *
 * ⚠️ `WHERE … IS NULL` 与 `setBindingDeadlineIfUnset()` 是同一条判据，理由也一样：
 * 界面加载慢的时候用户会连点两下，两个请求会同时读到 `null`。不带这个条件的话，
 * 第二次会把申请时刻**覆盖成更晚的那一个** —— 也就是「点得越多、删得越晚」，
 * 而界面上看不出任何区别，只有把时间戳拿出来比才看得出。
 */
export async function requestAccountDeletion(
  userId: string,
): Promise<ActionResult<DeletionState>> {
  const now = new Date();

  const updated = await db
    .update(users)
    .set({ deletionRequestedAt: now, updatedAt: now })
    .where(and(eq(users.id, userId), isNull(users.deletionRequestedAt)))
    .returning({ requestedAt: users.deletionRequestedAt });

  const requestedAt = updated[0]?.requestedAt;

  if (requestedAt) {
    return ok({ kind: "pending", requestedAt, dueAt: deletionDueAt(requestedAt) });
  }

  /*
    一行没改到，有两种可能：他已经在冷静期里（幂等的那一半），或者这个人不存在。
    两者要用**读回来的状态**分开，不能想当然地当成前者 —— 后者若也回成功，
    一个被删掉的账号会收到「注销申请已提交」，而那是假的。
  */
  const existing = await getDeletionState(userId);

  return existing.kind === "pending"
    ? ok(existing)
    : fail("NOT_FOUND", "账号不存在。");
}

/**
 * 撤销注销。**幂等** —— 本来就不在冷静期里也回成功。
 *
 * ⚠️ 返回值里的 `cancelled` 是**给日志与界面用的**（「这次调用真的撤销了什么吗」），
 * 不是成功与否的判据。挂在登录流程上那次调用就靠它决定要不要弹提示 —— 若把
 * 「本来就没在冷静期」也当成一次撤销，每次登录都会弹一次「已取消注销」。
 */
export async function cancelAccountDeletion(
  userId: string,
): Promise<ActionResult<{ cancelled: boolean }>> {
  const updated = await db
    .update(users)
    .set({ deletionRequestedAt: null, updatedAt: new Date() })
    .where(and(eq(users.id, userId), isNotNull(users.deletionRequestedAt)))
    .returning({ id: users.id });

  return ok({ cancelled: updated.length > 0 });
}

/**
 * 冷静期已过、该真删的账号。**只读，不删任何东西。**
 *
 * 删除本身在 `lib/services/account-deletion.ts` —— 它要按顺序处理评论、会话、
 * 绑定与媒体，不是「删一行 users」那么一件事。这里只负责回答「有哪些到期了」。
 */
export async function listDueDeletions(
  now: Date = new Date(),
): Promise<{ id: string; requestedAt: Date }[]> {
  const cutoff = deletionCutoff(now);

  const rows = await db
    .select({ id: users.id, requestedAt: users.deletionRequestedAt })
    .from(users)
    .where(
      and(
        isNotNull(users.deletionRequestedAt),
        lte(users.deletionRequestedAt, cutoff),
      ),
    );

  return rows.flatMap((row) =>
    row.requestedAt ? [{ id: row.id, requestedAt: row.requestedAt }] : [],
  );
}

/**
 * 事务句柄。
 *
 * ⚠️ 下面两个函数**收它、不自己开事务** —— 这一点是刻意的，不是随手写的。
 *
 * 「到期注销」那一趟要在一个事务里做三件事：确认这一行还在、改评论的作者名、删掉这一
 * 行。只有后两件碰得到用户表。若这两个函数自己开事务，那个事务就是**嵌套**的（外层已经
 * 在一个事务里），而嵌套事务的语义在各驱动之间并不一致。
 *
 * 另一个做法是让它们只做查询、把删除留给调用方 —— 但那样调用方又要直接写
 * `delete(users)`，也就是被打回的那一处（`check:identity` 的判据是：`users` 的直接
 * 查询只许出现在这个文件与 `lib/auth/` 下）。所以正确的切法是：**表格访问收在这里，
 * 事务的边界留在编排那一侧。**
 */
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/**
 * 事务内：这个人还在，而且他的注销确实到期了吗。**只读，不删。**
 *
 * 它是「删除」那道闸的第一半，另一半在 `deleteUserRow` 里（那条 `WHERE` 也带着
 * `deletion_requested_at IS NOT NULL`）—— 两道都要有：这一道防的是「调用方拿了一个
 * 不该删的 id 进来」，那一道防的是「读到之后、删之前有人撤销了注销」。
 */
export async function dueDeletionRowExists(
  tx: Tx,
  userId: string,
  now: Date = new Date(),
): Promise<boolean> {
  const [row] = await tx
    .select({ id: users.id })
    .from(users)
    .where(
      and(
        eq(users.id, userId),
        isNotNull(users.deletionRequestedAt),
        lte(users.deletionRequestedAt, deletionCutoff(now)),
      ),
    )
    .limit(1);

  return row !== undefined;
}

/**
 * 事务内：删掉这一行。仍然带着「处于冷静期」那条条件 —— 它是最后一道，不是重复。
 *
 * 返回值表示这次是否真的删到了。⚠️ 它**不保证级联的其余部分**（评论的作者名那一步在
 * 编排里、必须在删之前做）—— 那件事的顺序理由写在 `lib/services/account-deletion.ts`。
 */
export async function deleteUserRow(
  tx: Tx,
  userId: string,
): Promise<boolean> {
  const removed = await tx
    .delete(users)
    .where(and(eq(users.id, userId), isNotNull(users.deletionRequestedAt)))
    .returning({ id: users.id });

  return removed.length > 0;
}

/**
 * 把邮箱标成已验证。
 *
 * ⚠️ 它**只标记**，不判断「那枚令牌对不对」—— 那是 `lib/email/verification.ts` 的事。
 * 表格访问收在这里，判据留在那边，与这个文件其余部分的分法一致。
 *
 * ── 验证成功同时把 `pending` 抬成 `active`，而且只在 `pending` 时抬 ──
 * 此为「注册时强制验证」该条流程的收尾：注册写 `pending`，验证信点开之后
 * `pending` 变为 `active`。用一条条件 UPDATE 而非「先读再写」：
 *
 * · 不覆盖 suspended / banned / deleted —— 一个被停用的人手里可能还有一封
 * 旧的验证信（比如停用发生在注册当天），点开其不该让他顺带复活。条件分支
 *     只认 `pending`，其余状态原样保留；
 *   · 并发下只有一次真的改状态。先读再写会在「读到 active 之后、写回 pending」
 * 此类交错里把状态写回去。
 *
 * `active` 的人也照常写入 `emailVerifiedAt` —— 该是「邮箱真的验过」的记录，
 * 与账号状态是两件事：换邮箱之后 `active` 的人仍然是未验证状态。
 */
export async function markEmailVerified(
  userId: string,
  at: Date = new Date(),
): Promise<void> {
  await db
    .update(users)
    .set({
      emailVerifiedAt: at,
      updatedAt: at,
      status: sql<UserStatus>`case
        when ${users.status} = 'pending'::user_status then 'active'::user_status
        else ${users.status}
      end`,
    })
    .where(eq(users.id, userId));
}

/**
 * 换一个邮箱地址。**连带把验证状态清回未验证。**
 *
 * ⚠️ 那个清空不是顺手做的，它正是「更换邮箱时验证」那个开关能成立的前提：
 * 一个人从 `a@x.com` 换到 `b@y.com` 时，旧地址那份验证记录说的是**旧地址**。
 * 不清的话，他会带着旧记录继续通过「强制验证」那一关 —— 而这恰好是那个开关要挡的事。
 *
 * 唯一性是数据库那条小写唯一索引保证的（`users_email_lower_unique`），这里只负责
 * 把那个错误翻译成一句人话。
 */
export async function setUserEmail(input: {
  userId: string;
  email: string;
}): Promise<ActionResult<{ email: string }>> {
  const email = input.email.trim();

  if (email === "") {
    return fail("VALIDATION", "请填写邮箱地址。");
  }

  try {
    await db
      .update(users)
      .set({
        email,
        ...(await sealUserEmail(email)),
        emailVerifiedAt: null,
        updatedAt: new Date(),
      })
      .where(eq(users.id, input.userId));
  } catch (error) {
    /*
      ⚠️ `violatedConstraint()` 回的是**约束名**（认不出时是 null），不是一个布尔 ——
      所以判据是「名字等不等于那一条」，不是「它认不认得出来」。写错的表现是把任何
      约束违反都当成邮箱重复，包括别的列上的。
    */
    const constraint = isPgError(error) ? violatedConstraint(error) : null;

    if (
      constraint === "users_email_lower_unique" ||
      constraint === "users_email_index_unique"
    ) {
      return fail("DUPLICATE_KEY", "此邮箱已被使用。");
    }

    throw error;
  }

  return ok({ email });
}

export async function setAvatar(
  userId: string,
  avatarUrl: string | null,
): Promise<ActionResult<{ avatarUrl: string | null }>> {
  const [row] = await db
    .update(users)
    .set({ avatarUrl, updatedAt: new Date() })
    .where(eq(users.id, userId))
    .returning({ avatarUrl: users.avatarUrl });

  if (!row) return fail("NOT_FOUND", "用户不存在。");

  return ok({ avatarUrl: row.avatarUrl });
}

/* -------------------------------------------------------------------------- */
/* 公开主页显示什么                                                            */
/* -------------------------------------------------------------------------- */

/**
 * 一个人的主页上那两块公不公开。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 这不是访问控制，读它的地方只有渲染那两块的那一处
 * ══════════════════════════════════════════════════════════════════════════
 * 关掉之后那些评论**仍然在各自的文章页上公开可读** —— 变的只是「主页上要不要把
 * 这些指出来」。所以这两个布尔不承载保密承诺，别把它接进任何读路径的过滤条件里
 * （那样会写出一个「关了之后连文章页也看不到」的实现，而那不是它说的意思）。
 *
 * ── 为什么按 uid 取而不是按内部 id ──────────────────────────────────────
 * 主页那个页面上只有对外编号（`/account/id/<uid>`）。拿内部 uuid 的话，每个
 * 调用方都要先解析一次 uid，而那件事只有这一层做得对。
 */
export type ProfileVisibility = {
  comments: boolean;
  likes: boolean;
};

export async function getProfileVisibilityByUid(
  uid: number,
): Promise<ProfileVisibility | null> {
  if (!Number.isInteger(uid) || uid <= 0) return null;

  const [row] = await db
    .select({
      comments: users.showCommentsOnProfile,
      likes: users.showLikesOnProfile,
    })
    .from(users)
    .where(eq(users.uid, uid))
    .limit(1);

  return row ?? null;
}

/**
 * 改这两个开关。**只写传进来的那些键。**
 *
 * `undefined` 是「不动它」而不是「设成假」—— 与 `patchArticleMetaAction` 那条
 * 同一条约定：作者点了一下「评论」，不该顺手把「点赞」也重置一遍。
 *
 * ⚠️ 与 `setAvatar` 一样**不做鉴权**：调用点必须自己确认这个 userId 就是当前
 * 登录的人。这一条尤其要紧 —— 它改的是别人的主页长什么样。
 */
export async function setProfileVisibility(
  userId: string,
  patch: Partial<ProfileVisibility>,
): Promise<ActionResult<ProfileVisibility>> {
  const changes: {
    showCommentsOnProfile?: boolean;
    showLikesOnProfile?: boolean;
  } = {};

  if (patch.comments !== undefined) changes.showCommentsOnProfile = patch.comments;
  if (patch.likes !== undefined) changes.showLikesOnProfile = patch.likes;

  if (Object.keys(changes).length === 0) {
    const [current] = await db
      .select({
        comments: users.showCommentsOnProfile,
        likes: users.showLikesOnProfile,
      })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);

    return current ? ok(current) : fail("NOT_FOUND", "用户不存在。");
  }

  const [row] = await db
    .update(users)
    .set({ ...changes, updatedAt: new Date() })
    .where(eq(users.id, userId))
    .returning({
      comments: users.showCommentsOnProfile,
      likes: users.showLikesOnProfile,
    });

  if (!row) return fail("NOT_FOUND", "用户不存在。");

  return ok(row);
}

/* -------------------------------------------------------------------------- */
/* 公开档案（本人自己改）                                                       */
/* -------------------------------------------------------------------------- */

/**
 * 档案里那七个字段去掉昵称之后的样子。
 *
 * 每一项都可以是 `null` —— 「没填」与「填了空字符串」在库里是同一个状态，service
 * 层负责把后者归一成前者（见 `normaliseOptional()`）。
 */
export type ProfileDetails = {
  signature: string | null;
  gender: UserGender;
  genderCustom: string | null;
  websiteName: string | null;
  websiteUrl: string | null;
  githubUsername: string | null;
  discordId: string | null;
};

/**
 * 空串归一成 `null`。
 *
 * ⚠️ 这一条不能省。数据库那几条 CHECK 判的是 `IS NULL` 与 `btrim(...) <> ''`，
 * 而一个空串在**跨字段**那两条上会走出一条谁都没想过的路：`website_name = ''`
 * 与 `website_url = NULL` 会被 `users_website_pair_together` 判成「一对」，因为
 * 它只看 `IS NULL` 而空串不是 NULL —— 于是库里留下一行「有名称（空的）、没地址」。
 */
/**
 * 取 zod 的第一条错误消息。
 *
 * `issues` 在类型上是个数组而不是元组，所以 `[0]` 可能不存在 —— 兜一句通用的话，
 * 而不是在每处调用点写一个 `?.` 加一个 `??`。真正会走到那一支的前提是 zod 报了一个
 * 没有 issue 的错误，那件事本身就不该发生。
 */
function firstIssue(error: { issues: readonly { message: string }[] }): string {
  return error.issues[0]?.message ?? "这一项填写不正确。";
}

function normaliseOptional(value: string): string | null {
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

/**
 * 把一次表单提交换算成可以写库的七个值。
 *
 * 校验与归一在这里，**跨字段的关系也在这里** —— 数据库那几条 CHECK 是兜底，
 * 不是第一道。理由是我们希望用户拿到的是「请选择性别」这种字段级的话，而不是
 * 一个 500：CHECK 违反虽然现在能被 `violatedConstraint()` 认出来，但那时错误已经
 * 没有字段可挂了。
 */
const profileDetailsSchema = z.object({
  signature: signatureSchema,
  gender: genderSchema,
  genderCustom: genderCustomSchema,
  websiteName: websiteNameSchema,
  websiteUrl: websiteUrlSchema,
  githubUsername: githubUsernameSchema,
  discordId: discordIdSchema,
});

function parseProfileDetails(input: {
  signature: string;
  gender: string;
  genderCustom: string;
  websiteName: string;
  websiteUrl: string;
  githubUsername: string;
  discordId: string;
}):
  | { ok: true; value: ProfileDetails }
  | { ok: false; errors: Record<string, string[]> } {
  /*
    一次校验七个字段，而不是七次 `safeParse`。

    七次的话，`parsed.data` 在类型上仍然是 `string | undefined`（TS 没法从「错误表
    是空的」推出「每一次都成功了」），于是下面要么到处写 `as`，要么到处写 `?? ""`
    —— 两种都会把「真的漏了一个」这件事藏起来。
  */
  const parsed = profileDetailsSchema.safeParse(input);

  if (!parsed.success) {
    return {
      ok: false,
      errors: z.flattenError(parsed.error).fieldErrors as Record<string, string[]>,
    };
  }

  const data = parsed.data;
  const custom = normaliseOptional(data.genderCustom);
  const name = normaliseOptional(data.websiteName);
  const url = normaliseOptional(data.websiteUrl);

  /*
    跨字段的三条关系。它们与数据库那几条 CHECK 逐字对应，写在这里是为了让用户拿到
    一句能照做的话，而不是让数据库抛一个约束名。
  */
  const crossField: Record<string, string[]> = {};

  if (data.gender === "self_described" && custom === null) {
    crossField.genderCustom = ["选择「自我性别认同」时，请填写性别认同。"];
  }
  if (data.gender !== "self_described" && custom !== null) {
    crossField.genderCustom = ["选择「自我性别认同」时填写这一项，其他选项可以留空。"];
  }
  if ((name === null) !== (url === null)) {
    crossField.websiteUrl = ["网站名称与网址请一起填写。"];
  }

  if (Object.keys(crossField).length > 0) {
    return { ok: false, errors: crossField };
  }

  return {
    ok: true,
    value: {
      signature: normaliseOptional(data.signature),
      gender: data.gender,
      genderCustom: data.gender === "self_described" ? custom : null,
      websiteName: name,
      websiteUrl: url,
      githubUsername: normaliseOptional(data.githubUsername),
      discordId: normaliseOptional(data.discordId),
    },
  };
}

/**
 * 本人改自己的公开档案。
 *
 * ── 它刻意不含 `username` 与 `email` ──────────────────────────────────────
 * 那两样各有一条自己的链路（`changeUsername()` 与 `requestEmailChangeAction()`），
 * 因为它们各自还有**额外的判据**：一个有一年一次的限制，另一个要先验证新地址。
 * 塞进这张表单会变成「保存一下顺便把登录凭据也换了」，而那些判据没有地方待。
 *
 * ── 它不做鉴权 ────────────────────────────────────────────────────────────
 * 与这个文件里其余函数一样：`userId` 由调用方给，action 层保证那来自会话。
 */
export async function updateOwnProfile(input: {
  userId: string;
  nickname: string;
  details: {
    signature: string;
    gender: string;
    genderCustom: string;
    websiteName: string;
    websiteUrl: string;
    githubUsername: string;
    discordId: string;
  };
}): Promise<ActionResult<{ nickname: string } & ProfileDetails>> {
  if (!z.uuid().safeParse(input.userId).success) {
    return fail("NOT_FOUND", "用户不存在。");
  }

  const nickname = nicknameSchema.safeParse(input.nickname);
  const details = parseProfileDetails(input.details);

  /*
    ⚠️ 两个都判完之后直接返回，**不要**先合并错误表再判空 —— 那样 TS 推不出
    「走到下面这两行时 details 一定成功」，`details.value` 会被判成不存在。
  */
  if (!nickname.success || !details.ok) {
    return fail("VALIDATION", "请修正标出的字段。", {
      ...(nickname.success ? {} : { nickname: [firstIssue(nickname.error)] }),
      ...(details.ok ? {} : details.errors),
    });
  }

  /*
    两份都写：旧列是数据库 CHECK 与成对约束认识的形状，新列是密文。停写旧列要等
     人工切换（见 user-protected-fields.ts 文件头）。
  */
  const sealedDetails = await sealUserProtectedFields(details.value);

  const [row] = await db
    .update(users)
    .set({
      nickname: nickname.data,
      ...details.value,
      ...sealedDetails,
      updatedAt: new Date(),
    })
    .where(eq(users.id, input.userId))
    .returning({ nickname: users.nickname });

  if (!row) return fail("NOT_FOUND", "用户不存在。");

  return ok({ nickname: row.nickname, ...details.value });
}

/**
 * 本人改 iCerya ID。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 一年一次的判据写在 `WHERE` 里，不是「先读后写」
 * ══════════════════════════════════════════════════════════════════════════
 * 写成「先 `getUserById` 读出 `usernameChangedAt`、在 JS 里比一比、再 `update`」
 * 的话，两个并发请求会**同时读到旧值、同时通过**，于是同一年里改了两次，而第二次
 * 把那枚时间戳覆盖掉 —— 界面上看不出任何区别，审计里也看不出。
 *
 * 放进 `WHERE` 之后，PostgreSQL 在行锁之后会重新求值那组条件：第二个请求拿到的
 * `username_changed_at` 已经是「现在」，谓词不再成立，于是它更新到 0 行。
 * 这与 `requestAccountDeletion()`、`setBindingDeadlineIfUnset()`、
 * `consumeVerification()` 是同一招：让数据库来判谁先到。
 *
 * ── 查重走 `findUserByLogin()`，不是只查 `users.username` ────────────────
 * 它同时认用户名与邮箱，而那正是「这个字符串能不能用来登录」的完整答案 ——
 * 我们要问的就是这件事，不是「有没有人拿它当用户名」。
 *
 * ⚠️ 先说清一件事，免得下一个人以为它在挡什么它其实挡不住的东西：
 * **「把 iCerya ID 改成别人的邮箱」轮不到这里拦。** `usernameSchema` 的正则不允许
 * `@`，含 `@` 的字符串在形状校验那一关就被拒了，根本走不到查重。两个命名空间因此
 * 天然不相交，而那条正则才是真正的护栏。
 *
 * 那为什么还用它：因为「规则在哪里」与「判据在哪里」是两件事。将来若有人放宽那条
 * 正则（比如允许点号），这一处不会跟着出错 —— 它问的是登录标识，而不是用户名字段。
 *
 * ── 改完之后旧 ID 立刻失效 ──────────────────────────────────────────────
 * 它同时是登录凭据，所以改完再用旧名字登录会得到那句为了防枚举必须保持通用的
 * 「用户名或密码不正确」。这是可预期的，不是缺陷，但成功提示要把这件事说出来。
 */
export async function changeUsername(input: {
  userId: string;
  username: string;
}): Promise<
  ActionResult<{ username: string; changedAt: Date; nextEligibleAt: Date }>
> {
  if (!z.uuid().safeParse(input.userId).success) {
    return fail("NOT_FOUND", "用户不存在。");
  }

  const parsed = usernameSchema.safeParse(input.username);
  if (!parsed.success) {
    return fail("VALIDATION", "请修正标出的字段。", {
      username: [firstIssue(parsed.error)],
    });
  }

  const next = parsed.data;

  const taken = await findUserByLogin(next);
  if (taken && taken.id !== input.userId) {
    /*
      ⚠️ 撞上别人的邮箱与撞上别人的用户名回**同一句话**。

      分开说等于把「这个字符串是一个邮箱」这件事告诉了一个正在挨个试的人 ——
      而那是一条可以用来枚举注册邮箱的路。
    */
    return fail("VALIDATION", "此 iCerya ID 已被使用。", {
      username: ["此 iCerya ID 已被使用。请换一个。"],
    });
  }

  const now = new Date();

  try {
    const updated = await db
      .update(users)
      .set({ username: next, usernameChangedAt: now, updatedAt: now })
      .where(
        and(
          eq(users.id, input.userId),
          or(
            isNull(users.usernameChangedAt),
            lte(users.usernameChangedAt, usernameChangeCutoff(now)),
          ),
        ),
      )
      .returning({ username: users.username, changedAt: users.usernameChangedAt });

    if (updated.length > 0) {
      const row = updated[0];

      await recordEvent({
        type: "user.usernameChanged",
        userId: input.userId,
        metadata: { username: row.username },
      });

      return ok({
        username: row.username,
        changedAt: row.changedAt ?? now,
        nextEligibleAt: usernameChangeEligibleAt(row.changedAt ?? now),
      });
    }

    /*
      ⚠️ 更新到 0 行有两种可能，**必须读回来分辨**。

      想当然地当成「还在冷却期」的话，「这个用户不存在」会被答成「你还没到时间」——
      而那是一句用户照着做也没有用的话。这与 `requestAccountDeletion()` 里那条
      注释是同一件事。
    */
    const [current] = await db
      .select({ usernameChangedAt: users.usernameChangedAt })
      .from(users)
      .where(eq(users.id, input.userId))
      .limit(1);

    if (!current) return fail("NOT_FOUND", "用户不存在。");

    const changedAt = current.usernameChangedAt;

    return fail(
      "FORBIDDEN",
      "iCerya ID 每 12 个月可以修改一次。",
      changedAt
        ? {
            username: [
              `下一次可修改时间：${formatChangeDate(usernameChangeEligibleAt(changedAt))}。`,
            ],
          }
        : undefined,
    );
  } catch (error) {
    // 并发下两个人同时抢同一个新名字，唯一索引是最后一道。
    const constraint = isPgError(error) ? violatedConstraint(error) : null;

    if (constraint === "users_username_lower_unique") {
      return fail("VALIDATION", "此 iCerya ID 已被使用。", {
        username: ["此 iCerya ID 已被使用。请换一个。"],
      });
    }

    throw error;
  }
}

/** 冷却提示里那个日期。写成 `2027年3月1日` —— 与站点别处的日历日期同一种写法。 */
function formatChangeDate(date: Date): string {
  return `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日`;
}

/**
 * 本人给自己设一个新口令。
 *
 * ── 两处与 `setPasswordByAdmin` 相同、一处不同 ──────────────────────────
 * 相同：同一份强度判据、同一个哈希。不同：**它不知道调用者是谁** —— 鉴权在 action
 * 层（登录用户自己改，或者拿一枚找回密码的令牌），而「谁要求的」那件事在那边才
 * 有上下文。
 *
 * ⚠️ 所以调用方必须保证 `userId` 来自会话或来自一枚已经核销的令牌，绝不能来自
 * 表单参数。这句警告在 `resetPasswordWithTokenAction` 那里还有一遍。
 *
 * ⚠️ 与管理员那条一样，**撤会话不在这里**（会形成循环依赖，理由见
 * `setPasswordByAdmin` 尾部）。口令一改，调用方应当立刻作废那个人的全部会话。
 */
export async function setPasswordBySelf(input: {
  userId: string;
  password: string;
}): Promise<ActionResult<undefined>> {
  if (!z.uuid().safeParse(input.userId).success) {
    return fail("NOT_FOUND", "用户不存在。");
  }

  const weak = checkPasswordStrength(input.password);
  if (weak) return fail("VALIDATION", weak, { password: [weak] });

  const passwordHash = await hashPassword(input.password);

  const [row] = await db
    .update(users)
    .set({
      passwordHash,
      passwordHashEnc: await sealPasswordHash(passwordHash),
      updatedAt: new Date(),
    })
    .where(eq(users.id, input.userId))
    .returning({ id: users.id });

  if (!row) return fail("NOT_FOUND", "用户不存在。");

  await recordEvent({
    type: "user.passwordResetBySelf",
    userId: input.userId,
    metadata: {},
  });

  return ok(undefined);
}

/* -------------------------------------------------------------------------- */
/* 后台用户管理                                                                */
/* -------------------------------------------------------------------------- */

/**
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 这一段的每个写函数都**不做鉴权**，每个调用点都必须自己做
 * ══════════════════════════════════════════════════════════════════════════
 * 服务层不做鉴权是这个项目一贯的分法（`lib/auth/guard.ts` 顶部那张表）。这一段比
 * 别处更要紧，因为它动的是**别人的账号**：改资料、改角色、改口令。
 *
 * 唯一的调用点是 `lib/actions/users.ts`，那里每个动作都先过
 * `requireEditor("admin")`。新增调用点时请回到这里读一遍。
 *
 * ── `actorId` 是干什么的 ─────────────────────────────────────────────────
 * 它**只进审计事件**，不参与任何判断。写操作全部留痕（谁、对谁、做了什么），
 * 因为这一段能做的事里有一半——改口令、清第二因素——**正是账号被接管的样子**。
 * 万一真的发生，事件表是唯一能说清「是管理员做的还是别人做的」的地方。
 *
 * ── 🔐 蝴蝶锁（`docs/butterfly-lock.md`）：将来切换加密只改这里 ────────────
 * 站主 2026-09-12 交代：「以后整个用户表可能都需要被此加密，注意预留接口以方便
 * 以后切换安全模式」。今天的敏感列是 `email` / `nickname`，都是明文。
 *
 * **预留的方式是「收口」，不是「加一层」**：
 *
 *   - 用户行 → 界面形状的映射集中在 `toAdminUserRow()` 一处（以及文件上方那个
 *     `toPublicUser()`）。将来若要加密，改的就是这两个函数：读的时候 `openValue()`、
 *     写的时候 `sealValue("data", …)`（`@/lib/keyring`）。
 *   - 新增字段时请**只**在这两个映射函数里出现一次，别在页面里直接读 `row.email`。
 *
 * ⚠️ **刻意没有写一个恒等的 `openUserRow()`**：它现在什么都不做，而「看起来在工作、
 * 实际什么都没做」的那一层比没有更坏（判据见 `co-work.md` 坑 15）—— 下一个人会以为
 * 加密已经接好了，于是真正的切换被漏掉。
 *
 * ⚠️ **还有一条将来会挡路的**：`users_email_lower_unique` 是建在 `lower(email)` 上的
 * 唯一索引，而密文没法这样比。真到加密那一步，邮箱要么改成盲索引、要么登录改写用户名。
 * 这不是这一段能解决的，但**后台列表因此刻意没做「按邮箱搜索」** —— 那会是一个
 * 加密之后必然失效的功能。现在按用户名/UID 筛（两个都保持明文可查）。
 */

/**
 * 后台列表里的一行。
 *
 * ⚠️ 它与 `PublicUser` 是**两个形状**，不是一个形状的两个名字 —— 不要互相替换：
 *
 * | | `PublicUser` | `AdminUserRow` |
 * |---|---|---|
 * | 给谁看 | 前台（评论区头像、OOBE 的管理员卡片） | 只有后台的管理员 |
 * | 有什么 | id / uid / 用户名 / 昵称 / 头像 / 角色 | 上面那些 **+ 邮箱、状态、有没有口令、时间** |
 *
 * `toPublicUser()` 的注释写着它的判据是「显式列举，这样新增敏感字段时必须有人手动
 * 把它加进来」。那个判据在这里要**反过来用**：后台确实需要看邮箱，所以这个类型里
 * 可以出现它 —— 但每加一列都要问一遍「这个对象会不会被送到前台去」。
 * 答案是「不会」：它只出现在 `/dashboard/users/**` 下。
 */
export type AdminUserRow = {
  id: string;
  uid: number;
  username: string;
  email: string;
  nickname: string;
  avatarUrl: string | null;
  role: UserRole;
  status: UserStatus;
  /**
   * 有没有本地口令。
   *
   * `false` 表示这是个**纯 OIDC 用户**：身份由统一身份中心持有，本站没有、也不需要
   * 他的口令（`password_hash` 从 2026-09-12 起可空）。界面上「重置密码」对这类人要
   * 换一种说法 —— 那个动作对他不是「恢复访问」，而是**给一个本来不用口令登录的账号
   * 加上一条口令登录路径**。
   */
  hasPassword: boolean;
  createdAt: Date;
  lastLoginAt: Date | null;

  /*
    公开档案那一组。

    ⚠️ 它们进了这个形状，就意味着后台会拿到 —— 而这个对象的约束是「只出现在
    `/dashboard/users/**` 下」（见上面那张与 `PublicUser` 的对照表）。新增这几列时
    逐条问过：签名、性别、网站、GitHub、Discord 都是用户自己准备公开的东西，
    真正敏感的是邮箱与口令，那两个的处理没有变。
  */
  signature: string | null;
  gender: UserGender;
  genderCustom: string | null;
  websiteName: string | null;
  websiteUrl: string | null;
  githubUsername: string | null;
  discordId: string | null;
  /** 上一次改 iCerya ID 的时刻。`null` = 从没改过，也就是随时可以改。 */
  usernameChangedAt: Date | null;
};

/** 用户行 → 后台列表的形状。见上面那段蝴蝶锁说明。 */
function toAdminUserRow(row: User): AdminUserRow {
  return {
    id: row.id,
    uid: row.uid,
    username: row.username,
    email: row.email,
    nickname: row.nickname,
    avatarUrl: row.avatarUrl,
    role: row.role,
    status: row.status,
    hasPassword: hasLocalPassword(row),
    createdAt: row.createdAt,
    lastLoginAt: row.lastLoginAt,
    signature: row.signature,
    gender: row.gender,
    genderCustom: row.genderCustom,
    websiteName: row.websiteName,
    websiteUrl: row.websiteUrl,
    githubUsername: row.githubUsername,
    discordId: row.discordId,
    usernameChangedAt: row.usernameChangedAt,
  };
}

/**
 * 后台的完整用户列表。
 *
 * ── 不分页 ──────────────────────────────────────────────────────────────
 * 这是一个**个人站点**，用户数以十计。分页会带来「搜到的人在第几页」这一整类问题，
 * 而现在没有任何一条证据说明需要它。列表页上有一个纯客户端的筛选框（按用户名 /
 * UID 过滤已取回的那些），够用。
 *
 * 📌 将来真有几百个用户时，要改的是这里 + 一个筛选参数 —— 页面的形状不用动。
 *
 * ── 排序 ────────────────────────────────────────────────────────────────
 * 按 `uid` 升序：`uid` 是自增的，所以这就是**注册顺序**，而它稳定（不像按昵称排，
 * 改个昵称那一行就会跳走）。
 */
export async function listUsersForAdmin(): Promise<AdminUserRow[]> {
  const rows = await db.select().from(users).orderBy(users.uid);

  /*
    ⚠️ `select()` 不带参数会把**整行**取回来，包括 `password_hash`。

    所以这里必须走 `toAdminUserRow()` 逐字段挑 —— 它会**丢掉散列**，只留一个
    `hasPassword` 布尔。这不是洁癖：Server Component 的返回值会被序列化进 RSC
    载荷，一个不小心塞进 props 的散列，在浏览器的网络面板里就能看到。

    这与 `toPublicUser()` 上面那段「显式挑字段，不用解构排除」是同一条规矩。
  */
  const opened = await Promise.all(rows.map((row) => openUserRow(row)));

  return opened.map(toAdminUserRow);
}

/**
 * 按 `uid`（对外那个自增编号）取一个人。
 *
 * 后台的路由用 `uid` 而不是 uuid：它是给人读的，可以口头传达、可以写进聊天记录。
 * uuid 只在本站内部流转。
 */
export async function getUserByUid(uid: number): Promise<User | null> {
  // 先挡掉 NaN / 负数 / 小数 —— 它们都来自 URL，而 URL 是人手打的。
  if (!Number.isInteger(uid) || uid <= 0) return null;

  const [row] = await db.select().from(users).where(eq(users.uid, uid)).limit(1);

  return row ? await openUserRow(row) : null;
}

/** 管理员建号时收的输入。 */
const adminCreateUserSchema = registerSchema.extend({
  // 角色名单从 schema 的枚举来，不在这里抄一份 —— 加一档角色时只改 schema。
  role: z.enum(userRoleEnum.enumValues),
});

/**
 * 管理员建一个账号。
 *
 * ── 它**就是** `registerUser`，只多一个角色 ──────────────────────────────
 * 走的同一套校验（`registerSchema` + 强度）、同一套唯一性检查（先查一次给友好提示，
 * 再靠 23505 兜住竞态）。另写一遍的话，两条路径的口令强度规则迟早会分叉 ——
 * 而分叉的表现是「同一个密码，注册时被拒、后台建号时能过」。
 */
export async function createUserByAdmin(input: {
  username: string;
  email: string;
  nickname: string;
  password: string;
  role: UserRole;
  actorId: string;
}): Promise<ActionResult<UserContract>> {
  /*
    ⚠️ `safeParse` 会把 `actorId` 丢掉（zod 默认剥未知键），这是**要的**：
    它不是表单字段，不该混进那批被校验的数据里。下面的事件从 `input` 上直接取。
  */
  const parsed = adminCreateUserSchema.safeParse(input);

  if (!parsed.success) return validationFailure(parsed.error);

  const { role, ...account } = parsed.data;

  const created = await registerUser(account, { role });
  if (!created.ok) return created;

  await recordEvent({
    type: "user.createdByAdmin",
    userId: created.data.id,
    metadata: { actorId: input.actorId, role },
  });

  await logOperation(input.actorId, {
    level: "success",
    event: "user.createdByAdmin",
    message: "创建了用户。",
    detail: { targetUserId: created.data.id, role },
  });

  return created;
}

/** 管理员改资料时收的输入。 */
const adminUpdateUserSchema = z.object({
  nickname: nicknameSchema,
  email: emailSchema,
  role: z.enum(userRoleEnum.enumValues),
});

/**
 * 改一个人的资料与角色。
 *
 * ⚠️ **它不含 `status`，也不含口令** —— 那两样各有各的入口（口令见
 * `setPasswordByAdmin`），而 `status` 至今全仓没有任何写入方。
 * 把「停用」顺手加进来的话，等于在没有人定义过「停用意味着什么」的时候
 * 先把它实现了 —— 那种状态最难收拾。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  「最后一个管理员不能降级」—— 这一条是**必须**的，不是防御性编程
 * ══════════════════════════════════════════════════════════════════════════
 * 把唯一的管理员改成普通用户，结果是**没有任何人能再进后台**：改回来需要后台，
 * 而后台进不去了。这与冰糖那条「不是安全，是死锁」是同一个形状 ——
 * 一条看起来更严格、或者只是更省事的规则，如果会让某类用户**永远出不来**，
 * 它就不是更安全，是坏的。
 *
 * ── 为什么用事务 + `FOR UPDATE`，而不是「先数一下再改」 ──────────────────
 * 「先 count、再 update」在并发下会同时放行两个请求：两个人各自降级一个管理员，
 * 两边都读到 `count = 2`，于是**两个都通过**，站点一个管理员都不剩。
 * `FOR UPDATE` 锁住全部管理员行，后到的那个事务要等前一个提交，重读时
 * 才会看到真实的行数 —— 这是 `setBindingDeadlineIfUnset()` 那段注释里
 * 「让数据库来判谁先到」的同一招。
 *
 * 📌 `FOR UPDATE` 不能和聚合函数一起用，所以这里是「取回全部管理员行、在 JS 里数」，
 * 而不是 `count(*) ... FOR UPDATE`。
 */
export async function updateUserProfile(input: {
  userId: string;
  nickname: string;
  email: string;
  role: UserRole;
  /**
   * 公开档案那七个字段。
   *
   * ⚠️ **可选**，不传就一个都不动。后台的保存表单还只有昵称/邮箱/角色三格，
   * 等它接上这几个字段时再传 —— 做成必填的话，那之前的每一次保存都要先把七个值
   * 读回来再原样写回去，而「读回来再写回去」正是覆盖掉别人并发改动的经典写法。
   */
  details?: {
    signature: string;
    gender: string;
    genderCustom: string;
    websiteName: string;
    websiteUrl: string;
    githubUsername: string;
    discordId: string;
  };
  actorId: string;
}): Promise<ActionResult<UserContract>> {
  const parsed = adminUpdateUserSchema.safeParse(input);

  if (!parsed.success) return validationFailure(parsed.error);

  const details = input.details ? parseProfileDetails(input.details) : null;

  if (details && !details.ok) {
    return fail("VALIDATION", "请修正标出的字段。", details.errors);
  }

  if (!z.uuid().safeParse(input.userId).success) {
    return fail("NOT_FOUND", "用户不存在。");
  }

  const data = parsed.data;
  const sealedDetails = details?.ok
    ? await sealUserProtectedFields(details.value)
    : null;
  const sealedEmail = await sealUserEmail(data.email);

  try {
    const outcome = await db.transaction(async (tx) => {
      const admins = await tx
        .select({ id: users.id })
        .from(users)
        .where(eq(users.role, "admin"))
        .for("update");

      const targetIsAdmin = admins.some((row) => row.id === input.userId);

      if (targetIsAdmin && data.role !== "admin" && admins.length <= 1) {
        return { kind: "last-admin" as const };
      }

      const [row] = await tx
        .update(users)
        .set({
          nickname: data.nickname,
          email: data.email,
          ...sealedEmail,
          role: data.role,
          ...(details?.ok ? details.value : {}),
          ...(sealedDetails ?? {}),
          updatedAt: new Date(),
        })
        .where(eq(users.id, input.userId))
        .returning();

      return row ? { kind: "ok" as const, row } : { kind: "missing" as const };
    });

    if (outcome.kind === "last-admin") {
      return fail(
        "FORBIDDEN",
        "这是最后一位管理员，不能改成其它角色。",
        { role: ["站点至少要留一位管理员。"] },
      );
    }

    if (outcome.kind === "missing") return fail("NOT_FOUND", "用户不存在。");

    await recordEvent({
      type: "user.profileUpdatedByAdmin",
      userId: input.userId,
      metadata: { actorId: input.actorId, role: data.role },
    });

    await logOperation(input.actorId, {
      level: "success",
      event: "user.profileUpdatedByAdmin",
      message: "修改了用户资料。",
      detail: { targetUserId: input.userId, role: data.role },
    });

    return ok(toPublicUser(outcome.row));
  } catch (error) {
    // 与 `registerUser` 同一套：唯一索引的报错翻成字段级提示。
    const constraint = isPgError(error) ? violatedConstraint(error) : null;

    if (
      constraint === "users_email_lower_unique" ||
      constraint === "users_email_index_unique"
    ) {
      return fail("VALIDATION", "该邮箱已被注册。", {
        email: ["此邮箱已被注册。"],
      });
    }

    throw error;
  }
}

/**
 * 管理员替某人改 iCerya ID。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 这条路径**不受** 12 个月的限制，而且**不写** `usernameChangedAt`
 * ══════════════════════════════════════════════════════════════════════════
 * 两条判据各自对应一件事：
 *
 * 一、不受限制，是因为它是「注册时打错一个字母」的出口。只允许一年改一次的话，
 *     那个人要等满一年才能用上自己本来的名字 —— 那不是更安全，是把人困住了。
 *
 * 二、不写那枚时间戳，是因为它记的是「**本人**上一次自己改的时刻」。管理员纠正
 *     一个错字不该占掉用户这一年一次的机会 —— 否则一个刚注册就写错名字的人，
 *     被管理员帮忙改对之后反而要再等一年。
 *
 * 代价是这条路径必须留痕（`user.usernameChangedByAdmin`）—— 它是全项目唯一一处
 * 「有人可以在没有冷却的情况下改掉一个登录凭据」。
 *
 * 查重与本人那条走同一个函数、同一句错误，理由见 `changeUsername()` ——
 * 包括那里说清的一件事：「ID 冒充邮箱」轮不到查重来拦，正则先拦了。
 */
export async function changeUsernameByAdmin(input: {
  userId: string;
  username: string;
  actorId: string;
}): Promise<ActionResult<{ username: string }>> {
  if (!z.uuid().safeParse(input.userId).success) {
    return fail("NOT_FOUND", "用户不存在。");
  }

  const parsed = usernameSchema.safeParse(input.username);
  if (!parsed.success) {
    return fail("VALIDATION", "请修正标出的字段。", {
      username: [firstIssue(parsed.error)],
    });
  }

  const next = parsed.data;

  const taken = await findUserByLogin(next);
  if (taken && taken.id !== input.userId) {
    return fail("VALIDATION", "此 iCerya ID 已被使用。", {
      username: ["此 iCerya ID 已被使用。请换一个。"],
    });
  }

  try {
    const [row] = await db
      .update(users)
      .set({ username: next, updatedAt: new Date() })
      .where(eq(users.id, input.userId))
      .returning({ username: users.username });

    if (!row) return fail("NOT_FOUND", "用户不存在。");

    await recordEvent({
      type: "user.usernameChangedByAdmin",
      userId: input.userId,
      metadata: { actorId: input.actorId, username: row.username },
    });

    await logOperation(input.actorId, {
      level: "success",
      event: "user.usernameChangedByAdmin",
      message: "修改了用户的 iCerya ID。",
      detail: { targetUserId: input.userId, username: row.username },
    });

    return ok({ username: row.username });
  } catch (error) {
    const constraint = isPgError(error) ? violatedConstraint(error) : null;

    if (constraint === "users_username_lower_unique") {
      return fail("VALIDATION", "此 iCerya ID 已被使用。", {
        username: ["此 iCerya ID 已被使用。请换一个。"],
      });
    }

    throw error;
  }
}

/**
 * 管理员给某个人设一个口令（重置密码）。
 *
 * ── ⚠️ 口令**绝不进事件、绝不进日志** ────────────────────────────────────
 * 事件里只记「谁改了谁的」。下面 `metadata` 里没有口令，一句 `console.log`
 * 也不该有 —— 这是整个功能里最容易犯、后果最重的一个错。
 *
 * ── 对「纯 OIDC 用户」的含义不同 ────────────────────────────────────────
 * 那种账号 `password_hash` 本来是空的，`authenticate()` 会拒绝它的密码登录
 * （那段注释解释了为什么）。给它设一个口令 = **给一个本来不走口令的账号
 * 开一条口令登录路径**。表单上会把这件事写清楚，服务层这一层不多做判断 ——
 * 站长要的就是「让他能登进来」。
 *
 * ── ✅ 改了口令之后**撤销**那个人的全部会话（2026-09-13 补上的） ──────────
 *
 * 这个缺口曾经被记在这里当作「已知缺口」，理由是「会话归 `lib/auth/` 管，
 * 而当时雪梨正在那一块改第二因素强制校验，两个人动同一处会打架」。
 * **那条理由已经不成立了**（并行开发已收口），而缺口的另一半理由
 * （「主要场景是用户自己要求重置」）只是说它**不常见**，不是说它不该堵。
 *
 * 现在的行为：口令一改，那个人在**所有设备、两个 scope** 上的会话立刻作废。
 * 他必须用新口令重新登录 —— 这既是标准做法，也是用户来重置口令时通常
 * **期待**发生的事（「我的密码被人改了」的反面：他自己改完，旧的登录也该断）。
 *
 * ⚠️ **踢会话这一下在调用方**（`lib/actions/users.ts`），不在这里 ——
 * 理由写在下面那个函数体的尾部（一句话：会形成循环依赖）。
 *
 * ⚠️ 顺带说明它**不**做的事：不撤销管理员自己的会话（那是另一个人）。
 * 而在同一个请求里给自己重置口令这种情形不存在 —— 路由上要求 admin 角色。
 */
export async function setPasswordByAdmin(input: {
  userId: string;
  password: string;
  actorId: string;
}): Promise<ActionResult<undefined>> {
  if (!z.uuid().safeParse(input.userId).success) {
    return fail("NOT_FOUND", "用户不存在。");
  }

  // 与注册、与用户自己改口令走**同一份强度判据**。
  const weak = checkPasswordStrength(input.password);
  if (weak) return fail("VALIDATION", weak, { password: [weak] });

  const passwordHash = await hashPassword(input.password);

  const [row] = await db
    .update(users)
    .set({
      passwordHash,
      passwordHashEnc: await sealPasswordHash(passwordHash),
      updatedAt: new Date(),
    })
    .where(eq(users.id, input.userId))
    .returning({ id: users.id });

  if (!row) return fail("NOT_FOUND", "用户不存在。");

  await recordEvent({
    type: "user.passwordResetByAdmin",
    userId: input.userId,
    metadata: { actorId: input.actorId },
  });

  await logOperation(input.actorId, {
    level: "success",
    event: "user.passwordResetByAdmin",
    message: "重置了用户密码。",
    detail: { targetUserId: input.userId },
  });

  /*
    ⚠️ **踢会话不在这里，在调用方**（`lib/actions/users.ts`）。

    不是分层洁癖：`lib/services/users.ts` 一旦 import `lib/auth/session.ts`，
    就会形成一圈循环 ——

        services/users → auth/session → identity/binding → services/users

    （最后那一跳是真实存在的：`identity/binding.ts` 从 `services/users.ts` 取
    用户行。）ESM 对循环的容忍度不保证，而它的失败形态是「某个导入在模块初始化
    那一刻是 `undefined`」—— 离这里很远，很难查。

    所以扇出的动作留在 action 层：那边本来就同时 import 两边，没有环。
  */

  return ok(undefined);
}

/* */
/* 账号状态（后台）                                                            */
/* */

/**
 * 管理员改一个账号的状态。
 *
 *
 * 其为什么不复用 `updateUserProfile()`
 *
 * 该函数改的是资料（昵称、邮箱、角色）与公开档案七列。状态是账号能不能
 * 登录该层，与资料不是同一件事：其决定的是别人手里的凭据还有无用。混进
 * 该张表单会变成「保存一下顺便把人停用了」，而保存的人可能根本没看见该格。
 *
 * ── 两条拒绝，都是「把人锁在门外」的形状
 * 1. 不能改自身 —— 管理员在页面上下拉到自身，点一下保存就再也登不进来了。
 * 此不需要恶意，手滑就够了（下拉的第一项就是「正常」，第二项就是「待激活」）。
 * 判据是 `userId === actorId` 且目标状态不是 `active`。把自身改成 `active`
 *      是幂等的允许。
 * 2. 不能动最后一位管理员 —— 与 `updateUserProfile()` 里该条「最后一位管理员
 *      不能改成其它角色」同一条理由：状态非 `active` 的账号登录不进来，而站点至少
 * 需要一位能进后台的管理员。编辑者也能调该接口，所以该条不能靠「只有管理员
 * 会做此事」来兜。
 *
 * 状态改完之后，该人手里未过期的会话会立刻失效 —— 不用在此处踢：
 * `getCurrentUser()` 每次读会话都会用 `statusCanSignIn()` 判当前状态（见
 * `lib/auth/session.ts` 该段）。所以此处不 import `session`（会形成环，见
 * `setPasswordByAdmin` 尾部该段同样的说明）。
 *
 * ── 记两条日志
 * `logOperation`（后台做过什么）与 `recordEvent`（账号安全事件）。两者问的不是
 * 同一个问题，摘掉任何一边都会让其中一个失去数据 —— 与 `updateUserProfile()`
 * 一样两条都写。
 *
 * 新增安全事件类型要登记在 `lib/security/event-types.ts`；此处无新增
 * 类型，复用的是已有的 `user.profileUpdatedByAdmin`（其的语义是「管理员动了该
 * 账号」）。真要区分「状态被改」时，看 `metadata` 里的 `status`。
 */
export async function setUserStatusByAdmin(input: {
  userId: string;
  status: UserStatus;
  actorId: string;
}): Promise<ActionResult<{ status: UserStatus; changed: boolean }>> {
  if (!z.uuid().safeParse(input.userId).success) {
    return fail("NOT_FOUND", "用户不存在。");
  }

 // 服务层自身也判一次：action 层已经过 `isUserStatus`，但该条写路径的后果是
  // 「一个人能不能登录」，不能只靠调用点记得校验。
  if (!isUserStatus(input.status)) {
    return fail("VALIDATION", "账号状态无效。");
  }

  if (input.userId === input.actorId && input.status !== "active") {
    return fail("FORBIDDEN", "不能停用当前登录的账号。");
  }

  const outcome = await db.transaction(async (tx) => {
    /*
      `for("update")` 与 `updateUserProfile()` 同款：把管理员行先锁住再数，
      两个管理员同时改同一条时会串行，而不是各自数到「还有另一位」然后一起改。
    */
    const admins = await tx
      .select({ id: users.id })
      .from(users)
      .where(eq(users.role, "admin"))
      .for("update");

    const [target] = await tx
      .select({
        id: users.id,
        uid: users.uid,
        role: users.role,
        status: users.status,
      })
      .from(users)
      .where(eq(users.id, input.userId))
      .limit(1);

    if (!target) return { kind: "missing" as const };

    const targetIsAdmin = admins.some((row) => row.id === target.id);

    if (targetIsAdmin && input.status !== "active" && admins.length <= 1) {
      return { kind: "last-admin" as const };
    }

    if (target.status === input.status) {
      return { kind: "unchanged" as const, previous: target.status };
    }

    await tx
      .update(users)
      .set({ status: input.status, updatedAt: new Date() })
      .where(eq(users.id, input.userId));

    return { kind: "changed" as const, previous: target.status };
  });

  if (outcome.kind === "missing") return fail("NOT_FOUND", "用户不存在。");

  if (outcome.kind === "last-admin") {
    return fail(
      "FORBIDDEN",
 "此为最后一位管理员，不能改成不可登录的状态。",
    );
  }

  if (outcome.kind === "unchanged") {
    return ok({ status: input.status, changed: false });
  }

  await recordEvent({
    type: "user.profileUpdatedByAdmin",
    userId: input.userId,
    metadata: {
      actorId: input.actorId,
      status: input.status,
      previousStatus: outcome.previous,
    },
  });

  await logOperation(input.actorId, {
    level: "success",
    event: "user.statusChangedByAdmin",
    message: `将账号状态改为「${USER_STATUS_META[input.status].label}」。`,
    /*
 `detail` 会随日志导出交给内测反馈流程，所以只放标识符与枚举值，
 不放邮箱、昵称或任何正文（见 `lib/logs/write.ts` 顶部该条禁忌）。
    */
    detail: {
      targetUserId: input.userId,
      from: outcome.previous,
      to: input.status,
    },
  });

  /*
 此处不清 `emailVerifiedAt`，也不改 `binding_deadline`：
 「停用」是可逆的，恢复之后该人应当回到原来的验证状态；重新验证是另一件事，
 由用户自身换邮箱时才发生。
  */

  return ok({ status: input.status, changed: true });
}

/* 回填：命令行脚本与「数据库需要更新」按钮共用同一份实现 */

/*
  该段落在 users.ts 而不是 user-protected-fields.ts，理由是用户数据只能经本模块
  访问本条既有规矩（check:identity 会拦）：回填要 select 与 update users，而该两个
  动作只允许出现在此处。

  七列 + 邮箱都由本模块负责；注册表里的「成员资料」该条只认七列（邮箱有自身的注册项）。
*/

/*
  该段从 scripts/backfill-user-protected-fields.ts 抽出来。抽的理由是两条路径必须
  完全同源：命令行能迁而按钮不能（或两者判据不同）会让「页面说迁完了、命令行说还差
  几行」变成一个无人能回答的问题。

  三条性质照旧：只加密不删、幂等（判据是行自身的列状态）、可重执行（不依赖内存标记）。
*/

/** 该行里「旧列有值、新列为空」的该几列。邮箱单独一条判据，理由见下。 */
export function pendingUserFields(
  row: User,
  options?: { includeEmail?: boolean; includePasswordHash?: boolean },
): string[] {
  const fields = USER_PROTECTED_FIELDS.filter(
    (field) =>
      row[field.key] === null && (row[field.plainKey] as string | null) !== null,
  ).map((field) => field.id as string);

  /*
    邮箱的唯一性靠 email_index，而 email 列是 NOT NULL，所以「待补」只看
    email_enc 是否为空。

    邮箱默认也算在内（命令行该档要一次把库补齐），但受保护字段注册表里的
    「成员资料」该条刻意把其排除：邮箱有自身的注册项（清点 / 重写 / 轮换退役闸门
    都按注册项走），两处都认会让同一个域被两个注册项同时认领。`includeEmail: false`
    就是给注册表该处用的。
  */
  if ((options?.includeEmail ?? true) && row.emailEnc === null && row.email !== null) {
    fields.push("email");
  }

  /*
    口令散列同理：其的注册项是 `users.passwordHash`，默认算在内（命令行该档要
    一次把库补齐），受保护字段注册表里的「成员资料」该条则显式排除 —— 一个域
    只由其自身的注册项认领。
  */
  if (
    (options?.includePasswordHash ?? true) &&
    row.passwordHashEnc === null &&
    row.passwordHash !== null
  ) {
    fields.push("password_hash");
  }

  return fields;
}

/** 全库还有无至少一列待回填的用户行。存在性查询，limit 1。 */
export async function usersHavePendingBackfill(options?: {
  includeEmail?: boolean;
  includePasswordHash?: boolean;
}): Promise<boolean> {
  const conditions = [
    ...USER_PROTECTED_FIELDS.map((field) =>
      and(sql`${users[field.key]} IS NULL`, isNotNull(users[field.plainKey])),
    ),
    ...((options?.includeEmail ?? true)
      ? [and(sql`${users.emailEnc} IS NULL`, isNotNull(users.email))]
      : []),
    ...((options?.includePasswordHash ?? true)
      ? [
          and(
            sql`${users.passwordHashEnc} IS NULL`,
            isNotNull(users.passwordHash),
          ),
        ]
      : []),
  ];

  const [row] = await db
    .select({ id: users.id })
    .from(users)
    .where(sql.join(conditions, sql` OR `))
    .limit(1);

  return row !== undefined;
}

/** 全库还剩几行至少有一列待补。给脚本的收尾读数用。 */
export async function countUsersPendingBackfill(options?: {
  includeEmail?: boolean;
  includePasswordHash?: boolean;
  /**
   * 只看该行（对外编号）。命令行的单行查看要用其：否则 `--uid=N --apply` 之后
   * 收尾会报出全库剩余数并给出退出码 1 —— 该行实际已经补完了。
   */
  uid?: number;
}): Promise<number> {
  const conditions = [
    ...USER_PROTECTED_FIELDS.map((field) =>
      and(sql`${users[field.key]} IS NULL`, isNotNull(users[field.plainKey])),
    ),
    ...((options?.includeEmail ?? true)
      ? [and(sql`${users.emailEnc} IS NULL`, isNotNull(users.email))]
      : []),
    ...((options?.includePasswordHash ?? true)
      ? [
          and(
            sql`${users.passwordHashEnc} IS NULL`,
            isNotNull(users.passwordHash),
          ),
        ]
      : []),
  ];

  const pending = sql`(${sql.join(conditions, sql` OR `)})`;
  const scope =
    options?.uid === undefined
      ? pending
      : sql`${users.uid} = ${options.uid} AND ${pending}`;

  const [row] = await db
    .select({ total: sql<number>`count(*)::int` })
    .from(users)
    .where(scope);

  return row?.total ?? 0;
}

/** 一行待补的明细。`preview` 只用于命令行阅读，不含任何明文。 */
export type UserFieldBackfillPlan = {
  uid: number;
  pending: string[];
  preview: string;
};

export type UserFieldBackfillResult = {
  plans: UserFieldBackfillPlan[];
  scanned: number;
  written: number;
  skipped: number;
  remaining: number;
};

/**
 * 逐行把待补的列加密上去。
 *
 * `apply` 为假时只报告计划，不写库（命令行默认该档）。
 * 只写 `*_enc` 与 `email_enc` / `email_index`，旧列一个字节都不碰。
 */
export async function backfillUserProtectedFields(options?: {
  apply?: boolean;
  uid?: number;
  includeEmail?: boolean;
  includePasswordHash?: boolean;
}): Promise<UserFieldBackfillResult> {
  const apply = options?.apply ?? false;
  const uid = options?.uid ?? null;
  const includeEmail = options?.includeEmail ?? true;
  const includePasswordHash = options?.includePasswordHash ?? true;

  const rows = await db
    .select()
    .from(users)
    .where(uid === null ? undefined : eq(users.uid, uid))
    .orderBy(users.uid);

  const plans: UserFieldBackfillPlan[] = [];
  let written = 0;
  let skipped = 0;

  for (const row of rows) {
    const pending = pendingUserFields(row, { includeEmail, includePasswordHash });

    if (pending.length === 0) {
      skipped += 1;
      continue;
    }

    /*
      按待补的列构造入参：sealUserProtectedFields 只处理传进去的项，于是同一行里
      已经填好的密文列不会被抹掉。
    */
    const values: Partial<Record<string, string | null>> = {};
    for (const field of USER_PROTECTED_FIELDS) {
      if (!pending.includes(field.id as string)) continue;
      values[field.plainKey] = (row[field.plainKey] as string | null) ?? null;
    }

    const sealed: Record<string, string | null> = {
      ...(await sealUserProtectedFields(values)),
    };

    if (pending.includes("email")) {
      Object.assign(sealed, await sealUserEmail(row.email));
    }

    if (pending.includes("password_hash") && row.passwordHash !== null) {
      sealed.passwordHashEnc = await sealPasswordHash(row.passwordHash);
    }

    if (!apply) {
      plans.push({ uid: row.uid, pending, preview: previewOf(sealed) });
      continue;
    }

    await db.update(users).set(sealed).where(eq(users.id, row.id));
    written += 1;
    plans.push({ uid: row.uid, pending, preview: "" });
  }

  return {
    plans,
    scanned: rows.length,
    written,
    skipped,
    remaining: await countUsersPendingBackfill({
      includeEmail,
      includePasswordHash,
      uid: uid ?? undefined,
    }),
  };
}

/** 计划行里该串预览。盲索引不是密文，所以判据不能只看 looksSealedData。 */
function previewOf(sealed: Record<string, string | null>): string {
  return Object.entries(sealed)
    .map(([key, value]) => {
      const text = value ?? "";

      if (text === "") return `${key}=空`;
      if (key.endsWith("Index")) {
        return `${key}=盲索引 ${text.slice(0, 10)}…(${text.length})`;
      }

      return `${key}=${looksSealedData(text) ? `${text.slice(0, 22)}…(${text.length})` : "非密文"}`;
    })
    .join(" ");
}
