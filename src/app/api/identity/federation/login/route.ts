import { cookies } from "next/headers";

import { randomToken } from "@/lib/identity/crypto";
import { getFederation } from "@/lib/identity/federation";
import {
  buildAuthorizationUrl,
  discoverProvider,
  selfOrigin,
} from "@/lib/identity/oidc-client";
import { resolveIssuer } from "@/lib/identity/issuer";
import { getSelfHosting } from "@/lib/identity/self-hosting";
import { resolveSsoEntry } from "@/lib/identity/sso-entry";
import { secureCookies } from "@/lib/security/cookie-security.server";
import { FEDERATION_COOKIE, FEDERATION_TTL_SECONDS } from "../cookie";

export const dynamic = "force-dynamic";

/*
  统一身份认证的起点：把用户送去该去的那个身份中心。

  ══════════════════════════════════════════════════════════════════════════
  ⚠️ 它有**两条路**，按运行模式选（站主 2026-09-12 定）
  ══════════════════════════════════════════════════════════════════════════

    · 本站是**从站** → 远端那台 iCe ID（`getFederation()`）
    · 本站是**主站** → **它自己**（`getSelfHosting()`）

  第二条不是「绕远路」，是站主明确的设计：他把身份中心与个人空间当**两个
  独立的模块**，所以主站模式下本站登录依然是「去身份中心走一遍 OIDC」——
  而不是进程内直接签会话。这样身份中心将来真的拆出去时，这条链路一个字不用改。

  ⚠️ 这两条**在修改前只有第一条**。主站模式下 `getFederation()` 返回 `null`
  （它的查询带着 `is_self = false`），于是自调用会撞上「本站还没有连接统一身份
  中心」—— 一句在那种情境下毫无意义的话。

  ── 它只做三件事 ────────────────────────────────────────────────────────
  发现身份中心、生成这次的 `state`/PKCE/`nonce`、把用户送走。
  真正的工作在回调那一步。

  ── 为什么这次登录的状态存在 cookie 里，而不是数据库 ────────────────────
  它活不过几分钟，而且**只对发起它的那个浏览器有意义**。放数据库要多一张表、
  多一套清理，换来的只是「能在服务端看到别人登录到一半的状态」—— 那不是我们
  需要的。cookie 是 httpOnly + 短寿命的，比放 localStorage 安全得多。
*/

/** cookie 里的那点状态。字段名短，因为整包要塞进一个 4KB 的 cookie。 */
type PendingLogin = {
  /**
   * 这一次走的是哪条路。
   *
   * ⚠️ **必须存在 cookie 里，回调时不能重新判。** 模式是会被改的：用户发起
   * 登录、站长正好在这几秒里切了模式的话，回调重新判定就会：
   *   · 拿**本站**的秘钥去跟**远端**换令牌 → 客户端认证失败；
   *   · 或者反过来，跳过 JIT 去按 `sso_id` 查一个远端来的 `sub` → 查不到人。
   * 两条路换令牌的方式、以及「回来后怎么认人」都不一样，所以这是一件
   * **随这次登录一起发生的事实**，不是一个可以事后重新推导的配置。
   */
  kind: "self" | "remote";
  /** 身份中心回调时带回来，用来证明「这次回调对应的是我发起的那次登录」。 */
  state: string;
  /** PKCE 的原文。换令牌时出示。 */
  verifier: string;
  /** 我们生成的 nonce，验 ID Token 时比对。 */
  nonce: string;
  /** 登录完成后送回哪里。**已经过校验**（见下）。 */
  returnTo: string;
};

/**
 * 校验 `return_to`。
 *
 * ⚠️ **只接受站内的相对路径。** 用户（或一个骗他点链接的人）能控制这个参数，
 * 而把它原样用于跳转就是**开放重定向** —— 一个看起来在我们域名下的地址，
 * 实际把用户送去别处。这与 `redirect_uri` 那条是同一类问题，判据也一样：
 * **别让用户提供的字符串决定去哪儿**。
 *
 * 判据是「以单个 `/` 开头」：
 *   - `//evil.com` 与 `/\evil.com` 都以 `/` 开头，但会被浏览器当成**协议相对**
 *     地址跳出去 —— 所以第二个字符也不能是 `/` 或 `\`
 *   - `https://evil.com` 不以 `/` 开头，直接拒
 *
 * ⚠️ **再加一条：不许是 `/api/…`。**（2026-09-13 补）
 *
 * 这条与上面那两条防的不是一回事 —— 它防的是**我们自己**：
 *
 *     /api/identity/federation/login?return_to=%2Fapi%2Fidentity%2Ffederation%2Fcallback
 *
 * 实测撞到过。流程走通之后回调把用户送回**它自己**（那时参数已经没了），
 * 于是又跑一次回调、判定「缺少必要参数」，用户看到一句看不懂的错。
 * 而且他会陷在那儿：再点一次按钮，`return_to` 还是同一个地址。
 *
 * 判据是：**`return_to` 是「人该落回来的地方」，而 route handler 不是。**
 * 客户端那一半（`components/auth/sso-button.tsx`）也补了同一条 ——
 * 两处都要，因为这个参数是用户能控制的。
 */
function safeReturnTo(raw: string | null): string {
  if (!raw) return "/";
  if (!raw.startsWith("/")) return "/";
  if (raw.startsWith("//") || raw.startsWith("/\\")) return "/";
  if (raw.startsWith("/api/")) return "/";
  return raw;
}

/**
 * 去我们自己的错误页。
 *
 * ⚠️ 第二个参数是**短 slug，不是句子**（如 `not_connected`）——
 * `/identity/error` 那一页只认 `IDENTITY_ERROR_REASONS` 里的键，查不到就
 * 一个字都不显示。理由写在那一页的文件头：`error_description` 完全由请求方
 * 控制，回显它等于让人在我们的域名上写任意文案。
 */
function failure(reason: string): Response {
  const url = new URL("/identity/error", "http://placeholder");
  url.searchParams.set("error", "federation_unavailable");
  url.searchParams.set("error_description", reason);

  return new Response(null, {
    status: 302,
    headers: { location: `${url.pathname}${url.search}` },
  });
}

export async function GET(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const returnTo = safeReturnTo(url.searchParams.get("return_to"));

  /*
    该走哪条路 —— 复用 `resolveSsoEntry()`，而不是在这里再判一次模式。

    ⚠️ **两处各判一遍确实不会「功能上出错」，但会让以后加一种模式时只改一处。**
    而这条判定还有个副作用是好的：`null` 在这里意味着「这条路根本不该有人点」——
    前台那时不渲染按钮，所以走到这里多半是有人手工拼了地址。
  */
  const entry = await resolveSsoEntry();

  if (!entry) {
    return failure("identity_disabled");
  }

  /*
    两条路各自取出「客户端身份」与「身份中心地址」。下面的流程完全一样 ——
    这正是自调用能复用的原因：**本站作为客户端时，走的正是从站连主站那条路**。

    📌 `"inline"`（主站 + 登录窗本身就是身份表单）**落进下面那个 `else`**，
    也就是照 `"self"` 处理。这是有意的，不是漏判：那一种模式下前台不渲染任何
    按钮，所以正常走不到这里；而万一有人手工拼了这个地址，把他送去本站自己的
    `/authorize` 仍然是对的 —— 那本来就是这个主站的身份中心入口。
    只不过那种模式**不要求**自调用三件套（见 `decideSsoEntry`），所以没建的话
    这里会如实报 `not_ready`，而不是静悄悄地失败。
  */
  let identityCenter: string;
  let clientId: string;

  if (entry.kind === "remote") {
    const federation = await getFederation();

    if (!federation) {
      return failure("not_connected");
    }

    identityCenter = federation.issuer;
    clientId = federation.clientId;
  } else {
    const self = await getSelfHosting();

    if (!self) {
      return failure("not_ready");
    }

    /*
      ⚠️ 地址**现算**，不用 `identity_interkeys.remote_issuer` 里存的那个。
      理由写在 `getSelfHosting()` 的注释里：存的是 provision 当时的地址，
      站点换域名之后就过期了，而后果是「一条看起来配置齐全、却永远连不上
      的自调用」。远端那条不能现算（我们不知道它的地址），只能存。
    */
    identityCenter = await resolveIssuer(request);
    clientId = self.clientId;
  }

  let provider;
  try {
    /*
      ⚠️ 自调用时**取文档走内部地址**（`selfOrigin()` 按 `PORT` 推出来的那个，
      不是配置项）—— 对外地址在我们自己的容器里访问不到它自己。
      远端那条不能传：内部地址只对「本站自己」有意义，传给远端会把它的
      令牌端点改写成本站内部地址。
    */
    provider = await discoverProvider(identityCenter, {
      fetchOrigin: entry.kind === "self" ? selfOrigin() : null,
    });
  } catch {
    /*
      ⚠️ **不把底部错误往上抛给用户看。** 它可能是 `fetch failed` 这种，而
      用户能做的只有「告诉站长」。所以这里换一句他看得懂的话 —— 细节留给日志。
    */
    return failure("unreachable");
  }

  const issuer = await resolveIssuer(request);
  // 回调地址**必须**是本站的公开地址（issuer），不是容器里看到的那个 ——
  // 同一个理由见 `oauth/authorize/route.ts`。自调用时它也是本站地址，
  // 而 `provisionSelfHosting()` 登记进 `identity_clients.redirect_uris` 的
  // 正是同一个字符串，两边必须逐字一致。
  const redirectUri = `${issuer}/api/identity/federation/callback`;

  const pending = buildAuthorizationUrl({
    provider,
    clientId,
    redirectUri,
    // 最小 scope：这三个是「知道他是谁」所需的全部。
    scopes: ["openid", "profile", "email"],
  });

  const payload: PendingLogin = {
    /*
      ⚠️ 这里**记的是「走哪条换令牌的路」，不是 `entry.kind` 原样**。

      `"inline"` 落进自调用那一支（见上面那段），所以换成令牌的方式与 `"self"`
      完全一样 —— 回调那一侧只分得清「本站」与「远端」两种，也确实只需要分清
      这两种。把 `"inline"` 原样写进 cookie 的话，回调要么认不出它，
      要么被迫多学一个语义相同、含义却更窄的取值。

      📌 这个类型是 `"self" | "remote"` 而不是 `SsoEntry["kind"]`，正是因为这个
      区别：一个是「这次登录怎么换令牌」，另一个是「前台的按钮长什么样」。
    */
    kind: entry.kind === "remote" ? "remote" : "self",
    state: pending.state,
    verifier: pending.codeVerifier,
    nonce: randomToken(24),
    returnTo,
  };

  const store = await cookies();
  store.set(FEDERATION_COOKIE, JSON.stringify(payload), {
    httpOnly: true,
    // 按这一次请求的协议判，不读 NODE_ENV —— 见 `lib/security/cookie-security.ts`。
    secure: await secureCookies(),
    sameSite: "lax",
    path: "/",
    maxAge: FEDERATION_TTL_SECONDS,
  });

  /*
    `nonce` 要作为授权参数发出去（不是只存在 cookie 里）—— 主站会把它原样
    写进 ID Token，我们在回调时比对。少了这一步，`nonce` 就只是我们自己在
    跟自己对账，防不了任何重放。
  */
  const target = new URL(pending.url);
  target.searchParams.set("nonce", payload.nonce);

  return new Response(null, {
    status: 302,
    headers: { location: target.toString() },
  });
}
