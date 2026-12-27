import type { AuthenticationResponseJSON } from "@simplewebauthn/server";

import {
  badRequest,
  jsonOk,
  readJsonObject,
  readString,
} from "@/app/api/identity/mfa/http";
import {
  beginPasskeyLogin,
  completeMfaLoginWithPasskey,
} from "@/lib/auth/session";
import { resolveRelyingParty } from "@/lib/identity/mfa";

export const dynamic = "force-dynamic";

/*
  `POST /api/auth/mfa/passkey` —— 第二步的第一趟：拿断言选项。
  `PUT  /api/auth/mfa/passkey` —— 第二步的第二趟：交响应，换会话。

  ══════════════════════════════════════════════════════════════════════════
  ⚠️ 它与 `/api/identity/mfa/passkeys/assertion` 不是同一件事
  ══════════════════════════════════════════════════════════════════════════
  两个端点底下是同一对服务层函数，差别在**身份从哪儿来**：

    `passkeys/assertion`   要求**已经登录**（`withSessionUser`）。它服务的是
                           「加一枚新 Passkey 之前先用旧的确认一下」那条路。
    这一条                  要求**没有会话**，靠的是登录第二步那枚**半会话**。
                           它服务的是「用 Passkey 登录」。

  分开而不是合并成一个带开关的端点，是因为两者的失败方向完全不同：合并之后，
  一个会话被误当成另一个用 —— 那边是「升级验证时用了别人的会话」，这边是
  「登录时拿了一个已登录的人的身份」。而这两种在代码上都只是一行判断。

  ── 为什么是 route handler 而不是 server action ─────────────────────────
  WebAuthn 中间那一步（`navigator.credentials.get()`）跑在浏览器里，服务端发不了。
  所以必须分成两趟：一趟把选项发下去，一趟把响应收上来。而 server action 的形态是
  「一次提交一个表单」，硬塞两趟会变成两个互相不知道对方的 action。

  ── 它不做人机验证 ─────────────────────────────────────────────────────
  能走到这一步的前提是上一步已经过了 `auth.login` 那道闸（密码 + 人机验证），
  而且手里有一枚有效的半会话。在这里再跑一遍 captcha 是让用户在同一个动作里
  被问两遍。与 `completeMfaLoginAction` 同一条。
*/

export async function POST(request: Request) {
  const started = await beginPasskeyLogin({
    rp: await resolveRelyingParty(request),
  });

  /*
    ⚠️ 「没有半会话」不是 400 而是 401。

    客户端据此知道该做的是**回到密码那一步**，而不是重新点一次按钮 ——
    而 400 会让它以为是自己这次请求写错了。
  */
  if (started.kind !== "ok") {
    return jsonOk({ error: "expired", message: "这一步已经过期了，请重新登录。" }, 401);
  }

  return jsonOk(
    { options: started.options, challenge: started.challenge },
    201,
  );
}

export async function PUT(request: Request) {
  const body = await readJsonObject(request);
  const challenge = readString(body, "challenge");
  const response = body.response;

  if (!challenge) return badRequest("缺少 challenge。");
  if (typeof response !== "object" || response === null) {
    return badRequest("缺少 response。");
  }

  const outcome = await completeMfaLoginWithPasskey({
    rp: await resolveRelyingParty(request),
    challenge,
    response: response as AuthenticationResponseJSON,
  });

  switch (outcome.kind) {
    case "ok":
      /*
        ⚠️ 只回昵称，不回整个用户对象。

        这个端点的响应会进浏览器的 devtools 与任何中间代理的日志，而登录这一步
        还没有必要把一个人的完整投影发出去。前端拿昵称只为了那句欢迎语。
      */
      return jsonOk({ nickname: outcome.user.nickname });

    case "invalid":
      return jsonOk({ error: "invalid", message: "这枚 Passkey 没有通过校验。" }, 403);

    case "exhausted":
      return jsonOk(
        { error: "exhausted", message: "试错次数太多了，请重新登录。" },
        403,
      );

    case "expired":
      return jsonOk({ error: "expired", message: "这一步已经过期了，请重新登录。" }, 401);
  }
}
