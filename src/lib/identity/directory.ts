import "server-only";

import type { User, UserGender, UserRole, UserStatus } from "@/lib/db/schema";
import { countUsers, findUserByLogin, getUserById } from "@/lib/services/users";
import { openUserRow } from "@/lib/services/user-protected-fields";

/*
  ══════════════════════════════════════════════════════════════════════════
  统一身份中心读取「人」的唯一出口。
  ══════════════════════════════════════════════════════════════════════════

  站主的硬要求：「全部的用户数据应当通过用户中心自己的对外 API 模块访问，
  **禁止任何外部模块直接访问用户中心**。」

  按这条，**统一身份中心自己也算外部模块** —— 本站的用户中心与身份中心是两个
  主体，两者之间也走 API。所以这个文件**不查 `users` 表**，它调用的是
  `lib/services/users.ts`，也就是用户中心的服务层。

  ── 为什么这一层要做投影，而不是直接转手 `User` ──────────────────────────
  `services/users.ts` 返回的是**整行**，包含 `passwordHash`。身份中心**完全不需要
  口令** —— 校验密码是用户中心自己的事（`authenticate()`），身份中心走的是
  OIDC，那是一条与口令无关的路径。

  所以这里在函数内部就把整行投影成 `IdentityProfile`，**绝不把 `User` 往外传**。
  多一层结构换来的是：拿到 `IdentityProfile` 的人**没有可泄露的口令字段** ——
  这比「记得别把 passwordHash 放出去」可靠。

  ── 这个文件要守住的不变量 ────────────────────────────────────────────────
  1. 不 import `db`，不 import 任何表定义（上面的 import 只有类型）；
  2. 对外只返回 `IdentityProfile`；
  3. 想加新的读取方式，就调用户中心已有的函数，**不要在这里写 SQL**。

  `scripts/check-identity-boundary.ts`（`pnpm check:identity`）会强制第 1 条。
  ⚠️ 但这条规矩**只在 `src/` 内成立** —— 探针脚本（`scripts/`）要造夹具时
  可以直接写库，那是测试代码，不对外提供服务。
*/

/**
 * 身份中心眼里的一个人。
 *
 * ⚠️ **这里没有 `passwordHash`，而且不该有。** 见文件头的说明。
 *
 * 与 `PublicUser`（用户中心给前台看的投影）刻意分开：那个是给**浏览者**看的，
 * 字段挑得更少（连 email 与 status 都没有）。这个是给**身份中心**内部用的，
 * 它需要 email（做账号匹配）与 status（判断能不能签发身份）。两者用途不同，
 * 合起来只会让其中一个拿到超出需要的字段。
 */
export type IdentityProfile = {
  id: string;
  /** 本地可读编号。将来若要对外暴露账号编号，用它而不是 uuid。 */
  uid: number;
  /** 跨站身份锚点。OIDC 的 `sub` 从这里来。 */
  ssoId: string;
  username: string;
  email: string;
  nickname: string;
  avatarUrl: string | null;
  role: UserRole;
  status: UserStatus;

  /*
    ⚠️ 下面这两个是**给 OIDC 用的**，而它们与上面那几个的分别在于「发不发出去」：

    它们会作为标准 claim 出现在 userinfo 与 ID Token 里（`website` 与 `gender`，
    OIDC Core 5.4 里本来就有这两个）。而签名、GitHub、Discord 那三项**不发** ——
    它们没有标准 claim 名，而新增一个自定义 scope 必须先有人需要它，否则就是
    `scopes.ts` 文件头说的那种「对用户的空承诺」。
  */
  websiteUrl: string | null;
  gender: UserGender;
  /*
    下面两项给 OIDC 的两个标准 claim 用（2026-10-15 加）：

      email_verified  邮箱是否已验证。该 claim 在 OIDC 里属于 email scope，
                      而「是否已验证」若无该 claim 就只能靠猜 —— 接入方把未验证
                      的邮箱当已验证的用，是一次真实的接管面。
      updatedAt       资料最后更新时间（`profile` scope 的 `updated_at`）。

    两者都取自已有的列，不新增数据；加进来是因为「有数据源却无出口」。
  */
  emailVerifiedAt: Date | null;
  updatedAt: Date;
};

/**
 * 整行 → 身份视图。**显式挑字段**，不用展开运算符 ——
 * 展开的话，将来 `users` 加一列敏感字段，它会**自动**出现在这里，
 * 而没有任何一行代码被改动过。
 */
export function toIdentityProfile(user: User): IdentityProfile {
  return {
    id: user.id,
    uid: user.uid,
    ssoId: user.ssoId,
    username: user.username,
    email: user.email,
    nickname: user.nickname,
    avatarUrl: user.avatarUrl,
    role: user.role,
    status: user.status,
    websiteUrl: user.websiteUrl,
    gender: user.gender,
    emailVerifiedAt: user.emailVerifiedAt,
    updatedAt: user.updatedAt,
  };
}

/** 按主键找一个人。没有就返回 `null`。 */
export async function findIdentityById(
  id: string,
): Promise<IdentityProfile | null> {
  const user = await getUserById(id);
  return user ? toIdentityProfile(user) : null;
}

/**
 * 按登录标识（用户名或邮箱，大小写不敏感）找一个人。
 *
 * 走的是用户中心自己的 `findUserByLogin` —— 大小写不敏感那套规则只在那一处
 * 实现。身份中心另写一份的话，两边迟早会对「Alice 与 alice 是不是同一个人」
 * 给出不同答案，而那种分歧只在有人用大写注册时才暴露。
 */
export async function resolveIdentityForLogin(
  identifier: string,
): Promise<IdentityProfile | null> {
  const user = await findUserByLogin(identifier);

  /*
    findUserByLogin 刻意返回原始行（登录热路径不欠解密开销），所以此处自行把
    受保护的七列解开再投影 —— 身份中心的 gender 与 website 是 OIDC claim 的来源，
    不能带着密文往外走。
  */
  return user ? toIdentityProfile(await openUserRow(user)) : null;
}

/**
 * 站上一共有几个人。
 *
 * 与上面两个同一个形状：**转手用户中心**，自己不写 SQL（那条不变量在文件头写着，
 * `pnpm check:identity` 强制它）。仪表盘要这个数，而它不该自己去数 `users` 表。
 *
 * 返回的是数字而不是 `IdentityProfile[]`：调用方要的是「几个」，
 * 把整列人取回来再 `.length` 会让每个用户的 email 在内存里过一遍。
 */
export async function countIdentityProfiles(): Promise<number> {
  return countUsers();
}
