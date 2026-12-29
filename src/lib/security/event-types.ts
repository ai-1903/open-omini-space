/**
 * 行为事件类型注册表。
 *
 * 纯数据，零依赖。它是「用户行为日志」与「风险评分」两个用途的**同一份**定义：
 * 日志按这里的中文标签显示，评分按这里的权重与半衰期计算。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  加一种事件 = 在这里加一条，零迁移
 * ══════════════════════════════════════════════════════════════════════════
 * 数据库那一列是 `text` 而不是 pgEnum，这是刻意的：pgEnum 每加一个取值都要
 * `ALTER TYPE ... ADD VALUE`，而「加一种事件类型」本该是一行代码的事。
 *
 * 代价是**数据库不拦非法取值**。所以 `services/security-events.ts` 的 `recordEvent`
 * 在写入前查这张表，认不出的类型直接拒绝并打印告警 —— 判定从数据库挪到了代码里，
 * 但没有消失。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 改权重会追溯性地改变历史分数
 * ══════════════════════════════════════════════════════════════════════════
 * 事件行里**不存当时的权重**，权重在读取时从这张表映射。所以把 `captcha.rejected`
 * 从 25 改成 40，会让三个月前那批事件的扣分跟着变多。
 *
 * 这是有意的取舍，换来的是「调参不需要回填、不需要迁移」—— 而分数本来就不对外
 * 暴露，没有人会拿旧分数做对照。但**读到这里的人要知道这件事**，否则会以为改权重
 * 只影响之后的事件。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  三种 kind 的区别
 * ══════════════════════════════════════════════════════════════════════════
 *   negative  异常行为。扣分，参与风险评分。
 *   neutral   事实记录。**不扣分**，只是「这件事发生过」，供以后做后台界面时筛选。
 *   positive  正向行为。目前不参与加分（加分的来源是「持续时长」而不是事件条数，
 *             见 `scoring.ts`），留着是为了让「哪些算好事」这件事有地方可写。
 *
 * 把 `captcha.unavailable` 记成 neutral 而不是 negative 是这里最容易搞错的一条：
 * 它反映的是**提供方健康度**，不是用户的行为。用户不该因为 Cloudflare 抽风而掉分。
 *
 * 本模块不能 import zod、React、`server-only` 或任何组件。
 */

/* -------------------------------------------------------------------------- */
/* 权重与半衰期的默认值                                                        */
/* -------------------------------------------------------------------------- */

/**
 * 异常事件的默认半衰期（天）。
 *
 * 14 天：一次异常在两周后只值一半，两个月后不到 1/16。它决定了「一个人要规矩多久
 * 才能把分挣回来」—— 太长会让误伤的用户长期背着污点，太短则重复刷的行为每次都能
 * 近乎全额计分。
 *
 * 单个事件可以在下面用 `halfLifeDays` 覆盖它。默认值放在这里而不是散在各条里，
 * 是为了让「整体调快/调慢衰减」是一次改动。
 */
export const DEFAULT_HALF_LIFE_DAYS = 14;

/** 中性日志的默认保留天数。它只是记录，不需要留得像评分依据那么久。 */
const NEUTRAL_TTL_DAYS = 90;

/** 异常事件的默认保留天数。要长于「10 个半衰期」，否则依据先过期、分数却还在扣。 */
const NEGATIVE_TTL_DAYS = 180;

/* -------------------------------------------------------------------------- */
/* 目录                                                                        */
/* -------------------------------------------------------------------------- */

import { LOCK_NAME } from "@/lib/brand";

export type EventKind = "negative" | "neutral" | "positive";

/**
 * 一条事件的定义。
 *
 * ── 为什么它是一个显式类型，而不是从下面的数组反推 ──────────────────────────
 * `EVENT_TYPES` 用 `as const satisfies readonly EventTypeDef[]`：`as const` 保住每个
 * `id` 的字面量类型（`EventTypeId` 由此派生），`satisfies` 则拿这个类型校验形状。
 *
 * 如果反过来只用 `as const`（不加 satisfies），`EventTypeDef` 就成了那 12 个对象
 * 字面量类型的联合 —— 而**没有一条写了 `halfLifeDays`**，于是查找函数里
 * `def.halfLifeDays` 会因为「联合里没有这个属性」而编译不过。显式类型让这个可选字段
 * 在查找函数的返回值上真实存在。
 *
 * `satisfies` 这个写法在 `settings/registry.ts` 的 `SECTIONS` 上已经用过一次。
 */
export type EventTypeDef = {
  id: string;
  label: string;
  description: string;
  kind: EventKind;
  weight: number;
  /** 覆盖 `DEFAULT_HALF_LIFE_DAYS`。不写就用默认值。 */
  halfLifeDays?: number;
  ttlDays: number;
};

export const EVENT_TYPES = [
  {
    id: "captcha.rejected",
    label: "人机验证未通过",
    description: "验证接口正常返回「不通过」。可能是用户答错，也可能是程序在试。",
    kind: "negative",
    /**
     * 25 分。
     *
     * 取得不高是刻意的：勾选框点错、图片看错都是常事，一次失败不该让人接近阈值。
     * 真正有意义的信号是**重复**失败，而那由「多条事件叠加」自然表达 —— 不需要把
     * 单次权重调高。
     */
    weight: 25,
    ttlDays: NEGATIVE_TTL_DAYS,
  },
  {
    id: "content.duplicate",
    label: "重复提交相同正文",
    description: "同一特征提交了内容相同的正文，命中历史记录。",
    kind: "negative",
    /**
     * 60 分。比单次验证失败重得多，因为它是一个**很难无意间做到**的行为：
     * 一个人正常发言不会一字不差地重复自己。
     */
    weight: 60,
    ttlDays: NEGATIVE_TTL_DAYS,
  },
  {
    id: "auth.loginFailed",
    label: "登录失败",
    description: "账号或密码不正确。用来识别撞库。",
    kind: "negative",
    /**
     * 15 分。压得比验证失败还低，因为它太容易误伤 —— 记错密码是每天都会发生的事。
     * 它的价值在于**连续**失败会累积。
     */
    weight: 15,
    ttlDays: NEGATIVE_TTL_DAYS,
  },
  {
    id: "rate.limited",
    label: "触发频率限制",
    description: "同一特征的提交次数超过了允许的窗口。",
    kind: "negative",
    weight: 50,
    ttlDays: NEGATIVE_TTL_DAYS,
  },
  /*
    2026-10-15 加：与 auth.loginFailed 分开。

     判据是两者的含义不同：口令错误说明「还不知道凭据对不对」，而本条目落在口令
     核对通过之后 —— 说明凭据是有效的，只是账号被停用了。混在同一条里，事后
    分不出「有人在撞库」与「一个被停用的老账号在重试」。
  */
  {
    id: "auth.loginFailedDisabled",
    label: "停用账号尝试登录",
    description: "口令正确但账号已停用，因此拒绝登录。凭据有效本身值得留痕。",
    kind: "negative",
    /**
     * 25 分。比口令错误重，因为该条证明调用方手里有一份正确的口令；也不宜过高 ——
     * 用户本人被停用后反复重试是常见情形，而此种重复由事件条数叠加表达。
     */
    weight: 25,
    ttlDays: NEGATIVE_TTL_DAYS,
  },

  {
    id: "captcha.unavailable",
    label: "验证提供方不可用",
    description: "网络失败、超时或接口报错。不计入用户评分。",
    kind: "neutral",
    weight: 0,
    ttlDays: NEUTRAL_TTL_DAYS,
  },
  {
    id: "captcha.passed",
    label: "人机验证通过",
    description: "用户完成了一次验证。",
    kind: "neutral",
    weight: 0,
    ttlDays: NEUTRAL_TTL_DAYS,
  },
  {
    id: "auth.loginSucceeded",
    label: "登录成功",
    description: "一次成功的登录。",
    kind: "neutral",
    weight: 0,
    ttlDays: NEUTRAL_TTL_DAYS,
  },
  {
    id: "auth.registerSucceeded",
    label: "注册成功",
    description: "一个新账号建立。",
    kind: "neutral",
    weight: 0,
    ttlDays: NEUTRAL_TTL_DAYS,
  },
  {
    id: "comment.created",
    label: "发表评论",
    description: "一条评论被受理。",
    kind: "neutral",
    weight: 0,
    ttlDays: NEUTRAL_TTL_DAYS,
  },
  {
    id: "comment.published",
    label: "评论直接公开",
    description: "在不审核的档位下，评论提交即公开。",
    kind: "neutral",
    weight: 0,
    ttlDays: NEUTRAL_TTL_DAYS,
  },

  {
    id: "identity.firstSeen",
    label: "首次出现",
    description: "此特征第一次出现在站点上。正向加分起点。",
    kind: "positive",
    weight: 0,
    /** 与 subject 的 `firstSeenAt` 同寿。改小会让日志比锚点先消失。 */
    ttlDays: 365,
  },

  /* ---------------------------------------------------------------------- */
  /* 统一身份中心（2026-09-12 起）                                            */
  /* ---------------------------------------------------------------------- */

  /*
    ⚠️ **这一组必须先在这里登记才能写入** —— `recordEvent` 认不出的类型会拒绝
    并告警，不会偷偷记下一条来路不明的行。加身份中心的功能时先来这里加一条。

    三条 negative 的判据与其余 negative 一致：**很难无意间做到**。
  */

  {
    id: "identity.modeChanged",
    label: "统一身份模式切换",
    description: "在「关闭 / 主站 / 从站」之间切换。它会改变全站登录方式，必须留痕。",
    kind: "neutral",
    weight: 0,
    ttlDays: NEUTRAL_TTL_DAYS,
  },
  /*
    ⚠️ **`kind` 是 `neutral` 而不是 `negative`** —— 尽管「关掉双重验证」听上去
    像一次降级。判据是这一组开头那条：negative 表示「很难无意间做到」，
    而这是站长在后台点一下的事，是**有意的管理动作**。把它记成 negative 会让
    风险评分把站长自己的一次配置当成攻击信号。

    📌 但**留痕的理由是实的**：关掉之后，全站所有开着第二因素的账号一起退回
    「只靠口令」，而事后只有这条日志能说明那是**什么时候**发生的、由谁做的。
  */
  {
    id: "identity.mfaFeatureChanged",
    label: "第二因素总开关切换",
    description:
      "在全站范围内启用或停用双重验证 / Passkey。停用后所有账号都不再被要求该因素（凭据保留），所以必须留痕。",
    kind: "neutral",
    weight: 0,
    ttlDays: NEUTRAL_TTL_DAYS,
  },
  /*
    ⚠️ 下面两条的 **id 不要改**（它们是存在库里的历史记录的一部分），
    但文案已经跟着蝴蝶锁的新语义改过：开关切的是**钥匙由谁保管**，
    不是「加不加密」—— 数据一直加密着。
  */
  {
    id: "identity.systemKeyEncryptionEnabled",
    label: `${LOCK_NAME}转为高级数据保护`,
    description:
      "钥匙改为只由站长的恢复密钥保管，服务端持有的密钥无法解开数据。从此每次重启都要人工解锁。留痕是因为数据的可恢复性换了一个人负责。",
    kind: "neutral",
    weight: 0,
    ttlDays: NEUTRAL_TTL_DAYS,
  },
  {
    id: "identity.systemKeyEncryptionDisabled",
    label: `${LOCK_NAME}关闭高级数据保护`,
    description:
      "钥匙交回由 SYSTEM_KEY 保管，重启自动恢复。留痕是因为保护等级下降了一次（服务端从此能独自打开数据），而事后只有这条日志能说明它是什么时候发生的。",
    kind: "neutral",
    weight: 0,
    ttlDays: NEUTRAL_TTL_DAYS,
  },
  {
    id: "identity.butterflyLockUnlocked",
    label: `${LOCK_NAME}解锁`,
    description:
      "高级保护下重启之后，有人用恢复密钥把本站解锁了。服务端从此又能独自打开数据，直到下一次重启。这条记录用于回答恢复密钥何时回到这台机器上。",
    kind: "neutral",
    weight: 0,
    ttlDays: NEUTRAL_TTL_DAYS,
  },
  /*
    ⚠️ 下面三条是**轮换**的三个阶段，各自回答一个不同的问题，
    所以是三条而不是一条加 `metadata`：

      换了一代      —— 「现在用的是第几代、什么时候换的」
      重写了值      —— 「老数据是什么时候搬过去的、搬了多少」
      删掉了旧那一代 —— ⚠️ **这是唯一会丢东西的一步**（见下）

    第三条单独存在，是因为它是这个功能里唯一一个「做错了就没救」的动作 ——
    把它混进别的记录里，事后就分不出「只是换了一代」与「旧钥匙已经没了」。
  */
  {
    id: "identity.dataKeyRotated",
    label: "轮换数据钥匙",
    description:
      "数据钥匙换到了下一代。新写入从此用新那一把，而库里的值一个字节没动（老值由老钥匙继续解）。留痕是因为「第几代在用」只有这里能回答。",
    kind: "neutral",
    weight: 0,
    ttlDays: NEUTRAL_TTL_DAYS,
  },
  {
    id: "identity.dataValuesReencrypted",
    label: "重写受保护的值",
    description:
      "将仍由旧数据钥匙加密的值逐个改写为当前代。留痕是因为这是一次批量数据改写。出事时要能回答「那批值是什么时候变更的」。",
    kind: "neutral",
    weight: 0,
    ttlDays: NEUTRAL_TTL_DAYS,
  },
  {
    id: "identity.dataKeyGenerationRemoved",
    label: "删除一代数据钥匙",
    description:
      "唯一会造成数据丢失的一步。被删除的那一代钥匙再也解不开任何东西。如果此刻仍有值由它加密，那些值将永久无法打开。留痕是因为「旧钥匙是什么时候消失的」决定了「那批数据能否挽救」。",
    kind: "neutral",
    weight: 0,
    ttlDays: NEUTRAL_TTL_DAYS,
  },
  {
    id: "identity.masterKeyRotated",
    label: "准备主密钥轮换",
    description:
      "主密钥轮换的第一步：以新的主密钥重新包装密钥环，只新增、不删除。旧主密钥此刻仍然有效，因此这条记录只表示轮换进行中。",
    kind: "neutral",
    weight: 0,
    ttlDays: NEUTRAL_TTL_DAYS,
  },
  {
    id: "identity.masterKeyGenerationDropped",
    label: "删除一代主密钥",
    description:
      "轮换的最后一步：旧主密钥包的那些行被删掉了。与「准备主密钥轮换」成对出现。出现这条记录才表示轮换完成 —— 旧主密钥若仍能解开任何东西，这把锁就没有真正换掉。",
    kind: "neutral",
    weight: 0,
    ttlDays: NEUTRAL_TTL_DAYS,
  },
  {
    id: "identity.productCreated",
    label: "新建产品",
    description: "一个产品被建立。它是应用的上一层容器。",
    kind: "neutral",
    weight: 0,
    ttlDays: NEUTRAL_TTL_DAYS,
  },
  {
    id: "identity.productUpdated",
    label: "修改产品",
    description: "产品的名称、图标或状态被改。",
    kind: "neutral",
    weight: 0,
    ttlDays: NEUTRAL_TTL_DAYS,
  },
  {
    id: "identity.productDeleted",
    label: "删除产品",
    description:
      "一个产品被移除。它名下的应用、以及那些应用的授权码与令牌会一起没。那是外键级联（迁移 0025），不是这行代码顺手做的。",
    kind: "neutral",
    weight: 0,
    ttlDays: NEUTRAL_TTL_DAYS,
  },
  {
    id: "identity.clientCreated",
    label: "新建接入应用",
    description: "一个新应用（OAuth 客户端）被登记。",
    kind: "neutral",
    weight: 0,
    ttlDays: NEUTRAL_TTL_DAYS,
  },
  {
    id: "identity.clientUpdated",
    label: "修改接入应用",
    description:
      "更改了应用的名称、白名单域或回调地址。此操作可使应用失效。回调地址填写错误时，该应用下一次授权将失败，而在此之前日志中没有记录。",
    kind: "neutral",
    weight: 0,
    ttlDays: NEUTRAL_TTL_DAYS,
  },
  {
    id: "identity.clientSecretRotated",
    label: "轮换应用密钥",
    description:
      "应用的 client secret 被换掉。轮换是可追责的动作。旧密钥立刻失效，而正在用它的接入方会开始失败。",
    kind: "neutral",
    weight: 0,
    ttlDays: NEUTRAL_TTL_DAYS,
  },
  {
    id: "identity.clientDeleted",
    label: "删除接入应用",
    description: "一个应用被移除。它名下的令牌与授权随之失效。",
    kind: "neutral",
    weight: 0,
    ttlDays: NEUTRAL_TTL_DAYS,
  },
  {
    id: "identity.interkeyCreated",
    label: "新建站点互联密钥",
    description: "一条 API Key 被创建。它允许另一个站点以某个身份访问本站。",
    kind: "neutral",
    weight: 0,
    ttlDays: NEUTRAL_TTL_DAYS,
  },
  {
    id: "identity.interkeyRotated",
    label: "轮换站点互联密钥",
    description: "旧密钥被替换。留痕是为了在出事时能回答「换过没有、什么时候换的」。",
    kind: "neutral",
    weight: 0,
    ttlDays: NEUTRAL_TTL_DAYS,
  },
  {
    id: "identity.authorizeGranted",
    label: "用户授权应用",
    description: "用户在同意页同意把身份提供给某个应用。",
    kind: "neutral",
    weight: 0,
    ttlDays: NEUTRAL_TTL_DAYS,
  },
  {
    id: "identity.tokenIssued",
    label: "签发令牌",
    description: "一次成功的令牌签发（授权码兑换或刷新）。",
    kind: "neutral",
    weight: 0,
    ttlDays: NEUTRAL_TTL_DAYS,
  },
  {
    id: "identity.tokenRevoked",
    label: "撤销令牌",
    description: "令牌被主动撤销：用户登出、撤权，或管理员操作。",
    kind: "neutral",
    weight: 0,
    ttlDays: NEUTRAL_TTL_DAYS,
  },
  {
    id: "identity.consentRevoked",
    label: "用户撤销授权",
    description: "用户收回对某个应用的身份授权。与 tokenRevoked 是两件事。",
    kind: "neutral",
    weight: 0,
    ttlDays: NEUTRAL_TTL_DAYS,
  },
  {
    id: "identity.bindingCompleted",
    label: "完成统一身份绑定",
    description: "从站模式下，本地老账号成功绑定了统一身份账户。",
    kind: "positive",
    weight: 0,
    /** 与账号同寿：它记录的是这个账号完成过迁移，不是一次瞬时动作。 */
    ttlDays: 365,
  },

  {
    id: "identity.handshakeFailed",
    label: "站点互联握手失败",
    description: "API Key 或签名校验不通过。一次可能是配置错，连续多次是有人在试。",
    kind: "negative",
    /**
     * 60 分。配置写错的概率不低，但那是**一次性**的 —— 站长配好就不再犯。
     * 所以单次不高，靠重复叠加来表达攻击。与 `content.duplicate` 同档。
     */
    weight: 60,
    ttlDays: NEGATIVE_TTL_DAYS,
  },
  {
    id: "identity.redirectMismatch",
    label: "回调地址不匹配",
    description:
      "授权请求里的 redirect_uri 不在该应用登记的白名单里。这是开放重定向攻击的特征。",
    kind: "negative",
    /**
     * 70 分。正常客户端**不可能**发来一个没登记过的回调地址 —— 那是写死的配置，
     * 不是用户输入。所以这一条几乎没有误报空间。
     */
    weight: 70,
    ttlDays: NEGATIVE_TTL_DAYS,
  },
  {
    id: "identity.refreshTokenReused",
    label: "刷新令牌被重复使用",
    description:
      "一个已经轮换过的 refresh token 被再次用于刷新。合法使用方早已获取新凭据，旧凭据再次出现只能意味着它已被复制。处置方式为撤销整条链，双方均需重新授权。",
    kind: "negative",
    /**
     * 80 分，与授权码重放同档 —— 两者都几乎只可能是攻击：正常客户端不会
     * 拿一个已经被换掉的令牌再来一次。
     */
    weight: 80,
    ttlDays: NEGATIVE_TTL_DAYS,
  },
  {
    id: "identity.codeReplayed",
    label: "授权码被重复使用",
    description:
      "同一个授权码被兑换了第二次。合法的客户端不会这么做。这通常意味着授权码已经泄露给了第三方。",
    kind: "negative",
    /**
     * 80 分。本组里最重的一条：授权码一次性用过即废，出现第二次只有两种可能 ——
     * 客户端实现坏了，或者有人在抢在我们前面兑换。后者就是完整的账号接管，
     * 所以宁可记重一点。
     */
    weight: 80,
    ttlDays: NEGATIVE_TTL_DAYS,
  },

  /* ---- 第二因素：Passkey 与双重验证（2026-09-12 起） -------------------- */

  /*
    ⚠️ 与上面那一组同一条规矩：**先在这里登记才能写**。
    `recordEvent` 认不出的类型会告警并拒绝，不会记下一条来路不明的行。
  */

  {
    id: "identity.totpEnabled",
    label: "开启双重验证",
    description: "用户为自己的账号启用了 TOTP 第二因素，并已成功验证一次。",
    kind: "neutral",
    weight: 0,
    ttlDays: NEUTRAL_TTL_DAYS,
  },
  {
    id: "identity.totpDisabled",
    label: "关闭双重验证",
    description:
      "用户停用了自己的 TOTP。此条需留意：账号接管的常见收尾动作就是先把第二因素关掉。",
    kind: "neutral",
    weight: 0,
    ttlDays: NEUTRAL_TTL_DAYS,
  },
  {
    id: "identity.totpFailed",
    label: "第二因素校验失败",
    description: "验证码不对。用于识别「密码已泄露、正尝试第二因素」的情形。",
    kind: "negative",
    /**
     * 15 分，与 `auth.loginFailed` 同档 —— 理由也一样：**输错一位是日常**，
     * 单次不该接近阈值。它的价值全在重复叠加：密码对、码一直错，
     * 那才是有人在拿别人的密码猜第二关。
     */
    weight: 15,
    ttlDays: NEGATIVE_TTL_DAYS,
  },
  {
    id: "identity.passkeyRegistered",
    label: "注册 Passkey",
    description: "用户为自己登记了一条 WebAuthn 凭据。",
    kind: "neutral",
    weight: 0,
    ttlDays: NEUTRAL_TTL_DAYS,
  },
  /*
    2026-10-15 加下面两条：登记与断言的失败原先只有容器 stdout 里一行 console.error，
    三套日志表均无记录，用户报「绑定失败」时无法从任何界面看出原因。

    注意：权重取 15，与 auth.loginFailed 同档。主要成因是平台差异与用户操作，不是攻击
    —— 2026-10-14 的线上事故里 Safari 与 iCloud 钥匙串的每次登记都会落一条。低权重
    的价值在于重复叠加与 metadata 里的原始原因，而不是单次扣分。
  */
  {
    id: "identity.passkeyRegistrationFailed",
    label: "Passkey 登记失败",
    description:
      "登记仪式在挑战、校验或现场确认任一步失败。用户在界面上只看到一句不细分的提示，失败原因只在事件的 metadata 里。",
    kind: "negative",
    weight: 15,
    ttlDays: NEGATIVE_TTL_DAYS,
  },
  {
    id: "identity.passkeyAssertionFailed",
    label: "Passkey 断言失败",
    description:
      "登录或升级确认时的断言未通过。用于识别「密码已泄露、正尝试第二因素」的情形，与 totpFailed 同档。",
    kind: "negative",
    weight: 15,
    ttlDays: NEGATIVE_TTL_DAYS,
  },
  {
    id: "identity.passkeyRemoved",
    label: "移除 Passkey",
    description: "用户删掉了一条 WebAuthn 凭据。与 totpDisabled 同理，值得留意。",
    kind: "neutral",
    weight: 0,
    ttlDays: NEUTRAL_TTL_DAYS,
  },
  {
    id: "identity.passkeyRenamed",
    label: "重命名 Passkey",
    description: "用户改了一条凭据的名字。不改动任何凭据本身，只改标签。",
    kind: "neutral",
    weight: 0,
    ttlDays: NEUTRAL_TTL_DAYS,
  },
  {
    id: "identity.recoveryCodesRegenerated",
    label: "重新生成恢复码",
    description:
      "用户作废了旧的恢复码并重新生成一批。旧码立即失效，因此这也是一条「谁在操作该账号」的信号。",
    kind: "neutral",
    weight: 0,
    ttlDays: NEUTRAL_TTL_DAYS,
  },
  {
    id: "identity.recoveryCodeUsed",
    label: "使用恢复码",
    description:
      "以恢复码通过了第二因素。正常情形下一年也用不到一次：出现该记录意味着用户的验证器已丢失，也可能意味着恢复码已落入他人之手。",
    kind: "neutral",
    weight: 0,
    ttlDays: NEUTRAL_TTL_DAYS,
  },
  {
    id: "identity.challengeReplayed",
    label: "WebAuthn 挑战被重放",
    description:
      "一个已经消费过的 WebAuthn 挑战又被提交了一次。合法的浏览器不会这么做。挑战一次性，用过即废。",
    kind: "negative",
    /**
     * 80 分，与授权码重放同档。理由一样：出现第二次只有两种可能 ——
     * 客户端实现坏了，或者有人在抢在我们前面用同一个挑战。后者就是账户接管。
     */
    weight: 80,
    ttlDays: NEGATIVE_TTL_DAYS,
  },

  /*
    ══════════════════════════════════════════════════════════════════════════
      管理员在后台用户管理里动作 —— 桃子 2026-09-12 加的
    ══════════════════════════════════════════════════════════════════════════

    ── 为什么它们几乎全是 neutral / 0 分 ───────────────────────────────────
    风险评分回答的是「**这个请求像不像攻击**」。而这些动作全都发生在
    **已登录的后台会话**里，做的人是站长自己 —— 分数在这里保护不了什么，
    它保护的东西（登录、验证、发帖）一条都不在这条路径上。

    它们存在的意义是**审计**：事后能说清「是谁、在什么时候、动了哪个账号」。
    而这一段里的动作有一半 —— 改口令、清第二因素 —— **正是账号被接管的样子**，
    所以「是管理员做的」这个事实本身必须留在库里。

    ⚠️ 出于这个理由，它们的 `ttlDays` 用中性档。**审计价值与留存期是两件事**，
    而这一档是全项目统一的保留策略；真要单独给审计类事件更长的留存，
    那应该是一次全局的调整，不是在这里给五条事件各写一个数字。
  */
  {
    id: "user.createdByAdmin",
    label: "管理员建号",
    description: "管理员在后台新建了一个账号。",
    kind: "neutral",
    weight: 0,
    ttlDays: NEUTRAL_TTL_DAYS,
  },
  {
    id: "user.profileUpdatedByAdmin",
    label: "管理员改了用户资料",
    description:
      "管理员改了某人的昵称、邮箱或角色。角色变更需注意：把一个人提成管理员，与给他一个后台账号是同义的。",
    kind: "neutral",
    weight: 0,
    ttlDays: NEUTRAL_TTL_DAYS,
  },
  {
    id: "user.usernameChanged",
    label: "用户改了 iCerya ID",
    description:
      "某人自己改了自己的 iCerya ID。它同时是登录凭据，所以旧的那个从此登不进来，而用户会先怀疑是自己的密码坏了。",
    kind: "neutral",
    weight: 0,
    ttlDays: NEUTRAL_TTL_DAYS,
  },
  {
    id: "user.usernameChangedByAdmin",
    label: "管理员改了 iCerya ID",
    description:
      "管理员替某人改了 iCerya ID（注册时打错一个字母的出口）。这条路径不受 12 个月的限制，所以留痕比本人那条更要紧。",
    kind: "neutral",
    weight: 0,
    ttlDays: NEUTRAL_TTL_DAYS,
  },
  {
    id: "user.passwordResetBySelf",
    label: "用户自己设了新口令",
    description:
      "某人自己设了新口令（改密码，或走完找回密码那条链路）。事件里没有口令本身，永远不要往这里加。",
    kind: "neutral",
    weight: 0,
    ttlDays: NEUTRAL_TTL_DAYS,
  },
  {
    id: "user.passwordResetByAdmin",
    label: "管理员重置了用户密码",
    description:
      "管理员给某人设了一个新口令。事件里只有谁改了谁，没有口令本身。永远不要往这里加。",
    kind: "neutral",
    weight: 0,
    ttlDays: NEUTRAL_TTL_DAYS,
  },
  {
    id: "identity.passkeysClearedByAdmin",
    label: "管理员清除了 Passkey",
    description:
      "管理员把某人名下的 Passkey 全部删掉了。丢设备的用户靠这一下重回站里。但它同时也是一次安全性降级，所以留痕。",
    kind: "neutral",
    weight: 0,
    ttlDays: NEUTRAL_TTL_DAYS,
  },
  {
    id: "identity.secondFactorClearedByAdmin",
    label: "管理员清除了双重验证",
    description:
      "管理员关掉了某人的双重验证（连同恢复码）。这是死循环的出口，也是账号被接管之后最先会被做掉的东西之一。出现它就该有一条对应的解释。",
    kind: "neutral",
    weight: 0,
    ttlDays: NEUTRAL_TTL_DAYS,
  },
  {
    id: "app.installed",
    label: "安装第三方 App",
    description: "管理器同步新的 App 注册。",
    kind: "neutral",
    weight: 0,
    ttlDays: NEUTRAL_TTL_DAYS,
  },
  {
    id: "app.manager_disconnected",
    label: "断开 App 管理器",
    description: "管理员已断开配对。",
    kind: "neutral",
    weight: 0,
    ttlDays: NEUTRAL_TTL_DAYS,
  },
  {
    id: "app.authorized",
    label: "授权第三方 App",
    description: "第三方 App 获准使用已批准的权限。",
    kind: "neutral",
    weight: 0,
    ttlDays: NEUTRAL_TTL_DAYS,
  },
  {
    id: "app.suspended",
    label: "暂停第三方 App",
    description: "第三方 App 进入暂停状态。",
    kind: "neutral",
    weight: 0,
    ttlDays: NEUTRAL_TTL_DAYS,
  },
  {
    id: "app.revoked",
    label: "吊销第三方 App",
    description: "第三方 App 的授权已被吊销。",
    kind: "neutral",
    weight: 0,
    ttlDays: NEUTRAL_TTL_DAYS,
  },
  {
    id: "app.signature_failed",
    label: "App 请求验签失败",
    description: "请求未通过 App 签名校验。",
    kind: "neutral",
    weight: 0,
    ttlDays: NEUTRAL_TTL_DAYS,
  },
  {
    id: "app.domain_mismatch",
    label: "App 信任域不匹配",
    description: "当前站点域名不在 App 的允许范围内。",
    kind: "neutral",
    weight: 0,
    ttlDays: NEUTRAL_TTL_DAYS,
  },
  {
    id: "app.ipc_denied",
    label: "App 通信请求被拒",
    description: "请求未通过跨 App 通信授权校验。",
    kind: "neutral",
    weight: 0,
    ttlDays: NEUTRAL_TTL_DAYS,
  },
] as const satisfies readonly EventTypeDef[];

/* -------------------------------------------------------------------------- */
/* 派生                                                                        */
/* -------------------------------------------------------------------------- */

/** 注册表里的某一条（保留字面量 `id`）。 */
export type EventType = (typeof EVENT_TYPES)[number];
export type EventTypeId = EventType["id"];

/**
 * 事件的三个大类，供后台日志按大类筛选。
 *
 * 与 `EventKind` 是同一个联合类型 —— 单独导出一个名字只是为了让数据库那一列的注释
 * 能指向一个有意义的东西。
 */
export const EVENT_KINDS = ["negative", "neutral", "positive"] as const;

/*
  元组要显式标注：`EVENT_TYPES.map((event) => [event.id, event])` 推出来的是
  `(string | EventType)[][]`，而不是 `[string, EventType][]` —— `Map` 的构造签名
  会因此匹配不上，报一个不容易看出原因的错。
*/
const EVENT_TYPE_BY_ID: ReadonlyMap<string, EventTypeDef> = new Map(
  EVENT_TYPES.map((event): [string, EventTypeDef] => [event.id, event]),
);

/**
 * 认不出的类型返回 `null`。
 *
 * 这里**不兜底到一个默认类型**：日志表里出现一条类型不明的行，比少一条行糟糕得多 ——
 * 它会带着一个不是它原本权重去参与评分。所以 `recordEvent` 拒绝写入，而不是猜。
 */
export function eventTypeById(raw: unknown): EventTypeDef | null {
  if (typeof raw !== "string") return null;
  return EVENT_TYPE_BY_ID.get(raw) ?? null;
}

/** 这一条事件扣多少分。中性事件是 0。 */
export function eventWeight(id: unknown): number {
  return eventTypeById(id)?.weight ?? 0;
}

/** 这一条事件的半衰期（天）。没写 `halfLifeDays` 就用默认值。 */
export function eventHalfLifeDays(id: unknown): number {
  return eventTypeById(id)?.halfLifeDays ?? DEFAULT_HALF_LIFE_DAYS;
}

/** 这一条事件该保留多少天。`recordEvent` 用它算 `expiresAt`。 */
export function eventTtlDays(id: unknown): number {
  return eventTypeById(id)?.ttlDays ?? NEUTRAL_TTL_DAYS;
}

/**
 * 最长的那条半衰期 × 10，作为评分查询的时间窗口。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么需要这个窗口，以及为什么是 10 倍
 * ══════════════════════════════════════════════════════════════════════════
 * 分数是**每次查询现算的**（不存分数，见 `scoring.ts`）。不设窗口的话，每次判定都要
 * 扫这个特征的全部历史事件 —— 表一大就废了。
 *
 * 而超过 10 个半衰期的贡献小于原值的 1/1024：一条 60 分的事件在 140 天后只剩 0.06 分，
 * 对整数分的影响可以忽略。所以窗口之外的事件**算不算都一样**，那就干脆不算，
 * 换来一次有界的索引扫描。
 *
 * 这个值随注册表变化 —— 加一条半衰期特别长的事件，窗口自动跟着变长。
 */
export function scoreQueryWindowDays(): number {
  /*
    先放宽成 `EventTypeDef` 再遍历。

    `EVENT_TYPES` 自身的类型是那些字面量对象的联合，而**没有一条写了
    `halfLifeDays`** —— 直接在上面取 `.halfLifeDays` 会报「联合类型上没有这个属性」。
    而 `eventTypeById()` 那类查找函数拿到的已经是放宽后的类型，所以它们不受影响。
  */
  const definitions: readonly EventTypeDef[] = EVENT_TYPES;

  const longest = definitions.reduce(
    (max, event) => Math.max(max, event.halfLifeDays ?? DEFAULT_HALF_LIFE_DAYS),
    0,
  );

  return longest * 10;
}
