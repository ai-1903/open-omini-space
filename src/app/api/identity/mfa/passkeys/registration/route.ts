import type { RegistrationResponseJSON } from "@simplewebauthn/server";

import {
  finishPasskeyRegistration,
  resolveRelyingParty,
  startPasskeyRegistration,
} from "@/lib/identity/mfa";

import {
  badRequest,
  featureDisabled,
  jsonOk,
  readJsonObject,
  readStepUpProof,
  readString,
  withSessionUser,
} from "../../http";

export const dynamic = "force-dynamic";

/*
  `POST /api/identity/mfa/passkeys/registration` —— 注册第一步：拿注册选项。
  `PUT  /api/identity/mfa/passkeys/registration` —— 注册第二步：提交响应。

  与 TOTP 那两个方法同一个形状，理由也一样：中间那一步（用户在设备上
  「按一下指纹」）是**浏览器与验证器之间**发生的，服务端插不进去 ——
  它能做的只有「发一个挑战」和「收一个响应」。两个方法不是设计选择，
  是 WebAuthn 本身的形状。

  ⚠️ 两个响应里都**没有凭据内容**：`POST` 给的是选项与挑战（挑战本身不是秘密，
  它必须能被浏览器拿到），`PUT` 给的是列表项那个形状（不含凭据 ID 与公钥）。

  ── `PUT` 的 body 里可能要带 `stepUp` ────────────────────────────────────
  账号**已经有第二因素**时（TOTP 或已有的 Passkey），这一步必须先证明一次身份。
  「登记一条新 Passkey」是能**永久接管账号**的动作：新凭据不会过期，
  而这一步的入口只是一个已登录会话。

  两种证明都可以，看手边有什么：
      { "stepUp": { "kind": "code", "code": "123456" } }
      { "stepUp": { "kind": "assertion", "challenge": "...", "response": {...} } }
  账号还没有任何第二因素时不必带 —— 否则第一次开启就成了死锁。

  ── `rp` 的解析在**每个方法里各做一次**，而不是模块顶层 ────────────────────
  模块顶层跑一次的话，那一次求值发生在**模块首次被加载**时 —— 早于任何请求。
  而它要读设置（`site.url`）。结果是「改了站点地址之后 Passkey 要等重启才生效」，
  或者更糟：一次构建期的求值把值固化进产物。每次请求现读，代价是一次设置查询。
*/

export const POST = withSessionUser(async ({ user, request }) => {
  /*
    ⚠️ **全站关掉 Passkey 之后就不能新登记了** —— 与 TOTP 那一条同一个理由
    （见 `../../http.ts` 的 `featureDisabled`）。

    📌 只挡 `POST`（第一步）。`PUT`（提交响应）与 `/passkeys/[id]` 的移除都不挡 ——
    一个已经按了指纹的人要能把它走完，已登记的也要能移除。
  */
  const disabled = await featureDisabled("passkey");
  if (disabled) return disabled;

  return jsonOk(
    await startPasskeyRegistration({
      userId: user.id,
      rp: await resolveRelyingParty(request),
    }),
    201,
  );
});

export const PUT = withSessionUser(async ({ user, request }) => {
  const body = await readJsonObject(request);
  const challenge = readString(body, "challenge");
  const response = body.response;
  const name = readString(body, "name");

  if (!challenge) return badRequest("缺少 challenge。");
  if (typeof response !== "object" || response === null) return badRequest("缺少 response。");

  return jsonOk(
    await finishPasskeyRegistration({
      userId: user.id,
      rp: await resolveRelyingParty(request),
      challenge,
      response: response as RegistrationResponseJSON,
      name,
      stepUp: readStepUpProof(body),
      /*
        UA 只作为失败事件的诊断线索带进服务层 —— 服务层不读请求（见
        lib/identity/mfa/credentials.ts 的文件头），所以线索必须由路由层显式传入。
      */
      clientHint: { userAgent: request.headers.get("user-agent") },
    }),
    201,
  );
});
