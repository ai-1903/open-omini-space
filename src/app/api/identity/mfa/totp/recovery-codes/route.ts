import { regenerateRecoveryCodes } from "@/lib/identity/mfa";

import { badRequest, jsonOk, readJsonObject, readString, withSessionUser } from "../../http";

export const dynamic = "force-dynamic";

/*
  `POST /api/identity/mfa/totp/recovery-codes` —— 换一批恢复码。

  ⚠️ **要带一枚验证码或恢复码。** 恢复码是能直接过第二因素的东西，
  所以「重发一批」等价于**凭空造一把新的万能钥匙**。少了这道校验，
  一个偷到会话的人点一下就能拿到一份永久有效的第二因素 ——
  第二因素就从「多一道门」变成「一道他可以自己配钥匙的门」。

  旧的十枚**当场全部作废**（服务层在同一个事务里删掉再插）。
  所以这个响应里的十枚是**唯一一份**：库里存的是散列，读不回来。
*/
export const POST = withSessionUser(async ({ user, request }) => {
  const body = await readJsonObject(request);
  const code = readString(body, "code");

  if (!code) return badRequest("重新生成恢复码需要提供一枚验证码或恢复码。");

  return jsonOk(await regenerateRecoveryCodes({ userId: user.id, code }));
});
