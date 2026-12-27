import "server-only";

import { createRemoteJWKSet, jwtVerify } from "jose";

import { challengeFromVerifier, PKCE_METHOD } from "./oauth/pkce";
import { randomToken } from "./crypto";

/*
  从站侧的 OIDC 客户端。

  ══════════════════════════════════════════════════════════════════════════
  为什么验签这一层**用了库**，而签发那一层是自研的
  ══════════════════════════════════════════════════════════════════════════

  签发那侧（`oauth/jwt.ts`）我们控制全部输入：算法固定 EdDSA、密钥自己在密钥环里
  生成并保管、claim 自己写。那种情况下自己写是可靠的。

  验证这侧不一样 —— 输入**完全来自外部**：

    - JWK 的形状随算法而变（OKP 的 `x`、RSA 的 `n`/`e`、EC 的 `x`/`y`）
    - `alg` 必须按**白名单**校验，而不是"读头部说的那个"（那是经典的
      `alg: none` / 算法混淆攻击的入口）
    - `iss` / `aud` / `exp` / `nbf` 各有各的容差与语义
    - JWKS 要从远端拉、要缓存、要在轮换时重新拉

  这些每一条都有人踩过坑。**手写它就是在重新犯那些错**，而且错的表现是
  「验证通过了」—— 最坏的一种失效方式。所以这里用 `jose`（零传递依赖）。

  ── 但流程仍然自己编排 ──────────────────────────────────────────────────
  没有用 `openid-client` 那种全流程库：我们的场景只有「从站连一台主站」，
  而引入一个完整的 OIDC 客户端会带进它自己的会话模型、HTTP 栈与假设。
  这里要的只是四个动作：发现、换令牌、验令牌、读 claim。
*/

/** 从发现文档里取出来的、我们真正会用的那几个端点。 */
export type RemoteProvider = {
  issuer: string;
  authorizationEndpoint: string;
  tokenEndpoint: string;
  jwksUri: string;
};

/** 网络操作的超时。远端挂住时不能让从站的请求也跟着挂住。 */
const TIMEOUT_MS = 10_000;

/**
 * `PORT` 没给的时候按哪个端口算。
 *
 * 3000 不是随便挑的：它是**运行时自己**的默认值 —— 正式镜像里
 * `Dockerfile` 明写 `ENV PORT=3000`，standalone 的 `server.js` 也是
 * `process.env.PORT ?? 3000`。所以这个兜底与「应用实际监听在哪里」一致，
 * 而不是我另定一个数。
 */
const DEFAULT_PORT = 3000;

/** 远端响应的大小上限 —— 一个恶意的/坏掉的端点不该能撑爆我们的内存。 */
const MAX_BODY_BYTES = 256 * 1024;

async function fetchJson(url: string, init?: RequestInit): Promise<unknown> {
  const response = await fetch(url, {
    ...init,
    signal: AbortSignal.timeout(TIMEOUT_MS),
    // 这些响应**永远不该被缓存**：发现文档会变，令牌响应更是。
    cache: "no-store",
  });

  const text = await response.text();

  if (text.length > MAX_BODY_BYTES) {
    throw new Error(`远端响应过大（${text.length} 字节）`);
  }

  if (!response.ok) {
    /*
      ⚠️ **不把响应体放进错误消息里。**

      它可能包含 access token（某些实现在出错时也会回令牌）。
      那种东西一旦进了错误消息，就会进日志 —— 而日志是最不该有令牌的地方。
      只留状态码，排查时够用；真要细节，远端那边有它自己的日志。
    */
    throw new Error(`远端返回 ${response.status}`);
  }

  return JSON.parse(text) as unknown;
}

/**
 * 本站自己那几条「服务端直连」的地址该用哪个 origin。
 *
 * ══════════════════════════════════════════════════════════════════════════
 * 它存在的理由：**自调用时，本站的对外地址在自己的容器里访问不到**
 * ══════════════════════════════════════════════════════════════════════════
 * 2026-09-13 站主实测撞到：前台点「使用 iCe ID 登录」报「连不上统一身份中心」。
 *
 * 根因是**我把自调用当成「连一台远端」来写**，可远端在网络上是可达的，
 * 自己不是：对外地址（`site.url`，给浏览器用的那个）从容器内部访问不到它自己。
 * 容器里实测：
 *
 *     http://localhost:3000   ✗  Connection refused（localhost 先解析到 ::1）
 *     http://127.0.0.1:3000   ✓  通
 *     http://localhost:6600   ✗  那是宿主的端口映射，容器里没有这个东西
 *
 * ⚠️ 所以**服务端那几条腿**（发现文档 / 换令牌 / JWKS）走这个内部地址，
 * 而**浏览器那条腿**（`authorization_endpoint`）永远走对外地址 ——
 * 那是用户的浏览器要打开的，内部地址对它毫无意义。
 *
 * ── ⚠️ 它**不是配置项**，是从运行时推出来的 ──────────────────────────────
 * 2026-09-13 站主的批评（对的）：一个「内部地址」的环境变量就是**第二个真相
 * 来源**，而「站点地址」那里已经有唯一的真相了 —— 两个来源一定会漂移。
 * 所以这里不读任何自定义配置，只读进程实际监听的端口（见 `selfOrigin()`）。
 *
 * 拿不到端口就返回 `null`，调用方退回用**站点地址** ——
 * 也就是加这个函数之前的行为，一次正经部署里那本来就是对的。
 */
export function selfOrigin(): string | null {
  /*
    ⚠️ 端口**推出来**，不另外配一个地址。

    2026-09-13 站主的批评（对的）：一个「内部地址」的环境变量就是**第二个
    真相来源**，而「站点地址」那里已经有唯一的真相了 —— 两个来源一定会漂移。

    所以这里不读任何自定义配置，只读**这个进程实际监听的端口**：
    它自己监听在哪儿，就从哪儿访问自己，这是运行时事实而不是部署决定。
    —— 分发给别人时也成立，不需要他们改任何东西。

    ⚠️ 拿不到就返回 `null`，调用方退回用**站点地址**（也就是加这个函数之前的
    行为）。那是最安全的兜底：一次正经部署里站点地址本来就是可达的。
  */
  const raw = process.env.PORT;
  const port =
    raw === undefined || raw.trim() === "" ? DEFAULT_PORT : Number(raw.trim());

  if (!Number.isInteger(port) || port < 1 || port > 65535) return null;

  /*
    `127.0.0.1` 而不是 `localhost`：容器里 localhost 先解析到 `::1`，
    而 Next 监听的是 IPv4 的 `0.0.0.0` —— 实测那样会得到 connection refused，
    看起来像「应用没起来」。同一条坑 `docker-compose.yml` 里也记着。
  */
  return `http://127.0.0.1:${port}`;
}

/** 把一个绝对地址的 **origin 换成另一个**，路径与查询串原样保留。 */
function rebase(url: string, origin: string): string {
  const parsed = new URL(url);
  return `${origin}${parsed.pathname}${parsed.search}`;
}

/**
 * 拉发现文档。
 *
 * ⚠️ **`issuer` 必须与文档里声明的一模一样。**
 * 这是 OIDC Discovery 的一条硬要求（§4.3）：如果不校验，一个被劫持的
 * `/.well-known/openid-configuration` 可以声称自己是任何 issuer，
 * 而我们会把它的端点当成可信的用 —— 「issuer 混淆」。
 *
 * ── `fetchOrigin` 是给自调用用的，只改「去哪儿取」 ──────────────────────
 * 给了它的时候：文档从这个地址取，但**校验仍然是拿 `issuer`（对外那个）比的**
 * —— 见 `selfOrigin()` 与下面那段。**不要**因为换了取文档的地址就放宽那条
 * 校验，那正是它防的东西。
 *
 * 返回的四个值里，只有 `tokenEndpoint` 与 `jwksUri` 会被改写（它们是**服务端
 * 直连**的），`authorizationEndpoint` **保持文档里声明的**（那是浏览器要跳的）。
 *
 * ⚠️ **默认是「不改写」（`fetchOrigin` 不给就用 `issuer`）。**
 * 这一条不能反过来写成「默认用 `selfOrigin()`」—— 那会让**远端**那台的
 * `/token` 与 JWKS 也被改写成本站自己的内部地址，于是从站拿自己的令牌端点
 * 去跟一台远端换码，失败得莫名其妙。内部地址只对「本站自己」有意义，
 * 所以它必须由**调用方显式传进来**（自调用那两条路），不能是全局默认。
 */
export async function discoverProvider(
  issuer: string,
  options?: { fetchOrigin?: string | null },
): Promise<RemoteProvider> {
  const base = issuer.replace(/\/+$/, "");
  const fetchBase = (options?.fetchOrigin ?? base).replace(/\/+$/, "");

  const document = (await fetchJson(
    `${fetchBase}/.well-known/openid-configuration`,
  )) as Record<string, unknown>;

  const declared = document.issuer;
  if (declared !== base) {
    throw new Error(
      `发现文档声明的 issuer（${String(declared)}）与配置的不一致。`,
    );
  }

  const pick = (key: string): string => {
    const value = document[key];
    if (typeof value !== "string" || value.length === 0) {
      throw new Error(`发现文档缺少 ${key}。`);
    }
    return value;
  };

  /*
    ⚠️ 只有**服务端直连**的那两个改写。
    `authorization_endpoint` 不改 —— 它是浏览器要打开的地址，内部地址对浏览器
    毫无意义（`127.0.0.1:3000` 在用户的机器上什么都不是）。
  */
  const serverSide = (url: string): string =>
    fetchBase === base ? url : rebase(url, fetchBase);

  return {
    issuer: base,
    authorizationEndpoint: pick("authorization_endpoint"),
    tokenEndpoint: serverSide(pick("token_endpoint")),
    jwksUri: serverSide(pick("jwks_uri")),
  };
}

/* -------------------------------------------------------------------------- */
/* 授权请求                                                                    */
/* -------------------------------------------------------------------------- */

export type PendingAuthorization = {
  url: string;
  /** 下面两个要存进 cookie，回调时比对/使用。 */
  state: string;
  codeVerifier: string;
};

/**
 * 拼出跳往主站的授权 URL，并生成这次要记住的 `state` 与 PKCE verifier。
 *
 * `state` 与 verifier **由调用方存进 cookie**（短寿命、httpOnly），因为它们是
 * 「这一次登录」的状态 —— 放数据库要多一张表、多一次清理，而它们活不过几分钟。
 */
export function buildAuthorizationUrl(input: {
  provider: RemoteProvider;
  clientId: string;
  redirectUri: string;
  scopes: readonly string[];
}): PendingAuthorization {
  const state = randomToken(24);
  const codeVerifier = randomToken(48); // 43–128 字符，见 `oauth/pkce.ts`

  const url = new URL(input.provider.authorizationEndpoint);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", input.clientId);
  url.searchParams.set("redirect_uri", input.redirectUri);
  url.searchParams.set("scope", input.scopes.join(" "));
  url.searchParams.set("state", state);
  url.searchParams.set("code_challenge", challengeFromVerifier(codeVerifier));
  url.searchParams.set("code_challenge_method", PKCE_METHOD);

  return { url: url.toString(), state, codeVerifier };
}

/* -------------------------------------------------------------------------- */
/* 换令牌与验证                                                                */
/* -------------------------------------------------------------------------- */

/**
 * 令牌端点**明确拒绝**了这次换令牌（HTTP 4xx，带一个 OAuth 错误码）。
 *
 * ══════════════════════════════════════════════════════════════════════════
 * 为什么要为它单开一个类型，而不是像别处那样只抛一句「远端返回 400」
 * ══════════════════════════════════════════════════════════════════════════
 * 2026-09-13 站主实测撞到：回调回来之后没登录，刷新时报的是
 * 「与统一身份中心通信失败，请联系管理员」。而真正的原因是
 * **`invalid_grant` —— 那个授权码已经被用掉了**（他在重放一个旧链接）。
 *
 * 那是两类完全不同的处境，用户能做的事也不同：
 *
 *   `invalid_grant`      → **重新来一次**就好（码是一次性的，或者过期了）
 *   其它 / 网络层失败    → 真的得找管理员（配置错了、对面挂了）
 *
 * 上一版把两者合成一句，于是**唯一能做对的动作（重新发起）没有出现在
 * 提示里**，而用户被指向一个他无从下手的「联系管理员」。
 *
 * ⚠️ **`oauthError` 只装那个短错误码，绝不装响应体。** 响应体在某些实现里
 * 会带着令牌（见 `fetchJson` 里那段），而错误消息是要进日志的。
 */
export class TokenEndpointError extends Error {
  constructor(
    /** 令牌端点回的 OAuth 错误码（`invalid_grant` / `invalid_client`…）。 */
    readonly oauthError: string | null,
    readonly status: number,
  ) {
    super(`令牌端点返回 ${status}${oauthError ? `（${oauthError}）` : ""}`);
    this.name = "TokenEndpointError";
  }
}

export type RemoteTokens = {
  idToken: string;
  accessToken: string | null;
};

/**
 * 用授权码换令牌。**带 PKCE**。
 *
 * 客户端认证用 `client_secret_post`（把凭据放在表单里）：
 * 我们的 `client_secret` 是从自己的库里解密出来的，没有"用户能看到的 Basic 头"
 * 那种暴露面，所以两种方式等价，选简单的那种。
 */
export async function exchangeRemoteCode(input: {
  provider: RemoteProvider;
  clientId: string;
  clientSecret: string;
  code: string;
  redirectUri: string;
  codeVerifier: string;
}): Promise<RemoteTokens> {
  const body = new URLSearchParams({
    grant_type: "authorization_code",
    code: input.code,
    redirect_uri: input.redirectUri,
    client_id: input.clientId,
    client_secret: input.clientSecret,
    code_verifier: input.codeVerifier,
  });

  /*
    ⚠️ **这一步不走 `fetchJson`** —— 它只抛一句「远端返回 400」，
    而 400 底下那个 OAuth 错误码（`invalid_grant` 还是 `invalid_client`）
    决定了用户该做什么：前者「重新来一次」就好，后者才要找管理员。

    所以这里自己读响应：**失败时只取 `error` 那个字段**，
    响应体本身一个字节都不留（它可能带令牌，而错误消息是要进日志的）。
  */
  const response = await fetch(input.provider.tokenEndpoint, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: body.toString(),
    signal: AbortSignal.timeout(TIMEOUT_MS),
    cache: "no-store",
  });

  const text = await response.text();

  if (text.length > MAX_BODY_BYTES) {
    throw new Error(`令牌端点响应过大（${text.length} 字节）`);
  }

  if (!response.ok) {
    let oauthError: string | null = null;

    try {
      const parsed = JSON.parse(text) as { error?: unknown };
      if (typeof parsed.error === "string") oauthError = parsed.error;
    } catch {
      // 不是 JSON —— 当成「端点坏了」，而不是「它明确拒了这次请求」。
    }

    throw new TokenEndpointError(oauthError, response.status);
  }

  const payload = JSON.parse(text) as Record<string, unknown>;

  const idToken = payload.id_token;
  if (typeof idToken !== "string" || idToken.length === 0) {
    throw new Error("远端没有返回 id_token。");
  }

  return {
    idToken,
    accessToken:
      typeof payload.access_token === "string" ? payload.access_token : null,
  };
}

export type VerifiedIdToken = {
  subject: string;
  email?: string;
  name?: string;
  picture?: string;
};

/**
 * 验证 ID Token 并取出我们需要的 claim。
 *
 * ⚠️ **四道校验，缺一不可：**
 *
 *   1. **签名**（`jwtVerify` + 远端 JWKS）—— 少了它，任何人都能伪造一张
 *   2. **`iss`** —— 令牌必须来自我们配的那台主站
 *   3. **`aud`** —— 必须**是发给我们的**。少了它，主站上任何一个别的应用
 *      都能把自己收到的 ID Token 拿来冒充用户登录我们（受众混淆）
 *   4. **`nonce`** —— 必须与这次登录开始时生成的一致，防重放
 *
 * `exp` 由 `jwtVerify` 自己校验；`alg` 白名单也在那里 —— 它只接受
 * JWKS 里那把钥匙声明的算法，而不是头部里写的那个。
 */
export async function verifyRemoteIdToken(input: {
  provider: RemoteProvider;
  idToken: string;
  clientId: string;
  nonce: string;
}): Promise<VerifiedIdToken> {
  const jwks = createRemoteJWKSet(new URL(input.provider.jwksUri), {
    timeoutDuration: TIMEOUT_MS,
    // 远端轮换密钥时我们要能跟上，但也不能每个请求都去拉一遍。
    cooldownDuration: 30_000,
  });

  const { payload } = await jwtVerify(input.idToken, jwks, {
    issuer: input.provider.issuer,
    audience: input.clientId,
  });

  if (typeof payload.sub !== "string" || payload.sub.length === 0) {
    throw new Error("ID Token 里没有 sub。");
  }

  /*
    ⚠️ `nonce` 单独比 —— `jose` 不替我们做这件事（它不知道我们这一轮的 nonce）。
    少了这一条，一张被截获的 ID Token 可以被重放进来换一个会话。
  */
  if (payload.nonce !== input.nonce) {
    throw new Error("ID Token 的 nonce 与本次登录不一致。");
  }

  const readString = (key: string): string | undefined => {
    const value = payload[key];
    return typeof value === "string" && value.length > 0 ? value : undefined;
  };

  return {
    subject: payload.sub,
    email: readString("email"),
    name: readString("name"),
    picture: readString("picture"),
  };
}
