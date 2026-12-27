/**
 * 安全设置的键、分组与出厂值。
 *
 * 纯数据，零依赖。`lib/settings/registry.ts` 会 import 它来生成后台那些设置项 ——
 * 也就是说**这些键在这里先定义，注册表只是引用**。这样服务端（`policy.ts` 读设置）
 * 与界面（注册表渲染输入框）读的是同一份常量，改一个键名不会只改到一半。
 *
 * 顺序上这也是有意的：服务端先跑通（`policy.ts` 读得出来、降级链验证过），界面才接
 * 上去。规格文档里那条红线说得很清楚 —— **不要做出一个看起来像有防护、其实不校验的
 * 界面**。所以这份文件先于注册表存在，而注册表那一步（第 6 步）只是把它接出来。
 *
 * 本模块不能 import zod、React、`server-only` 或任何组件：它会被种子脚本加载。
 */

/* -------------------------------------------------------------------------- */
/* 键                                                                          */
/* -------------------------------------------------------------------------- */

/*
  这里**只有键与出厂值**，没有分组名、章节名与图标。

  那些属于界面结构，唯一来源是 `lib/settings/registry.ts` 的 `SECTIONS` 与 `GROUPS`
  —— 它们必须在那里**字面写出来**，因为 `SectionId` 这个联合类型是从那份数据的字面量
  派生的（写成 `SECURITY_SECTIONS.map(...)` 的话它退化成 `string`，`descriptor.section`
  就失去了拼写检查）。

  所以两边各写一遍同一个字符串是**必要**的，而不是重复：这里写的是「读哪个键」，
  那边写的是「在哪个页面显示」。真正必须只有一份的是键名本身 —— 也就是下面这个对象。
*/

export const SECURITY_SETTING_KEYS = {
  /** 总开关。**出厂关着**，见下面的论证。 */
  captchaEnabled: "security.captcha.enabled",
  /** 有序列表：启用哪些提供方，顺序即优先级，第一项是默认首选。 */
  providers: "security.captcha.providers",
  /** 降级链全断时，是放行还是拦下。 */
  allowWhenUnavailable: "security.captcha.allowWhenUnavailable",
  /** 有静默档的提供方默认走静默。 */
  silent: "security.captcha.silent",
  /** 风险评分的总开关。站主原话里的「智能强制验证」。 */
  riskEnabled: "security.risk.enabled",
  /** 行为日志的总开关。**出厂开着**，理由见下。 */
  logEnabled: "security.log.enabled",

  /*
    ── 邮箱验证 ──────────────────────────────────────────────────────────

    ⚠️ 这些键住在**这一组**（`security.`）而不是另开一个前缀：它们在设置界面上就属于
    「隐私与安全性」那一栏，而键名与页面归属各说各话是这个项目吃过亏的地方。

    📌 四个开关的关系有一处容易搞混：`emailRequireOnRegister` 是**比**
    `emailVerifyOnRegister` 更严的一档 —— 后者只是「发一封验证信」，前者是「不验证就
    不能用」。所以强制的那一个为真时，另一个必然也在生效（读取侧会这么判，
    见 `lib/email/verification.ts`）。
  */
  /** SMTP 服务器地址。 */
  emailHost: "security.email.host",
  /** SMTP 端口。 */
  emailPort: "security.email.port",
  /** 隐式 TLS（465 那一种）。587 那种 STARTTLS 选否。 */
  emailSecure: "security.email.secure",

  /*
    ── 外链检测 ──────────────────────────────────────────────────────────

    ⚠️ 三个键都住在这**一组**（`security.`），不另开前缀。理由与邮箱那一节相同：
    它们在设置界面上属于「隐私与安全性」那一栏，而键名与页面归属各说各话是这个
    项目吃过亏的地方。

    📌 白名单在前、黑名单在后，与判定的优先顺序一致（白名单优先）。两个都命中的
    域名放行 —— 那正是白名单存在的意义：黑名单可以写得宽（比如整个 `*.example.com`），
    而白名单用来挖出其中的例外。
  */
  /** 外链检测的总开关。**出厂关着**。 */
  outboundEnabled: "security.outbound.enabled",
  /** 豁免的域名。一行一个。 */
  outboundWhitelist: "security.outbound.whitelist",
  /** 拦截的域名。一行一个。 */
  outboundBlacklist: "security.outbound.blacklist",
  /** SMTP 账户。 */
  emailUser: "security.email.user",
  /** SMTP 密码。**只写不读回** —— 走 `control: "secret"` 那一套。 */
  emailPassword: "security.email.password",
  /** 发件人。留空时用上面那个账户。 */
  emailFrom: "security.email.from",
  /** 注册时发验证信。 */
  emailVerifyOnRegister: "security.email.verifyOnRegister",
  /** 找回密码时发验证信。 */
  emailVerifyOnReset: "security.email.verifyOnReset",
  /** 更改邮箱时发验证信。 */
  emailVerifyOnChange: "security.email.verifyOnChange",
  /** 注册时**强制**验证：没验过不能用。比上面那个更严。 */
  emailRequireOnRegister: "security.email.requireOnRegister",
  /** 自助找回密码的验证码位数。 */
  emailRecoveryCodeLength: "security.email.recoveryCodeLength",
  /** 自助找回密码的验证码有效时长（秒）。 */
  emailRecoveryCodeTtlSeconds: "security.email.recoveryCodeTtlSeconds",
  /** 身份验证通过后凭据的有效时长（秒）。 */
  emailRecoveryTicketTtlSeconds: "security.email.recoveryTicketTtlSeconds",
  /** 单枚验证码允许的连续错误次数，超过即失效。 */
  emailRecoveryMaxAttempts: "security.email.recoveryMaxAttempts",
  /** 找回密码的验证码是否允许重发。 */
  emailResendEnabled: "security.email.resendEnabled",
  /** 两次重发之间的等待（秒）。 */
  emailRecoveryResendIntervalSeconds: "security.email.recoveryResendIntervalSeconds",
} as const;

export type SecuritySettingKey =
  (typeof SECURITY_SETTING_KEYS)[keyof typeof SECURITY_SETTING_KEYS];

/* -------------------------------------------------------------------------- */
/* 出厂值                                                                      */
/* -------------------------------------------------------------------------- */

/**
 * ══════════════════════════════════════════════════════════════════════════
 *  `captchaEnabled` 出厂**关着**，这是刻意的
 * ══════════════════════════════════════════════════════════════════════════
 * 出厂状态下没有配置任何提供方，所以「开着但不校验」与「关着」在行为上完全一样。
 * 两者的区别只在**站主看到的东西**：一个写着「已启用」的开关会让他以为站点被保护了，
 * 于是一整类问题（「为什么没有验证码」）在排查时会被跳过 —— 因为「那个功能已经开了」。
 *
 * 一个真正被保护起来的站点需要：打开总开关 → 选至少一个提供方 → 填它的公钥 →
 * 把密钥放进环境变量。四件事都做完之前，关着就是诚实的。
 *
 * ── 另一个开关相反 ────────────────────────────────────────────────────────
 * `logEnabled` 出厂**开着**：它只记录，不制造任何「已经被保护」的错觉，而先记一段
 * 时间的数据对以后调阈值有用（没有历史数据时，阈值只能靠猜）。
 */
export const SECURITY_DEFAULTS = {
  captchaEnabled: false,
  providers: [] as string[],
  allowWhenUnavailable: false,
  silent: false,
  riskEnabled: false,
  logEnabled: true,

  /*
    ⚠️ 四个开关**出厂全关**，与邮箱那一组空配置是配套的：没有 SMTP 账户时「开着验证」
    与「关着」在行为上一样（信发不出去），区别只在站主看到的东西 —— 一个写着「已启用」
    的开关会让他以为那件事在生效。这与 `captchaEnabled` 出厂关着是同一条判断。
  */
  emailHost: "",
  /*
    587 是**提交口**（submission）的惯例端口，也是 STARTTLS 最常见的那个。默认给一个
    能用的数，而不是 25 —— 25 是服务器之间投递用的，家用网络与服务商多半封着它。
  */
  emailPort: 587,
  emailSecure: false,
  emailUser: "",
  emailPassword: "",
  emailFrom: "",
  emailVerifyOnRegister: false,
  emailVerifyOnReset: false,
  emailVerifyOnChange: false,
  emailRequireOnRegister: false,

  /*
    自助找回密码的四项流程参数。出厂值按「一次验证码管十分钟、错五次失效」定，
    与 `lib/email/settings.ts` 里三条固定规矩同一套口径：验证码越长、有效期越短，
    在线穷举的窗口越小，而用户要抄的字符越多。
  */
  emailRecoveryCodeLength: 6,
  emailRecoveryCodeTtlSeconds: 600,
  emailRecoveryTicketTtlSeconds: 600,
  emailRecoveryMaxAttempts: 5,

  /*
    重发出厂开着：本功能是找回密码流程里用户等不到信时唯一的自助出路，出厂关闭
    等于对所有人不可见。关闭时重发入口不再出现（服务端同样拒绝），并不等于
    「随便重发」：间隔与每日上限照旧生效。

    间隔取 30 秒：够用户去邮箱翻一趟再回来，也比链接链路的 60 秒通用冷却短，
    因为本路径上用户已经完成过一次人机验证，且每日上限仍然是 5 封。
  */
  emailResendEnabled: true,
  emailRecoveryResendIntervalSeconds: 30,

  /*
    ⚠️ 外链检测**出厂关着**，与 `captchaEnabled` 同一条判断：它改变的是**每一次
    点击外链的结果**，而一个站主没打开过的站不该在用户点第一个外链时就撞上一个
    中转页。打开它是一次明确的决定。
  */
  outboundEnabled: false,
  outboundWhitelist: "",
  outboundBlacklist: "",
} as const;

/**
 * 降级链全断时的兜底：**拦下**。
 *
 * 只有站主显式打开 `allowWhenUnavailable` 才会变成放行。默认拦下是因为「验证服务挂了」
 * 时放行等于给了攻击者一条明确的路 —— 把提供方打到不可用，然后随便刷。代价是站点在
 * Cloudflare 抽风时也挡住了正常用户，所以要给站主一个开关；但默认那一档必须是严的。
 */
export const DEFAULT_ALLOW_WHEN_UNAVAILABLE = false;
