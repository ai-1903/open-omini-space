import type { AuthenticationResponseJSON } from "@simplewebauthn/server";
import { cookies } from "next/headers";

import {
  finishPasskeyAuthentication,
  resolveRelyingParty,
  startPasskeyAuthentication,
} from "@/lib/identity/mfa";
import { DEVICE_COOKIE } from "@/lib/security/device";

import { badRequest, jsonOk, readJsonObject, readString, withSessionUser } from "../../http";

export const dynamic = "force-dynamic";

/*
  `POST /api/identity/mfa/passkeys/assertion` —— 断言第一步：拿断言选项。
  `PUT  /api/identity/mfa/passkeys/assertion` —— 断言第二步：提交响应。

  ══════════════════════════════════════════════════════════════════════════
  ⚠️ 这两个端点**和登录那一轮没有关系**
  ══════════════════════════════════════════════════════════════════════════
  登录路径**不会**来调它们。理由很直接：登录那一刻还没有会话，
  而这一层的每个端点都要求先登录（见 `http.ts` 里那段「谁在调」）。
  真正的登录集成会**直接调服务层的 `finishPasskeyAuthentication()`** ——
  它与这里用的是同一个函数，只是入口不同。

  那这两个端点留着做什么？**给已登录的人做升级验证（step-up）。**
  也就是「添加 Passkey 之前，先用现有的 Passkey 确认一下」那条路 ——
  `{ "stepUp": { "kind": "assertion", "challenge": …, "response": … } }`
  里那对 challenge/response 就是从这两个端点拿的。

  ── 为什么不单独开一个 `/verify` 端点 ────────────────────────────────────
  看起来方便，但那会诱使调用方拿它「检查一下码对不对」——
  而 TOTP 的校验**会消耗掉当前那一步**（防重放，见 `totp.ts` 的 `minStep`）。
  一个用来「看一眼」的端点把用户的码烧掉，是那种只有用户会发现的坑。
  需要校验的地方，校验都发生在**它自己那个动作里面**
  （关闭要带码、重发恢复码要带码、加 Passkey 要带证明）。
*/

export const POST = withSessionUser(async ({ user, request }) =>
  jsonOk(
    await startPasskeyAuthentication({
      userId: user.id,
      rp: await resolveRelyingParty(request),
    }),
    201,
  ),
);

export const PUT = withSessionUser(async ({ user, request }) => {
  const body = await readJsonObject(request);
  const challenge = readString(body, "challenge");
  const response = body.response;

  if (!challenge) return badRequest("缺少 challenge。");
  if (typeof response !== "object" || response === null) return badRequest("缺少 response。");

  /*
    访客标识从设备 Cookie 读。断言可能因为「凭据没登记过」而失败，该时刻服务层
    拿不到账号（凭据反查是空的），只有该 cookie 能回答「同一个访客试了几次」。
    与 readVisitorIdentity() 取的是同一个 cookie，此处只要该值，所以不整份读。
  */
  const deviceId = (await cookies()).get(DEVICE_COOKIE)?.value ?? null;

  const result = await finishPasskeyAuthentication({
    rp: await resolveRelyingParty(request),
    challenge,
    response: response as AuthenticationResponseJSON,
    // UA 只作失败事件的诊断线索，不参与任何判断。见上面 registration 路由同一条注释。
    clientHint: { userAgent: request.headers.get("user-agent") },
    deviceId,
  });

  /*
    ⚠️ `finishPasskeyAuthentication` 返回的 `userId` 是**从凭据反查出来的**，
    不是请求里给的。这里再比一次「它是不是当前这位」——
    第二次比较看起来多余（上一行刚证明过），但它挡的是这种情况：
    一个登录着的 A，拿到了 B 的一条凭据（共用电脑上 B 忘了清理），
    于是完成了 A 的升级验证。不比对的话这件事不会被任何地方发现。
  */
  if (result.userId !== user.id) return badRequest("这次确认用的凭据不属于当前账号。");

  return jsonOk({ passkeyId: result.passkeyId });
});
