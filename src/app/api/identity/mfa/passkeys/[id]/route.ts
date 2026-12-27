import { removePasskey, renamePasskey } from "@/lib/identity/mfa";

import { badRequest, jsonOk, readJsonObject, readString, runWithUser } from "../../http";

export const dynamic = "force-dynamic";

/*
  `PATCH  /api/identity/mfa/passkeys/[id]` —— 改名字。
  `DELETE /api/identity/mfa/passkeys/[id]` —— 移除。

  ⚠️ `[id]` 是**数据库主键**（`identity_webauthn_credentials.id`），
  不是凭据 ID。两者不一样，而且这个选择是有意的：凭据 ID 是验证器生成的
  不透明字节串，把它放进 URL 意味着它会出现在访问日志、Referer、
  浏览器历史里 —— 而它正是「把一次断言伪装成这条凭据」所需要的输入之一。
  主键只在本站内有意义，泄露出去什么也做不了。

  ⚠️ **归属校验在服务层，而且写在 `WHERE` 里**（`user_id = ?`）——
  不是「先查一次确认是我的、再按 id 改」。那种写法在并发下有两个语句的缝隙，
  而这一个在 SQL 层就是原子的。见 `credentials.ts` 的 `renamePasskey`。

  ⚠️ 这两个处理器用 `runWithUser` 而不是 `withSessionUser`：
  带动态段的路由第二个参数是 `context`，而后者只收 `request`。
  理由写在 `http.ts` 里 —— 别为了统一去改那个签名，Next 会校验它。
*/

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  const { id } = await context.params;

  return runWithUser(async (user) => {
    const body = await readJsonObject(request);
    const name = readString(body, "name");

    if (!name) return badRequest("缺少 name。");

    await renamePasskey({ userId: user.id, passkeyId: id, name });

    return jsonOk({ renamed: true });
  });
}

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  const { id } = await context.params;

  return runWithUser(async (user) => {
    await removePasskey({ userId: user.id, passkeyId: id });

    return jsonOk({ removed: true });
  });
}
