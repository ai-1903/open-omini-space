import { currentSessionTokenHashes } from "@/lib/auth/session-store";
import { disableTotp } from "@/lib/identity/mfa";

import { badRequest, jsonOk, readJsonObject, readString, withSessionUser } from "../../http";

export const dynamic = "force-dynamic";

/*
  `POST /api/identity/mfa/totp/disable` —— 关闭双重验证。

  ⚠️ **关闭要带一枚验证码或恢复码**，不是「已登录就能关」。

  关闭第二因素是一个**只要登录着就能做**的动作，而「登录着」恰恰是攻击者
  拿到会话之后的状态。要求现场提供一枚 TOTP 码或恢复码，才能把
  「偷到一个 cookie」与「拿到账号」重新分开 —— 这正是 Google / Apple
  在关掉两步验证时都要你再验一次的原因。

  用**恢复码**也放行，而且必须放行：丢了验证器的人只有这条路。
  （用掉一枚、换回一个关掉的状态，是他自己的选择。）

  ── 为什么是 POST 而不是 DELETE ──────────────────────────────────────────
  HTTP 允许 DELETE 带 body，但**实践中不可靠**：若干客户端、代理、以及一些
  抓包与测试工具会把 DELETE 的 body 丢掉。而这个请求**必须**带上那枚码 ——
  丢掉 body 的后果不是报错，是「关闭请求发出去了、码没到」，看起来像校验失败。
  换成一个语义上同样成立的 POST，把不确定因素去掉。
*/
export const POST = withSessionUser(async ({ user, request }) => {
  const body = await readJsonObject(request);
  const code = readString(body, "code");

  if (!code) return badRequest("关闭双重验证需要提供一枚验证码或恢复码。");

  /*
    `keepSessionHashes` 与开启那一路同一个理由：服务层会断掉别处的会话，
    但正在操作的这个浏览器要留下。哪些算「别处」只有这一层知道。
  */
  const { revokedSessions } = await disableTotp({
    userId: user.id,
    code,
    keepSessionHashes: await currentSessionTokenHashes(),
  });

  /*
    返回一个明确的 `disabled`，而不是像别处那样回 `{}`。
    关闭之后「TOTP 那一行已经没了」这件事，调用方拿不到别的证据 ——
    让它去再发一次 `GET /api/identity/mfa` 只是多一次往返。

    `revokedSessions` 是「别处被断掉了几条」。服务层在关闭成功之后会把该账号
    其他设备上的会话一并作废（当前浏览器保留），而这个数只有它知道 ——
    界面要靠它决定提不提示「其他设备已退出登录」。
  */
  return jsonOk({ disabled: true, revokedSessions });
});
