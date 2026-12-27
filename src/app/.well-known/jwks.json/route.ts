import { idpOffResponse, isIdpLive } from "@/lib/identity/mode";
import { publishableSigningJwks } from "@/lib/identity/oauth/jwt";

export const dynamic = "force-dynamic";

/*
  JWKS —— 验 ID Token 用的公钥集合（RFC 7517）。

  ── 它是「不需要认证」的，这是刻意的 ─────────────────────────────────────
  公钥本来就是公开的：它的用途正是让**任何人**验证「这张令牌确实是我们签的」。
  要认证才能拿，等于让接入方没法验签 —— 而那正是他们唯一该做的事。

  私钥永远不出 `lib/identity/oauth/jwt.ts`，也永远不出这个响应。

  ── 为什么是一组而不是一条 ──────────────────────────────────────────────
  签名钥匙**存在密钥环里**（见 `jwt.ts` 的论证），而它可以轮换。轮换走的是
  **双钥宽限期**：新公钥立刻进这里，旧的那把**还要再挂 24 小时**才摘 ——
  因为已经在外面流通的令牌必须还验得过去（见 `publishableSigningJwks`）。

  ⚠️ 所以这里**真的是多条**，不是「为了格式好看写成数组」。
  接入方按 `kid` 挑，它们不需要知道我们换过钥匙。

  ── 缓存 ──────────────────────────────────────────────────────────────────
  5 分钟，与发现文档一致。验证方通常会自己缓存更久（那是它们的自由）——
  但要给一个「密钥变了能在合理时间内被发现」的上界。
*/

export async function GET(): Promise<Response> {
  /*
    身份中心没开（或本站是从站）时，公钥集也 404 —— 与发现文档同一条理由：
    没有令牌可验的时候，发布一套「用来验我们的令牌」的公钥，是声明一件不成立的事。
    （从站尤其明显：它根本不用这把钥匙签发任何东西。）
  */
  if (!(await isIdpLive())) return idpOffResponse();

  return Response.json(
    { keys: await publishableSigningJwks() },
    { headers: { "cache-control": "public, max-age=300" } },
  );
}
