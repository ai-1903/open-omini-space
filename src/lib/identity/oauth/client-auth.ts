import "server-only";

import type { IdentityClient } from "@/lib/db/schema";

import {
  findClientByClientId,
  isClientActive,
  verifyClientSecret,
} from "../clients";
import type { OAuthErrorCode } from "./errors";

/*
  token 端点的客户端认证（RFC 6749 §2.3）。

  ── 两种传法，只准用一种 ────────────────────────────────────────────────
  Basic 头，或者表单里的 `client_id` / `client_secret`。RFC 明文规定
  **不能同时用**（§2.3「The client MUST NOT use more than one authentication
  method in each request」）。

  两种都传时这里直接拒绝，而不是「优先取某一个」：那会让两端对「用的是哪个」
  产生分歧，而安全判断上的分歧通常就等于可以绕过 —— 攻击者只要让一边读到 A、
  另一边读到 B 就行。

  ── public 客户端没有 secret，这不是疏忽 ────────────────────────────────
  SPA 与原生 App 里的 `client_secret` 是藏不住的（用户能解包、能看网络请求），
  所以 OAuth 干脆不要求它们有。**它们的保护来自 PKCE** —— 攻击者就算知道
  client_id，也没有换码用的 `code_verifier`。

  所以这里对 public 客户端只验 client_id 存在且启用，然后把判断交给 PKCE 那一步。
*/

export type ClientAuthResult =
  | { ok: true; client: IdentityClient }
  | { ok: false; error: OAuthErrorCode; description: string };

/** 认证失败的对外说法。**不区分「不存在」与「密码错」** —— 那是个探测接口。 */
const GENERIC_FAILURE = "客户端认证失败。";

function fail(error: OAuthErrorCode, description: string): ClientAuthResult {
  return { ok: false, error, description };
}

/**
 * 尽力解码。解不开就用原值。
 *
 * RFC 6749 §2.3.1 要求 Basic 里的两段是 `application/x-www-form-urlencoded`
 * 编码的。但一个含裸 `%` 的、合法的密码会让 `decodeURIComponent` **抛错** ——
 * 那种情况下用原值去比，比把整个请求拒掉更接近用户的本意。
 */
function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/** 解析 `Authorization: Basic …`。形状不对就返回 `null`（由调用方走别的路）。 */
function readBasicAuth(
  header: string | null,
): { clientId: string; secret: string } | null {
  if (!header) return null;

  const spaceAt = header.indexOf(" ");
  if (spaceAt === -1) return null;

  const scheme = header.slice(0, spaceAt);
  if (scheme.toLowerCase() !== "basic") return null;

  const encoded = header.slice(spaceAt + 1).trim();
  if (!encoded) return null;

  /*
    ⚠️ 用 `Buffer.from(x, "base64")` 时它**不抛错** —— 非法字符会被静默丢掉。
    所以要自己确认它确实是 base64，否则一段乱码会变成另一个字符串去参与比对。
  */
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) return null;

  const decoded = Buffer.from(encoded, "base64").toString("utf8");
  const separator = decoded.indexOf(":");
  // 没有冒号就没有「id:secret」这个结构；冒号在 secret 里是合法的，所以只找第一个。
  if (separator === -1) return null;

  return {
    clientId: safeDecode(decoded.slice(0, separator)),
    secret: safeDecode(decoded.slice(separator + 1)),
  };
}

export async function authenticateClient(
  request: Request,
  body: URLSearchParams,
): Promise<ClientAuthResult> {
  const basic = readBasicAuth(request.headers.get("authorization"));
  const bodyClientId = body.get("client_id");
  const bodySecret = body.get("client_secret");

  if (basic && (bodyClientId !== null || bodySecret !== null)) {
    return fail(
      "invalid_request",
      "不能同时使用 Basic 认证与表单里的客户端凭据。",
    );
  }

  const credential =
    basic ??
    (bodyClientId !== null
      ? { clientId: bodyClientId, secret: bodySecret ?? "" }
      : null);

  if (!credential) {
    return fail("invalid_client", "缺少客户端凭据。");
  }

  const client = await findClientByClientId(credential.clientId);

  // 不存在与停用，对外是同一句话。
  if (!client || !isClientActive(client)) {
    return fail("invalid_client", GENERIC_FAILURE);
  }

  // public 客户端没有 secret —— 它的保护在 PKCE 那一步。
  if (client.clientSecretHash === null) {
    return { ok: true, client };
  }

  if (!verifyClientSecret(client, credential.secret)) {
    return fail("invalid_client", GENERIC_FAILURE);
  }

  return { ok: true, client };
}
