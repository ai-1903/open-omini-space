import { listPasskeys } from "@/lib/identity/mfa";

import { jsonOk, withSessionUser } from "../http";

export const dynamic = "force-dynamic";

/*
  `GET /api/identity/mfa/passkeys` —— **当前登录这位**已登记的 Passkey 列表。

  ⚠️ 列表里**没有凭据 ID，也没有公钥**。那两样对用户没有任何意义
  （他看到的是一串乱码），而对攻击者有用 —— 它们是把一次断言伪装成
  「这条凭据」所需要的全部输入。要删要改名，用列表里那个 `id`（数据库主键，
  只在本站内有意义）就够了。

  这与 `console/sessions.ts` 里那条 `safeMetadata()` 是同一个思路：
  **对外给出的形状，按「对方要拿它做什么」来裁剪，而不是按「我手里有什么」。**
*/
export const GET = withSessionUser(async ({ user }) => jsonOk(await listPasskeys(user.id)));
