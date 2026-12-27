/**
 * 人机验证提供方目录。
 *
 * 纯数据，零依赖 —— 与 `settings/comments.ts`、`settings/covers.ts` 同一条约定。
 * 这里的每一条会被四处读到，所以只能写一次：
 *
 *   - `settings/registry.ts` 循环它生成每个提供方的公钥设置项与「启用哪些」的选项
 *   - `security/verifiers.ts` 按它决定往哪个端点发校验、从 FormData 取哪几个字段
 *   - `security/verifiers.ts` 的 `Record<ProviderId, Verifier>` 由它派生 ——
 *     **加一家而没写实现会编译不过**，这是刻意留的提醒
 *   - 前台的 `CaptchaField` 按 `widget` 决定渲染哪个客户端组件
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  加一家提供方 = 在这里加一条
 * ══════════════════════════════════════════════════════════════════════════
 * 设置界面上的输入框、服务端的密钥读取、前台的控件分发都会跟着出现。剩下唯一的
 * 手写步骤是「写一个 `Verifier` 实现并登记进 `VERIFIERS`」，而那一步漏了的话
 * TypeScript 会直接拦住 —— 不需要谁来记得。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  密钥存**设置**，不是环境变量（2026-09-11 站主拍板）
 * ══════════════════════════════════════════════════════════════════════════
 * 这一条推翻了 `schema.ts` 里 `site_settings` 上那句「Secrets do NOT belong here」
 * 以及 `docs/security-verification-plan.md` 第 6 节。站主的理由是他自己维护站点时，
 * 让它走 `.env` 意味着改一次密钥要上服务器改文件、重启进程，而他要的是在后台点两下。
 *
 * **代价是真实存在的，写在这里免得以后有人以为这是免费的**：密钥进数据库就等于进
 * `pg_dump` 的备份、进导出、进任何一次 `SELECT *`；另外 `dev_snapshot` 在开发模式打开
 * 时会把整张 `site_settings` 复制一份，密钥也跟着复制。
 *
 * 所以配套的约束一条都不能省（三条都由 `secret` 这个控件类型保证）：
 *
 *   1. **密钥绝不进浏览器。** 设置页在把 `settings` 交给客户端组件之前必须把
 *      `secret` 控件的值抹掉 —— 那个组件是客户端组件，props 会被序列化进 HTML。
 *      只把输入框做成 `type="password"` 是不够的。
 *   2. **留空即不修改。** 表单永远渲染一个空输入框，提交空串表示「保持原样」。
 *   3. 另有一个重置按钮把它清掉。
 *
 * 公开的那一半（sitekey / captcha_id）本来就要出现在页面 HTML 里，存设置是合适的 ——
 * 两条都用 `siteKeySetting` / `secretSetting` 指向设置键。
 *
 * 本模块不能 import zod、React、`server-only` 或任何组件：它会被种子脚本加载，
 * 而种子脚本跑在纯 Node 下。
 */

/* -------------------------------------------------------------------------- */
/* 目录                                                                        */
/* -------------------------------------------------------------------------- */

/**
 * 一条提供方定义。
 *
 * ── 为什么是显式类型，而不是从下面的数组反推 ─────────────────────────────────
 * 与 `event-types.ts` 的 `EventTypeDef` 同一套手法，理由也一样：`CAPTCHA_PROVIDERS`
 * 用 `as const satisfies readonly ProviderDefinition[]`，`as const` 保住每个 `id` 的
 * 字面量类型（`ProviderId` 由此派生），`satisfies` 拿这个类型校验形状。
 *
 * 只用 `as const` 的话，它是三个对象字面量类型的**联合**，而联合类型的字段没法直接
 * 遍历 —— `provider.tokenFields.map(...)` 会因为「每个成员都有自己的数组类型、没有
 * 一个能兼容全部」而编译不过。校验函数需要遍历它，所以这个类型必须显式存在。
 */
export type ProviderDefinition = {
  id: string;
  label: string;
  description: string;
  widget: string;
  siteKeySetting: string;
  siteKeyLabel: string;
  siteKeyDescription: string;
  verifyEndpoint: string;
  /** 密钥的设置键。`secret` 控件 —— 只写、留空不改、旁边有重置按钮。 */
  secretSetting: string;
  secretLabel: string;
  secretDescription: string;
  tokenFields: readonly { from: string; to: string }[];
  signToken: { source: string; as: string } | null;
  siteKeyQueryParam: string | null;
  remoteIpField: string | null;
  verdict: { field: string; equals: string | number | boolean };
  timeoutMs: number;
  supportsSilent: boolean;
};

export const CAPTCHA_PROVIDERS = [
  {
    id: "turnstile",
    label: "Cloudflare Turnstile",
    description:
      "无需用户操作的验证，多数情况下用户看不到任何东西。国内可直连。",
    widget: "turnstile",

    siteKeySetting: "security.turnstile.siteKey",
    siteKeyLabel: "Turnstile Site Key",
    siteKeyDescription:
      "Cloudflare 后台的 Site Key，公开值。对应的密钥是相邻的一项。",

    verifyEndpoint: "https://challenges.cloudflare.com/turnstile/v0/siteverify",
    secretSetting: "security.turnstile.secret",
    secretLabel: "Turnstile Secret Key",
    secretDescription:
      "Cloudflare 后台的 Secret Key。保存后不再显示；留空表示不修改。",
    /**
     * 客户端提交上来的字段，以及它们在**校验请求**里对应的名字。
     *
     * ── 为什么是「从哪、到哪」而不是一串字段名 ──────────────────────────────
     * 前两家提交的是**一个** token，而校验接口要的字段名叫 `response` —— 客户端那边
     * 的名字是对方脚本自己写进表单的（`cf-turnstile-response`），我们改不了。所以两
     * 边必须有一张映射表。极验反过来：四个字段原样传过去，名字不变。
     *
     * 把映射写成数据之后，校验函数就是**一份通用实现** —— 加一家提供方不必写新代码，
     * 只要在目录里把名字对上。
     */
    tokenFields: [{ from: "cf-turnstile-response", to: "response" }],
    /** 需要在服务端算出来的签名字段。三家里只有极验要，其余为 `null`。 */
    signToken: null,
    /** 公开的那一半要不要塞进查询串。极验要（`?captcha_id=…`），前两家不要。 */
    siteKeyQueryParam: null,
    /**
     * 服务端校验时一并回传的访客字段名。
     *
     * Turnstile 与 reCAPTCHA 都接受 `remoteip`；极验不接受，所以它是 `null`。
     */
    remoteIpField: "remoteip",
    /**
     * 判定「通过」的字段与期望值。
     *
     * 三家的载荷形状不同：前两家是布尔 `success`，极验是字符串 `result === "success"`。
     * 把它压成「取哪个字段、等于什么」这一对数据，校验函数就不必为每家写一个分支 ——
     * 分支只在**签名算法**上才有必要（极验要算 HMAC）。
     */
    verdict: { field: "success", equals: true },
    /** 校验请求超时。见 `challenge.ts` 里「为什么用 AbortSignal 而不是 setTimeout」。 */
    timeoutMs: 5000,
    /**
     * 是否支持「静默」形态（用户完全不操作）。
     *
     * 站点设置里的「默认使用静默验证」只对支持它的提供方生效 —— 极验 v4 没有真正的
     * 无感档，所以它是 `false`。这个字段让前台知道「静默」这个开关对它该不该有影响，
     * 而不是让前台去 `if (provider === "geetest")`。
     */
    supportsSilent: true,
  },
  {
    id: "recaptcha",
    label: "Google reCAPTCHA",
    description:
      "勾选框式验证。「我不是机器人」复选框。国内网络通常无法直连。",
    widget: "recaptcha",

    siteKeySetting: "security.recaptcha.siteKey",
    siteKeyLabel: "reCAPTCHA Site Key",
    siteKeyDescription:
      "reCAPTCHA 后台的 Site Key，公开值。对应的密钥是相邻的一项。",

    verifyEndpoint: "https://www.google.com/recaptcha/api/siteverify",
    secretSetting: "security.recaptcha.secret",
    secretLabel: "reCAPTCHA Secret Key",
    secretDescription:
      "reCAPTCHA 后台的 Secret Key。保存后不再显示；留空表示不修改。",
    tokenFields: [{ from: "g-recaptcha-response", to: "response" }],
    signToken: null,
    siteKeyQueryParam: null,
    remoteIpField: "remoteip",
    verdict: { field: "success", equals: true },
    timeoutMs: 5000,
    supportsSilent: false,
  },
  {
    id: "geetest",
    label: "GeeTest 极验",
    description: "行为式验证，国内可直连。需要用户完成一次滑动或点选。",
    widget: "geetest",

    siteKeySetting: "security.geetest.captchaId",
    siteKeyLabel: "极验 captcha_id",
    siteKeyDescription:
      "极验后台的 captcha_id，公开值。对应的密钥是相邻的一项。",

    verifyEndpoint: "https://gcaptcha4.geetest.com/validate",
    secretSetting: "security.geetest.captchaKey",
    secretLabel: "极验 captcha_key",
    secretDescription:
      "极验后台的 captcha_key，服务端用它算签名，绝不下发客户端。保存后不再显示；留空表示不修改。",
    /**
     * 极验 v4 提交的是**四个**字段，而不是一个 token。
     *
     * 这是它与前两家最大的不同：`getValidate()` 返回一个对象，服务端要原样收到这四项
     * 才能校验。所以这一列必须是数组 —— 写成单个字段名的话，极验会一直被判失败，
     * 而失败信息看起来像「用户没通过」。
     */
    tokenFields: [
      { from: "lot_number", to: "lot_number" },
      { from: "captcha_output", to: "captcha_output" },
      { from: "pass_token", to: "pass_token" },
      { from: "gen_time", to: "gen_time" },
    ],
    /**
     * 极验要一个服务端算出来的签名：`HMAC-SHA256(captcha_key, lot_number)` 的十六进制。
     *
     * `captcha_key` 是**密钥**，只在服务端用于算这个值，绝不下发客户端 —— 这也是
     * 为什么 `signToken` 这一列的 `source` 指向的是已经收到的 `lot_number`，而不是
     * 让客户端把签名也算好传上来。
     */
    signToken: { source: "lot_number", as: "sign_token" },
    /** 极验的 `captcha_id` 走查询串而不是请求体。 */
    siteKeyQueryParam: "captcha_id",
    /** 极验不接受 `remoteip`。 */
    remoteIpField: null,
    verdict: { field: "result", equals: "success" },
    timeoutMs: 5000,
    supportsSilent: false,
  },
] as const satisfies readonly ProviderDefinition[];

/* -------------------------------------------------------------------------- */
/* 派生                                                                        */
/* -------------------------------------------------------------------------- */

/** 目录里的某一条（保留字面量 `id`）。 */
export type CaptchaProvider = (typeof CAPTCHA_PROVIDERS)[number];
export type ProviderId = CaptchaProvider["id"];

/**
 * 供 pgEnum 之外的地方使用的取值元组。
 *
 * 项目里 `provider` 这一列存的是 `text` 而不是 pgEnum（见 `event-types.ts` 顶部关于
 * 「加一种事件不迁移」的论证），所以这里不需要 `as [T, ...T[]]` 的非空元组写法 ——
 * 那个写法只服务于 `pgEnum`。保留这个派生是为了让校验用得上。
 */
export const CAPTCHA_PROVIDER_IDS = CAPTCHA_PROVIDERS.map(
  (provider) => provider.id,
) as ProviderId[];

const PROVIDER_BY_ID: ReadonlyMap<string, ProviderDefinition> = new Map(
  CAPTCHA_PROVIDERS.map(
    (provider): [string, ProviderDefinition] => [provider.id, provider],
  ),
);

/**
 * 认不出的 id 收敛到哪里：**`null`，不是某一家**。
 *
 * 与 `commentStatusValue` 那种「兜到最保守的一档」不同，这里没有「保守的那一家」——
 * 把认不出的 id 当成 Turnstile 会让一个被删掉的提供方继续收到校验请求。所以返回
 * `null`，由调用方决定是「跳过这一项」还是「当作没有可用提供方」。
 *
 * 返回的是**放宽后的** `ProviderDefinition` 而不是目录里那一项的字面量类型 —— 校验
 * 函数要遍历它的字段，而联合类型做不到（见 `ProviderDefinition` 上的论证）。
 */
export function providerById(raw: unknown): ProviderDefinition | null {
  if (typeof raw !== "string") return null;
  return PROVIDER_BY_ID.get(raw) ?? null;
}

/**
 * 这是一个登记过的提供方 id 吗？带上类型收窄。
 *
 * 存在的理由：`providerById` 返回的是**放宽后**的 `ProviderDefinition`，它的 `id` 是
 * `string` 而不是 `ProviderId`（见 `ProviderDefinition` 上的论证）。所以要往一个
 * `ProviderId[]` 里放东西时，拿到 `provider.id` 是不能直接用的 —— 需要一个地方把
 * 「它确实在目录里」这件事告诉类型系统。
 *
 * 写成一个导出的守卫而不是在各处 `as ProviderId`：断言不会检查任何东西，而这里
 * 真的查了一次表。
 */
export function isProviderId(raw: unknown): raw is ProviderId {
  return typeof raw === "string" && PROVIDER_BY_ID.has(raw);
}

/**
 * 站点设置里那条「启用哪些、以什么顺序」的值收敛成一个可用的队列。
 *
 * ── 为什么要在这里收敛，而不是在每个读它的地方 ─────────────────────────────
 * 那个值来自 JSONB，可能是旧版本写的、被人手工改过的，或者是 `[]`。三处会读它
 * （策略、校验、前台渲染），各自写一遍过滤就会出现「设置页显示三项、前台只用一项」
 * 这类只在某个取值上才发作的偏差。
 *
 * **顺序即优先级**，第一项是默认首选 —— 所以这里保留顺序、只去重与丢弃不认识的
 * 项，不排序。
 */
export function providerQueue(raw: unknown): ProviderId[] {
  if (!Array.isArray(raw)) return [];

  const seen = new Set<string>();
  const queue: ProviderId[] = [];

  for (const item of raw) {
    if (!isProviderId(item) || seen.has(item)) continue;
    seen.add(item);
    queue.push(item);
  }

  return queue;
}
