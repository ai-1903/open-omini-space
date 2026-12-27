import { getCurrentUser } from "@/lib/auth/session";
import { resolveIssuer } from "@/lib/identity/issuer";
import { idpOffResponse, isIdpLive } from "@/lib/identity/mode";
import {
  decideAuthorization,
  readAuthorizationRequest,
} from "@/lib/identity/oauth/authorize";
import { completeAuthorization } from "@/lib/identity/oauth/complete";
import { coveringConsentExists } from "@/lib/identity/oauth/consent";

export const dynamic = "force-dynamic";

/*
  授权端点（RFC 6749 §3.1）。

  ⚠️ **这个 handler 刻意很薄** —— 全部判断都在 `lib/identity/oauth/authorize.ts`
  里，因为那里才是「一个错误能不能重定向回去」那条规矩该被读到的位置。
  在这里写会让人以为它只是个路由转发。

  它的三种出口：

    1. `display-error` → 跳我们自己的错误页。**不能**把用户送去那个地址，
       因为它还没被验证过（那正是开放重定向）。
    2. `redirect-error` → 302 回该应用登记过的回调地址，错误拼在查询串上。
    3. `proceed` → 交给同意页。**登录与否不在这一层判断** —— 同意页本来就要
       处理「未登录」这一态（先让他登录再回来），在端点里再做一次只会多一条
       要同步维护的分支。
*/

export async function GET(request: Request): Promise<Response> {
  /*
    身份中心没开（或本站是从站）时，这个端点**不存在**。

    ⚠️ 返回 404 而不是一个 OAuth 错误：错误意味着「端点存在、是你的请求有问题」，
    而它此刻真的不存在。判据与理由见 `lib/identity/mode.ts`。
  */
  if (!(await isIdpLive())) return idpOffResponse();

  const url = new URL(request.url);
  // ⚠️ `readAuthorizationRequest` 收的是 **`URLSearchParams`**，不是 `URL`。
  // 传 `url` 会过不了类型检查，而运行时更直接：`q.get` 在 `URL` 上不存在，
  // 端点会在第一行就 `TypeError`。`searchParams` 在下面那段「构造我们自己的地址」
  // 里也还要用（`url` 本身留着），所以两样都要。
  const decision = await decideAuthorization(
    readAuthorizationRequest(url.searchParams),
  );

  /*
    ⚠️ **构造「我们自己的」地址要用 `issuer`，不能用 `request.url.origin`。**

    这个站跑在容器里，Next 在容器内监听 `0.0.0.0:3000` —— 所以
    `request.url.origin` 是 `http://0.0.0.0:3000`，一个**宿主根本访问不到**的
    地址。2026-09-12 冒烟时它就是这么跳的：302 指向 `0.0.0.0:3000/identity/error`。

    而 `issuer` 来自配置（`site.url`），那才是这个站点对外的地址。
    这也是为什么下面那段「跳回外部应用」**不受影响** —— 那个地址本来就取自
    请求参数（并且已经逐字符验过），与我们的地址无关。
  */
  const issuer = await resolveIssuer(request);

  if (decision.kind === "display-error") {
    const target = new URL("/identity/error", issuer);
    target.searchParams.set("error", decision.error);
    /*
      ⚠️ `decision.reason` 是一个**短 slug**（如 `unknown_client`），不是句子。

      这一支去的是**我们自己**的错误页，而那一页只认 `IDENTITY_ERROR_REASONS`
      里的键 —— 查不到就一个字都不显示。理由写在那一页的文件头：
      `error_description` 完全由请求方控制，回显它等于让人在我们的域名上
      写任意文案。
    */
    target.searchParams.set("error_description", decision.reason);
    return Response.redirect(target, 302);
  }

  if (decision.kind === "redirect-error") {
    /*
      到这里 `redirectUri` 已经逐字符匹配过该应用的登记值 —— 见
      `authorize.ts` 里那条「校验顺序」的说明。所以这一次跳转是安全的。
    */
    const target = new URL(decision.redirectUri);
    target.searchParams.set("error", decision.error);
    target.searchParams.set("error_description", decision.description);
    // `state` 必须原样带回，否则客户端没法把响应和它发起的请求对上。
    if (decision.state !== null) target.searchParams.set("state", decision.state);
    return Response.redirect(target, 302);
  }

  /*
    ⚠️ **已经同意过的不再问第二遍。**

    用户按浏览器返回、或者重新输入那个链接时，此前会**再看到一次同意页** ——
    而他上一次已经点过同意了。那一页不只是多一次点击：它让「我到底授权了没有」
    变成一个每次都要重新确认的问题，而重复确认会训练人闭着眼睛点同意。

    判据是「已有记录**覆盖**这次请求的权限」，不是「有记录」——
    已经授过 `read` 又来要 `read write` 时必须重新征询。见 `consent.ts`。
  */
  const user = await getCurrentUser("site");

  if (user !== null) {
    const covered = await coveringConsentExists({
      userId: user.id,
      clientId: decision.client.clientId,
      scopes: decision.scopes,
    });

    if (covered) {
      /*
        ⚠️ `record: false`。这一次用户什么都没点 —— 把它写成一次「同意」会让
        后台那一页看起来像这个人反复在授权，而他只点过一次。
      */
      return Response.redirect(
        await completeAuthorization({ decision, userId: user.id, record: false }),
        302,
      );
    }
  }

  // 没登录、或者权限没被覆盖 —— 交同意页，它自己再读一遍参数。
  // 不在这里把参数拆开重拼 —— 那会多出一处「哪些参数要带」的清单，
  // 而漏掉一个（比如 nonce）不会有任何报错。
  const consent = new URL("/identity/consent", issuer);
  consent.search = url.search;
  return Response.redirect(consent, 302);
}
