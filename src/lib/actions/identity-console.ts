"use server";

import { requireEditor } from "@/lib/auth/guard";
import { fail, ok, type ActionResult, type ActionErrorCode } from "@/lib/errors";
import {
  createClient,
  deleteClient,
  getClientSecurityState,
  rotateClientSecret,
  updateClient,
} from "@/lib/identity/console/clients";
import type { AuthorizationSecurityMode } from "@/lib/db/schema";
import { revokeConsent } from "@/lib/identity/console/consents";
import {
  createProduct,
  deleteProduct,
  updateProduct,
} from "@/lib/identity/console/products";
import {
  connectFederation,
  disconnectFederation,
  testFederationConnection,
  type ConnectionTestResult,
} from "@/lib/identity/federation";
import { revokeSession } from "@/lib/identity/console/sessions";
import {
  setIdentityMode,
  type IdentityMode,
  type IdentityRole,
} from "@/lib/identity/console/mode";
import {
  setMfaFeature,
  type MfaFeatureId,
} from "@/lib/identity/console/mfa-features";
import type { MfaFeatures } from "@/lib/identity/mfa/features";
import {
  currentIssuer,
  currentSiteName,
  IdentityConsoleError,
  type IdentityErrorCode,
} from "@/lib/identity/console/shared";
import {
  provisionSelfHosting,
  rotateSelfSecret,
} from "@/lib/identity/self-hosting";
import {
  pingClientWebhook,
  resyncClientMemberships,
  type ClientPingResult,
  type ClientResyncResult,
} from "@/lib/identity/webhooks";
import { verifyUserPasswordById } from "@/lib/services/users";

/**
 * 统一身份中心**后台控制台**的写入口。
 *
 * 服务层（`lib/identity/console/**`）**抛异常**，这一层把异常翻成项目既有的
 * `ActionResult`（见 `lib/errors.ts` 顶部：可预期的失败是返回值，不是异常）。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么它不是 `actions/identity.ts`
 * ══════════════════════════════════════════════════════════════════════════
 * 那个文件名被**同意页**占了（`decideConsentAction`，冰糖的，2026-09-12）。
 * 两个文件曾经撞在同一个路径上 —— 一次 add/add 冲突。
 *
 * 分家的判据不是「谁先建」，而是**这两个东西根本不是一回事**：
 *
 * | | `actions/identity.ts` | 这个文件 |
 * |---|---|---|
 * | 触发者 | **用户**在同意页上按「允许」 | **站长**在后台点保存 |
 * | 后果 | 签发一张授权码 | 改这一个站的身份中心配置 |
 * | 鉴权 | 登录即可 | 必须是编辑者（`requireEditor`） |
 *
 * ── 这一层为什么必须存在 ────────────────────────────────────────────────
 * 与 `categories.ts` 同一套做法：Action 很薄 —— 真正的东西在
 * `lib/identity/console/`。这里只做服务层不该管的事：**鉴权**、**把服务层的
 * 错误翻译成 `ActionResult`**。
 *
 * ── 为什么没有 `revalidatePath` ─────────────────────────────────────────
 * 身份中心这十几页都是**动态渲染**（构建输出里是 `ƒ`），没有 `"use cache"`、
 * 也没有挂缓存标签。所以 `revalidatePath` 在这里**什么都不做** —— 而一个看起来
 * 在失效缓存、实际什么都没失效的调用，比没有它更坏：下一个人会以为缓存已经处理过了。
 *
 * 界面那边的做法是调用成功后 `router.refresh()`，重新取一次 RSC 载荷。那才是这一
 * 套里真的起作用的那一步。
 *
 * （这一条是桃子 2026-09-12 定的，与坑清单第 15 条「只写不挂的缓存标签」同一个形状。
 * 产品与应用那两节原本挂着一句 `revalidatePath`，并进来时按这条撤掉了。）
 *
 * ── 一份文件，两段来源 ──────────────────────────────────────────────────
 * 产品 / 应用（雪梨）· 会话 / 授权记录（桃子）。两条分支各建了一个同名文件，
 * 合并时按并集收在一处 —— 分成两个文件也成立，但「控制台的写入口」是一个概念，
 * 拆成两个名字会让人下次再开第三个。
 */

/** 服务层的错误码 → 项目既有的 `ActionErrorCode`。两边都是封闭集合，漏一个 tsc 会拦。 */
const CODE_MAP: Record<IdentityErrorCode, ActionErrorCode> = {
  not_found: "NOT_FOUND",
  invalid_input: "VALIDATION",
  conflict: "DUPLICATE_KEY",
  // 「系统维护的那一条不能动」在界面上就是「你没这个权限动它」。
  system_locked: "FORBIDDEN",
  /*
    ⚠️ `mode_mismatch` 也归 `FORBIDDEN`，不是 `VALIDATION`。

    它不是「你填错了」—— 是「当前模式下这件事不成立」（例如从站模式里管本站密钥）。
    界面据此说的话完全不同：前者要人回去改输入，后者要人别试了。
    （桃子原来写的是 `VALIDATION`，合并时按这条改了；不认可就改回去，两边都能跑。）
  */
  mode_mismatch: "FORBIDDEN",
};

/**
 * 认识的就翻成人话，不认识的原样抛出去。
 *
 * ⚠️ **不要把所有异常都吞成 `UNKNOWN`**。`ActionErrorCode` 里确实有它，但那是给
 * 真正说不清的失败用的；把「数据库连不上」也报成一句温和的提示，等于让一次真实的
 * 故障在界面上长得像一次普通的表单校验失败。
 */
function toFailure(error: unknown): ActionResult<never> {
  if (error instanceof IdentityConsoleError) {
    return fail(CODE_MAP[error.code], error.message);
  }

  throw error;
}

/* -------------------------------------------------------------------------- */
/* 站点互联（从站连主站）                                                      */
/* -------------------------------------------------------------------------- */

/**
 * 连上一台远端的身份中心。
 *
 * ⚠️ **secret 是明文传进来的，而它会立刻被加密存下** —— 这一层不记日志、
 * 不返回它。界面上那个输入框用 `type: "secret"` 的语义（存了不读回），
 * 所以重连时它一定是空的：**从站不需要「回看」自己的凭据**，
 * 需要的话就是重新连一次。
 */
export async function connectFederationAction(input: {
  label: string;
  issuer: string;
  clientId: string;
  clientSecret: string;
}): Promise<ActionResult<{ id: string }>> {
  const auth = await requireEditor();
  if (!auth.ok) return auth;

  const label = input.label.trim();
  const issuer = input.issuer.trim();
  const clientId = input.clientId.trim();

  if (label.length === 0) return fail("VALIDATION", "名称不能为空。");
  if (issuer.length === 0) return fail("VALIDATION", "主站地址不能为空。");
  if (clientId.length === 0) return fail("VALIDATION", "App ID 不能为空。");
  if (input.clientSecret.length === 0) {
    return fail("VALIDATION", "Secret 不能为空。");
  }

  try {
    // ⚠️ 地址的规范化（去末尾斜杠）在 `connectFederation` 里做。
    // 这里再写一遍的话，两处迟早对「这两个地址是不是同一个」给出不同答案。
    const result = await connectFederation({
      label,
      issuer,
      clientId,
      clientSecret: input.clientSecret,
    });

    return ok({ id: result.id });
  } catch (error) {
    return toFailure(error);
  }
}

/** 断开。旧的 outbound 行会被标记作废（不是删掉 —— 留痕）。 */
export async function disconnectFederationAction(
  id: string,
): Promise<ActionResult> {
  const auth = await requireEditor();
  if (!auth.ok) return auth;

  const removed = await disconnectFederation(id);
  if (!removed) return fail("NOT_FOUND", "找不到这条连接，可能已经断开过了。");

  return ok();
}

/**
 * 试一下能不能连上配置的那台主站。
 *
 * ⚠️ **它做的就是拉一次发现文档**，没有自研握手。那正是「用标准协议」白拿的
 * 一个好处：**能连上**这件事本身就是标准定义好的，所以「连接测试」不需要我们
 * 发明任何东西，也不会与真正的登录流程走岔 —— 它探的是同一条路。
 *
 * ⚠️ 但它**不验证凭据**。只证明了「那台主站在、而且它说的话我们听得懂」。
 * `client_id` / `client_secret` 对不对，只有走一次真实授权才知道 ——
 * 而那不该在这里做（它会创建授权码、需要用户在浏览器里点同意）。
 * 界面上必须把这句话说出来，否则站长会以为「测试通过」等于「配好了」。
 */
export async function testFederationConnectionAction(): Promise<
  ActionResult<ConnectionTestResult>
> {
  const auth = await requireEditor();
  if (!auth.ok) return auth;

  try {
    return ok(await testFederationConnection());
  } catch (error) {
    return toFailure(error);
  }
}

/* -------------------------------------------------------------------------- */
/* 产品                                                                        */
/* -------------------------------------------------------------------------- */

export async function saveProductAction(input: {
  /** 有 id 是编辑，没有是新建。 */
  id?: string;
  slug: string;
  name: string;
  description: string;
  logoUrl: string;
}): Promise<ActionResult<{ id: string }>> {
  const auth = await requireEditor();
  if (!auth.ok) return auth;

  const payload = {
    name: input.name,
    description: input.description,
    logoUrl: input.logoUrl,
  };

  try {
    const product = input.id
      ? await updateProduct(input.id, payload)
      : await createProduct({ ...payload, slug: input.slug });

    return ok({ id: product.id });
  } catch (error) {
    return toFailure(error);
  }
}

export async function deleteProductAction(
  id: string,
): Promise<ActionResult<undefined>> {
  const auth = await requireEditor();
  if (!auth.ok) return auth;

  try {
    await deleteProduct(id);
    return ok();
  } catch (error) {
    return toFailure(error);
  }
}

/* -------------------------------------------------------------------------- */
/* 应用                                                                        */
/* -------------------------------------------------------------------------- */

/**
 * 新建 / 编辑一个应用。
 *
 * **secret 只在新建时产生，且只在这个返回值里出现一次。**
 * 编辑路径不碰 secret —— 要换 secret 是 `rotateClientSecretAction` 那件单独的事，
 * 因为它的后果不一样（旧的立刻失效，接入方要跟着换）。
 */
/**
 * 解锁不安全的「常规模式」前校验当前管理员本地密码。
 * 纯前端折叠不足以作为安全边界：实际保存时 `saveClientAction` 也会再次校验密码。
 */
export async function checkAdminPasswordForSecurityMode(
  input: { with: string },
): Promise<ActionResult<{ verified: true }>> {
  const auth = await requireEditor();
  if (!auth.ok) return auth;

  if (typeof input?.with !== "string") return fail("VALIDATION", "请输入管理员密码。");
  const verdict = await verifyUserPasswordById(auth.data.id, input.with);
  if (!verdict.ok) return verdict;
  return ok({ verified: true });
}

export async function saveClientAction(input: {
  id?: string;
  productId: string;
  name: string;
  clientId: string;
  description: string;
  logoUrl: string;
  allowedOrigins: string[];
  redirectUris: string[];
  allowedScopes: string[];
  webhookUrl?: string;
  clientType: "confidential" | "public";
  authorizationSecurityMode?: AuthorizationSecurityMode;
  adminPassword?: string;
}): Promise<ActionResult<{ id: string; clientSecret: string | null }>> {
  const auth = await requireEditor();
  if (!auth.ok) return auth;

  const requestedMode: AuthorizationSecurityMode =
    input.authorizationSecurityMode ?? "enhanced";

  try {
    if (input.id) {
      const current = await getClientSecurityState(input.id);
      const enablingStandard =
        requestedMode === "standard" &&
        current.authorizationSecurityMode !== "standard";

      if (enablingStandard) {
        const verified = await verifyUserPasswordById(
          auth.data.id,
          input.adminPassword ?? "",
        );
        if (!verified.ok) return verified;
      }

      const client = await updateClient(input.id, {
        name: input.name,
        description: input.description,
        logoUrl: input.logoUrl,
        allowedOrigins: input.allowedOrigins,
        redirectUris: input.redirectUris,
        allowedScopes: input.allowedScopes,
        webhookUrl: input.webhookUrl,
        authorizationSecurityMode: requestedMode,
      });

      // 编辑不动 secret，所以这里恒为 null —— 界面据此知道「没有新 secret 要展示」。
      return ok({ id: client.id, clientSecret: null });
    }

    if (requestedMode === "standard") {
      const verified = await verifyUserPasswordById(
        auth.data.id,
        input.adminPassword ?? "",
      );
      if (!verified.ok) return verified;
    }

    const created = await createClient({
      productId: input.productId,
      name: input.name,
      clientId: input.clientId,
      description: input.description,
      logoUrl: input.logoUrl,
      allowedOrigins: input.allowedOrigins,
      redirectUris: input.redirectUris,
      allowedScopes: input.allowedScopes,
      webhookUrl: input.webhookUrl,
      clientType: input.clientType,
      authorizationSecurityMode: requestedMode,
    });

    return ok({ id: created.client.id, clientSecret: created.clientSecret });
  } catch (error) {
    return toFailure(error);
  }
}

export async function deleteClientAction(
  id: string,
): Promise<ActionResult<undefined>> {
  const auth = await requireEditor();
  if (!auth.ok) return auth;

  try {
    await deleteClient(id);
    return ok();
  } catch (error) {
    return toFailure(error);
  }
}

/**
 * 轮换一个应用的 secret。
 *
 * 返回的明文**只此一次**：库里存的是摘要，调用方不显示就等于丢掉了。
 * 界面必须把它显示在「关掉就再也看不到」的位置 —— 而不是顺手写进日志或放进
 * 一个会留在屏幕上的地方。
 */
export async function rotateClientSecretAction(
  id: string,
): Promise<ActionResult<{ clientSecret: string }>> {
  const auth = await requireEditor();
  if (!auth.ok) return auth;

  try {
    const result = await rotateClientSecret(id);
    return ok(result);
  } catch (error) {
    return toFailure(error);
  }
}

export async function testClientWebhook(
  input: { for: string },
): Promise<ActionResult<ClientPingResult>> {
  const auth = await requireEditor();
  if (!auth.ok) return auth;

  if (typeof input?.for !== "string") return fail("VALIDATION", "客户端标识无效。");
  return ok(await pingClientWebhook(input.for));
}

export async function pushClientMemberships(
  input: { for: string },
): Promise<ActionResult<ClientResyncResult>> {
  const auth = await requireEditor();
  if (!auth.ok) return auth;

  if (typeof input?.for !== "string") return fail("VALIDATION", "客户端标识无效。");
  return ok(await resyncClientMemberships(input.for));
}

/* -------------------------------------------------------------------------- */
/* 会话                                                                        */
/* -------------------------------------------------------------------------- */

export async function revokeSessionAction(input: {
  id: string;
  reason: string;
}): Promise<ActionResult> {
  const auth = await requireEditor();
  if (!auth.ok) return auth;

  try {
    await revokeSession(input.id, input.reason);
  } catch (error) {
    return toFailure(error);
  }

  return ok();
}

/* -------------------------------------------------------------------------- */
/* 授权记录                                                                    */
/* -------------------------------------------------------------------------- */

export async function revokeConsentAction(input: {
  id: string;
}): Promise<ActionResult> {
  const auth = await requireEditor();
  if (!auth.ok) return auth;

  try {
    await revokeConsent(input.id);
  } catch (error) {
    return toFailure(error);
  }

  return ok();
}

/* -------------------------------------------------------------------------- */
/* 本站自身的自调用（密钥管理页）                                              */
/* -------------------------------------------------------------------------- */

/**
 * 轮换本站自身的密钥 —— **含「一键注入本站用户中心」**。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 这里**没有**一个单独的「注入」动作，也不要加
 * ══════════════════════════════════════════════════════════════════════════
 * 站主原话是两件事：「轮换本站密钥」与「一键自动注入到本站自身的用户中心系统中」。
 * 听起来像两个按钮，其实是**一个动作的两半** —— 那个 secret 有两份表示：
 *
 *   `identity_clients` 的 `is_system` 行 → 哈希（作为 IdP 时**验证**）
 *   `identity_interkeys` 的 `outbound` 行 → 密文（作为客户端时**出示**）
 *
 * **只改一处，本站自己的登录就彻底坏掉**（一边是新的、一边是旧的，验证必然失败），
 * 而症状是「登录一直失败」，看不出是密钥的问题。所以它必须是一个事务，
 * 也就没有「先轮换、稍后再注入」这种中间状态可言。
 *
 * 这件事冰糖在 `self-hosting.ts` 里已经做成一个事务了 —— 这里只是把它端出来。
 */
export async function rotateSelfSecretAction(): Promise<
  ActionResult<{ clientSecret: string }>
> {
  const auth = await requireEditor();
  if (!auth.ok) return auth;

  const result = await rotateSelfSecret();

  if (!result.ok) {
    return fail(
      "NOT_FOUND",
      "本站自身的应用还没建立，先在下面把它建起来再轮换。",
    );
  }

  return ok({ clientSecret: result.clientSecret });
}

/**
 * 建立（或补齐）本站自身那一套：产品 + 应用 + outbound 密钥。
 *
 * ── 什么时候会被用到 ────────────────────────────────────────────────────
 * 正常路径是**开启主站模式时自动建**（`setIdentityModeAction` → `setIdentityMode()`
 * 的第一件事）。这个动作是给两种情况兜底的：
 *
 * 1. 自动那一步做到一半失败（建了产品没建密钥）；
 * 2. 三件套在模式之外被人手工删过。
 *
 * 📌 这里原来写着「主站模式那 4 项设置还没接入设置系统 —— 也就是现在」。**那句话
 * 已经过期**：冰糖 2026-09-12 把 `identity.mode.enabled` / `.role` 注册了
 * （`ddd74f0`），而开启主站时的自动建立接在 `lib/identity/console/mode.ts` 里。
 *
 * ⚠️ 它**幂等**（已经配好就什么都不做、`created: false`）。这一点是必须的：
 * 非幂等的话，点第二次就会把上一个 secret 作废，而**从站（包括本站自己）
 * 的登录会在无人察觉的情况下开始失败**。
 */
export async function provisionSelfHostingAction(): Promise<
  ActionResult<{ created: boolean; clientSecret: string | null }>
> {
  const auth = await requireEditor();
  if (!auth.ok) return auth;

  const [siteName, issuer] = await Promise.all([
    currentSiteName(),
    currentIssuer(),
  ]);

  try {
    const result = await provisionSelfHosting({ siteName, issuer });
    return ok({
      created: result.created,
      clientSecret: result.clientSecret,
    });
  } catch (error) {
    return toFailure(error);
  }
}

/* -------------------------------------------------------------------------- */
/* 第二因素的两个总开关                                                        */
/* -------------------------------------------------------------------------- */

/**
 * 在全站范围内启用或停用**双重验证** / **Passkey**。
 *
 * ⚠️ 这不是一个「改一个字段」的动作 —— 见 `lib/identity/console/mfa-features.ts`
 * 的文件头：关掉之后，全站所有开着那一枚第二因素的账号一起退回「只靠口令」，
 * **含已经开了的人**（凭据保留，重新打开就恢复）。那是站主 2026-09-13 定的语义。
 *
 * 📌 成功之后界面要 `router.refresh()`，**不是 `revalidatePath`** ——
 * 身份中心这十几页都是动态渲染，`revalidatePath` 在这里什么都不做
 * （见这个文件头部那段）。
 */
export async function setMfaFeatureAction(input: {
  feature: MfaFeatureId;
  enabled: boolean;
}): Promise<ActionResult<MfaFeatures>> {
  const auth = await requireEditor();
  if (!auth.ok) return auth;

  try {
    return ok(await setMfaFeature(input));
  } catch (error) {
    return toFailure(error);
  }
}

/* -------------------------------------------------------------------------- */
/* 运行模式                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * 切换「关闭 / 主站 / 从站」。
 *
 * ⚠️ **它不是一个开关的写入动作，尽管它看起来像。** 真正做完的事有四件，顺序有意义：
 * 开启主站时先建自调用三件套 → 写两项设置 → 记 `identity.modeChanged` → 返回新模式。
 * 为什么是这个顺序、以及为什么**做不到**契约要求的「一个事务」，写在
 * `lib/identity/console/mode.ts` 的函数头 —— 那是一段必须读的论证，不是注释。
 *
 * ── 为什么 `self` 在这里解析 ────────────────────────────────────────────
 * 站点名与对外地址来自**请求头**（`currentSiteName()` / `currentIssuer()` 走
 * `headers()`），只在请求上下文里可用。服务层若自己去取，探针与脚本就一行都跑不了 ——
 * 而这一条路径上有「开了主站却没建三件套」这种必须由探针钉住的失败。所以由这一层取好、
 * 递下去，与 `provisionSelfHosting()` 从一开始的形状一致。
 *
 * ── 成功之后界面要 `router.refresh()` ───────────────────────────────────
 * **不是 `revalidatePath`** —— 见这个文件头部那段：身份中心这十几页都是动态渲染，
 * `revalidatePath` 在这里什么都不做。
 */
export async function setIdentityModeAction(input: {
  enabled: boolean;
  role: IdentityRole;
  /** 站内那个登录窗本身就是身份中心的表单。与上面两项一起提交，见 `identity-mode.tsx`。 */
  inlineLogin: boolean;
}): Promise<ActionResult<IdentityMode>> {
  const auth = await requireEditor();
  if (!auth.ok) return auth;

  const [siteName, issuer] = await Promise.all([
    currentSiteName(),
    currentIssuer(),
  ]);

  try {
    return ok(
      await setIdentityMode({ ...input, self: { siteName, issuer } }),
    );
  } catch (error) {
    return toFailure(error);
  }
}
