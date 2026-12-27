import { getMfaStatus } from "@/lib/identity/mfa";

import { jsonOk, withSessionUser } from "./http";

export const dynamic = "force-dynamic";

/*
  `GET /api/identity/mfa` —— **当前登录这位**的第二因素状态。

  返回 TOTP 开没开、有几条 Passkey、还剩几枚恢复码。

  ⚠️ 这里**不含任何凭据内容**：没有密钥、没有恢复码、没有凭据 ID。
  一个「看一眼状态」的接口不该顺带把能用的东西交出去 ——
  这也是它和下面那几个 `POST` 的分界线：读是读，取凭据是另一回事。
*/
export const GET = withSessionUser(async ({ user }) => jsonOk(await getMfaStatus(user.id)));
