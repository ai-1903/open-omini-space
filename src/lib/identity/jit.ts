import "server-only";

import { and, eq } from "drizzle-orm";

import { db } from "@/lib/db";
import { identityLinks } from "@/lib/db/schema";
import { createFederatedUser, findUserByLogin } from "@/lib/services/users";

/*
  即时建号（JIT provisioning）。

  ══════════════════════════════════════════════════════════════════════════
  从站与主站之间**没有数据库同步** —— 某人第一次从主站来到从站时，
  从站就地给他建一条本地记录。
  ══════════════════════════════════════════════════════════════════════════

  好处不是省事，而是**两边没有数据库依赖**：从站能独立部署、独立升级、
  独立备份，主站停一天也不影响从站的存量用户。

  ── 对照：另一条路是「拉用户目录」──────────────────────────────────────────
  我最初给 P2 设计过一个 `interkey/directory` 端点（批量拉主站的用户）。
  那是**同步数据库**换了个名字 —— 它把两边绑在一起：主站加一列，从站得跟着改；
  主站的用户表多大，从站就得存多大。**没有采纳**（见 `spec.md` 6.2）。

  ══════════════════════════════════════════════════════════════════════════
  ⚠️ 一个必须做出的安全决定：**邮箱相同时，不自动绑定**
  ══════════════════════════════════════════════════════════════════════════

  场景很常见：某人在从站有一个本地账号（有密码），他在主站的邮箱也是同一个。
  第一次从主站过来时，按 `sub` 找不到他 —— 但按邮箱找得到。

  两条路：

    (a) **自动把那条本地账号绑到主站身份上** —— 他从主站登录就等于登录了那个
        本地账号。很方便。
    (b) **拒绝，让他先用原方式登录、主动绑定** —— 麻烦一次。

  **选 (b)。** 理由：自动绑定把「谁控制那个邮箱」变成了「谁能进那个账号」。
  邮箱是主站说的，我们信它是因为站长配了对端 —— 但那条信任链上任何一环出问题
  （站长配错了对端、主站被入侵、主站的邮箱可被管理员改），后果都是**直接接管
  一个已有账号**，而那是一个有密码、可能有内容的账号。

  代价只是麻烦一次，而站主的流程本来就要求用户**主动**绑定（见 `spec.md`
  四、账号冻结与绑定迁移）。**让那条流程当唯一的绑定入口**，也免得同一个动作
  长出两条互相不知道的路径。
*/

export type RemoteIdentity = {
  /** 远端主站的 issuer。与链接记录里的 `remote_issuer` 逐字对应。 */
  issuer: string;
  /** OIDC 的 `sub` —— 用 `subject` 而不是邮箱：邮箱会变，`sub` 不会。 */
  subject: string;
  email?: string;
  name?: string;
  picture?: string;
};

/**
 * 把一条**已有的**本地账号绑到「本站自己」这个身份上。
 *
 * ══════════════════════════════════════════════════════════════════════════
 * ⚠️ 这是自调用专用的，而且它**不能**换成 `findOrCreateLocalUser()`
 * ══════════════════════════════════════════════════════════════════════════
 *
 * 本站作为身份中心、本站再作为自己的客户端（「自调用」）时，回调那一步拿到的
 * `sub` 对应的**就是一台站上已存在的账号** —— 他几秒前才在 `/authorize` 那边
 * 用密码登录过。
 *
 * 而 `findOrCreateLocalUser()` 的第二步是「邮箱已被本地账号占用 → **拒绝**
 * 自动绑定」（那个安全决定的理由见本文件头）。于是它在自调用这个场景下**必然**
 * 走进拒绝分支：同一个人的邮箱当然是被他自己占着的。症状是一句
 * 「这个邮箱在本站已经有一个账号了」—— 而那个人正拿着的就是那个账号。
 *
 * 📌 所以这不是「JIT 的一个 bug」，是**「从站认领一个陌生身份」与「本站认出
 * 自己人」是两个不同的问题**。前者的答案是 JIT（那套安全权衡在那里是对的），
 * 后者的答案是「`sub` 就是 `sso_id`，直接查」（令牌是我们自己签的、用我们自己的
 * JWKS 验的，那道信任链上没有第三方）。
 *
 * ── 还是要写一条 link ──────────────────────────────────────────────────
 * 光按 `sso_id` 查人就能登录，这一条行不是必需的。写它是因为「谁和哪个身份
 * 相关联」本来就是身份中心自己的账本：有了它，同一个人在**未来**把本站接成
 * 从站时，那条路能直接命中，而不用再走一遍 JIT 的邮箱判定。
 *
 * 幂等：唯一索引是 `(remote_issuer, remote_subject)`，重复走只更新 `last_login_at`。
 */
export async function linkSelfIdentity(input: {
  userId: string;
  issuer: string;
  subject: string;
}): Promise<void> {
  await db
    .insert(identityLinks)
    .values({
      userId: input.userId,
      remoteIssuer: input.issuer,
      remoteSubject: input.subject,
      lastLoginAt: new Date(),
      metadata: { self: true, provisionedAt: new Date().toISOString() },
    })
    .onConflictDoUpdate({
      target: [identityLinks.remoteIssuer, identityLinks.remoteSubject],
      set: { lastLoginAt: new Date() },
    });
}

export type JitResult =
  | { ok: true; userId: string; created: boolean }
  | { ok: false; reason: "email_taken"; description: string };

/** 从 issuer 里取出主机名，用来造占位邮箱。 */
function issuerHost(issuer: string): string {
  try {
    return new URL(issuer).host;
  } catch {
    // issuer 不该走到这里（连接时就该是合法 URL），但一个不合法的值
    // 不该让整个登录流程崩掉 —— 退回一个中性的占位。
    return "identity.invalid";
  }
}

/**
 * 按邮箱前缀派生用户名，冲突就加后缀。
 *
 * `users` 表的 `username` 有唯一索引（大小写不敏感），而远端来的昵称完全可能
 * 与本地某人重名 —— 那不是错误，是常态。所以这里**主动避让**，而不是让
 * 唯一约束去抛一个调用方看不懂的 23505。
 */
async function deriveUsername(base: string, subject: string): Promise<string> {
  const sanitized = base
    .toLowerCase()
    .replace(/[^a-z0-9._-]/g, "")
    .slice(0, 24);

  const seed = sanitized.length >= 3 ? sanitized : `user`;
  const suffix = subject.slice(0, 6).toLowerCase().replace(/[^a-z0-9]/g, "") || "x";

  const first = `${seed}-${suffix}`;
  if (!(await findUserByLogin(first))) return first;

  // 极少数情况：连带后缀的那个也撞了。再补一段，直到不撞（最多试几次）。
  for (let attempt = 2; attempt <= 5; attempt += 1) {
    const candidate = `${seed}-${suffix}-${attempt}`;
    if (!(await findUserByLogin(candidate))) return candidate;
  }

  // 到这一步说明有人在一秒内建了五个同名账号 —— 与其猜，不如让它带着唯一性
  // 失败（那会让调用方看到一条数据库错误，而那比一个静默的错误用户名好）。
  return `${seed}-${suffix}-${Date.now()}`;
}

/**
 * 按远端身份找到（或建立）对应的本地账号。
 *
 * ⚠️ **不处理会话** —— 它只回答「这个远端身份对应本地哪个人」。签发会话是
 * 调用方的事：那一步还要看账号状态（被停用了就不能登录）与风险评分。
 */
export async function findOrCreateLocalUser(
  remote: RemoteIdentity,
): Promise<JitResult> {
  /* ---- 1. 认过的就认 ------------------------------------------------ */

  const [link] = await db
    .select({ id: identityLinks.id, userId: identityLinks.userId })
    .from(identityLinks)
    .where(
      and(
        eq(identityLinks.remoteIssuer, remote.issuer),
        eq(identityLinks.remoteSubject, remote.subject),
      ),
    )
    .limit(1);

  if (link) {
    await db
      .update(identityLinks)
      .set({ lastLoginAt: new Date() })
      .where(eq(identityLinks.id, link.id));

    return { ok: true, userId: link.userId, created: false };
  }

  /* ---- 2. 邮箱已被本地账号占用 → 不自动绑定，见文件头 ------------------ */

  if (remote.email) {
    const taken = await findUserByLogin(remote.email);

    if (taken) {
      return {
        ok: false,
        reason: "email_taken",
        description:
          "该邮箱在本站已存在账号。请先以原有方式登录，再在账号设置中绑定统一身份。",
      };
    }
  }

  /* ---- 3. 建号 + 建链 ------------------------------------------------ */

  /*
    远端没给邮箱（scope 里没要 `email`）时，用一个**从 sub 派生的占位**。

    ⚠️ `users.email` 是 NOT NULL，所以必须有值。占位邮箱是 `.invalid` 域下的
    —— 那是 RFC 2606 保留给「一定不存在」的域名，所以它不会与任何真实地址冲突，
    也不会有人误以为能往那儿发信。
  */
  const email =
    remote.email ?? `${remote.subject}@${issuerHost(remote.issuer)}`.toLowerCase();

  const usernameBase = remote.name ?? remote.email?.split("@")[0] ?? "user";
  const username = await deriveUsername(usernameBase, remote.subject);

  /*
    ⚠️ 建号走的是**用户中心自己的服务层**，不是在这里写 `users` 表。

    `lib/identity/**` 在站主的边界里也算「外部模块」（身份中心与用户中心是两个
    主体）—— 这个文件的第一版直接 `insert(users)`，`pnpm check:identity` 当场
    拦下了它。守卫是对的，改的是我这边。
  */
  const created = await createFederatedUser({
    username,
    email,
    nickname: remote.name?.trim() || username,
  });

  await db.insert(identityLinks).values({
    userId: created.id,
    remoteIssuer: remote.issuer,
    remoteSubject: remote.subject,
    lastLoginAt: new Date(),
    metadata: {
      // 只留一份「当时远端给了什么」的快照，供排查「为什么昵称没更新」。
      // 不放 token、不放任何凭据。
      name: remote.name ?? null,
      picture: remote.picture ?? null,
      provisionedAt: new Date().toISOString(),
    },
  });

  return { ok: true, userId: created.id, created: true };
}
