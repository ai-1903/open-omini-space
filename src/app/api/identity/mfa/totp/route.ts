import { currentSessionTokenHashes } from "@/lib/auth/session-store";
import { beginTotpEnrollment, confirmTotpEnrollment } from "@/lib/identity/mfa";

import {
  badRequest,
  featureDisabled,
  jsonOk,
  readJsonObject,
  readString,
  withSessionUser,
} from "../http";

export const dynamic = "force-dynamic";

/*
  `POST /api/identity/mfa/totp` —— 开启双重验证的**第一步**：生成密钥。
  `PUT  /api/identity/mfa/totp` —— **第二步**：验一次码，确认开启。

  ══════════════════════════════════════════════════════════════════════════
  ⚠️ 为什么这两步是两个 HTTP 方法，而不是一个「提交密钥」的接口
  ══════════════════════════════════════════════════════════════════════════
  因为在这两步之间，**凭据还不算数**。

  `POST` 写完只是库里多了一行 `confirmed_at IS NULL` 的记录，它不参与任何校验。
  用户拿着扫码得到的密钥去验证器里加一条，再把验证器算出来的六位数交回来 ——
  `PUT` 验过之后它才生效。

  合成一步的写法（「用户提交密钥，我们存下来就开通」）会留下一个真实的坑：
  用户扫了码、没输验证码就关掉了页面，而系统认为他已经开了。
  那一刻他既没确认过自己的验证器能算对，也从没见过恢复码 ——
  下次登录他就被自己关在门外了。

  ── 两个响应里都带凭据，**都只此一次** ───────────────────────────────────
  `POST` 返回 base32 密钥与 `otpauth://` 链接，`PUT` 返回十枚恢复码。
  三样都是一次性的，库里只存密钥的密文与恢复码的散列 —— 读不回来。
  所以这两个响应绝不能进任何缓存（`no-store` 在 `http.ts` 里已设）。
*/

export const POST = withSessionUser(async ({ user }) => {
  /*
    ⚠️ **全站关掉双重验证之后就不能新开了**（站主 2026-09-13 定的语义里那第三条）。
    少了这一句，后台那个开关只管登录不再问 —— 而用户仍然能开出一枚永远不起作用的
    凭据，界面上还会告诉他「已开启」。那是这一页最不该有的状态。

    📌 只挡 `POST`（开始登记）。下面的 `PUT`（确认）与 `totp/disable` 都不挡 ——
    一个已经扫了码的人要能把它走完，也不能被锁在一件关不掉的事里。
  */
  const disabled = await featureDisabled("totp");
  if (disabled) return disabled;

  // 201：这是一次「创建了资源」的动作（创建了那条未确认的凭据）。
  return jsonOk(await beginTotpEnrollment(user.id), 201);
});

export const PUT = withSessionUser(async ({ user, request }) => {
  const body = await readJsonObject(request);
  const code = readString(body, "code");

  if (!code) return badRequest("缺少 code。");

  /*
    ⚠️ `keepSessionHashes` 在这里给 —— **只有这一层知道「当前是哪个浏览器」**。

    服务层开启双重验证之后会作废该账号别处的会话（用户通常以为那些已经断了），
    但不该把正在操作的人一起踢出去。哪些算「别处」由这一次请求的 cookie 决定，
    而请求相关的东西只到这一层为止：再往里走，服务层就绑死在 HTTP 上了
    （`probe-identity-mfa-db` 就是那么崩的）。
  */
  return jsonOk(
    await confirmTotpEnrollment({
      userId: user.id,
      code,
      keepSessionHashes: await currentSessionTokenHashes(),
    }),
  );
});
