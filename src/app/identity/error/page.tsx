import { AuthScreen } from "@/components/identity/auth-screen";
import { IDENTITY_ERROR_REASONS } from "@/lib/identity/error-reasons";
import { getCommittedSettingValue } from "@/lib/services/settings";

export const metadata = { title: "无法授权" };

/*
  授权失败时**我们自己这边**的落地页。

  ── 它和「跳回应用并带上 error」是两个不同的去处 ──────────────────────────
  RFC 6749 把授权端点的错误分成两类，这个页面是**第二类**的落点：
  `client_id` 不认识、或者 `redirect_uri` 不在白名单里 —— 那时候**连往哪跳
  都不知道**（那个地址是请求方给的），只能在我们的页面上说清楚。

  另一类是能安全跳回去的：那些错误拼在回调地址上送走，用户看到的是**客户端
  自己的**错误页。两类混在一起处理，就是把本站变成开放重定向器。

  ══════════════════════════════════════════════════════════════════════════
  ⚠️ `error_description` **只认短 slug，绝不回显原文**
  ══════════════════════════════════════════════════════════════════════════

  2026-09-13 站主注意到失败时地址栏里带着中文，问「OAuth 链接里面还用中文
  明文传输信息吗」。查下去发现的问题比那句问话更重 ——

  **这个页面的文件头一直写着它「不回显攻击者控制的字符串」，而它的代码正是
  那么做的。** `error_description` 是一个完全由请求方控制的查询参数，上一版
  把它原样渲染进页面，长度不限、不校验。于是任何人构造一条

      /identity/error?error=invalid_client&error_description=<任意文案>

  就能在**我们的域名、我们的品牌壳里**显示一段他自己写的字。旁边还写着
  「请把上面这行错误码告诉站点的管理员」—— 那是一个现成的钓鱼页面。

  ── 修法：把「自由文本」换成「查表」 ────────────────────────────────────
  调用方传的 `error_description` 现在是一个**短 slug**（如 `not_connected`），
  这个页面拿它去 `IDENTITY_ERROR_REASONS` 里查 —— **查不到就一个字都不显示**。

  ⚠️ 因此**不要**再往这里传句子，哪怕它「绝对是我们自己发的」。这个页面没有
  办法区分「我们自己发的」与「有人手打的」—— 它看到的都是一个查询参数。
  判据只能是「我认不认得」，不能是「像不像我们写的」。
*/

const ERROR_LABELS: Record<string, string> = {
  invalid_request: "请求不完整或格式不对",
  invalid_client: "无法识别此应用",
  unauthorized_client: "此应用不被允许执行该操作",
  unsupported_grant_type: "不支持的授权方式",
  invalid_scope: "请求的权限不被支持",
  server_error: "服务器出了点问题",
};

export default async function IdentityErrorPage(props: {
  searchParams: Promise<{ error?: string; error_description?: string }>;
}) {
  const params = await props.searchParams;
  const code = typeof params.error === "string" ? params.error : "invalid_request";

  /*
    ⚠️ 两道闸，缺一不可：

      1. **长度先卡一道。** 表里的键都是短的（最长 16 个字符），
         进来的东西再长也进不了下一步。
      2. **必须是我们表里的自有属性。** 用 `Object.hasOwn` 而不是 `in` ——
         `in` 会顺着原型链找到 `constructor` / `toString` 这类名字，
         于是 `?error_description=constructor` 会拿到一个函数而不是字符串，
         渲染出来是一段源码。那种 bug 只在有人特意去试的时候出现。

    这个值来自 URL，所以它**永远**是外部输入 —— 哪怕这一版所有调用方都传 slug。
  */
  const rawReason = params.error_description;
  const reasonKey =
    typeof rawReason === "string" && rawReason.length <= 64 ? rawReason : "";

  const reason = Object.hasOwn(IDENTITY_ERROR_REASONS, reasonKey)
    ? IDENTITY_ERROR_REASONS[reasonKey]
    : "";

  const displayName = await getCommittedSettingValue<string>(
    "identity.branding.displayName",
    "iCe ID",
  );

  return (
    <AuthScreen
      footerSignature={displayName}
      footerNote="这次授权没有完成，也没有向任何应用提供你的信息。"
    >
      <div className="w-full max-w-sm rounded-2xl border border-border/70 bg-background p-6 text-center shadow-sm">
        <h1 className="text-lg font-semibold tracking-tight">
          {ERROR_LABELS[code] ?? "无法完成这次授权"}
        </h1>

        {reason ? (
          <p className="mt-2 text-sm text-muted-foreground">{reason}</p>
        ) : null}

        <p className="mt-4 font-mono text-[11px] text-muted-foreground/70">
          {code}
        </p>

        <p className="mt-6 text-xs text-muted-foreground">
          如果你是从某个应用跳转而来，请返回该应用重试；问题持续的话，
          把上面这行错误码告诉站点的管理员。
        </p>
      </div>
    </AuthScreen>
  );
}
