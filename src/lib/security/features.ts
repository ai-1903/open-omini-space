/**
 * 受保护功能的注册表。
 *
 * 纯数据，零依赖。它回答的是「哪些入口可以被验证挡住」，以及每个入口的两项配置：
 *
 *   - 它自己的**功能开关**（`security.feature.*`）—— 站主点名要验证的入口
 *   - 它的**风险阈值**（`security.threshold.*`）—— 分数低于多少就**无条件**强制验证
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  加一个受保护入口 = 在这里加一条 + 在 action 里调一次 helper
 * ══════════════════════════════════════════════════════════════════════════
 * 设置界面的开关与阈值输入框由这张表**循环生成**，所以第 6 步（设置层）不需要为
 * 新入口再改一次。真正要写的只有 action 里那一行 —— 而那是不能靠数据表达的。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  两个开关是「或」的关系，不是「与」
 * ══════════════════════════════════════════════════════════════════════════
 * 只要满足任意一条就要求验证：
 *
 *   1. 这个入口的功能开关开着（站主点名要挡）
 *   2. 这个访客的风险分**低于**这个入口的阈值（这个人已经在被盯着了）
 *
 * 第二条独立于第一条，所以站主就算把功能开关全关掉，「风险评分」仍然能靠阈值
 * 把已知的坏人挡在门外。反过来，风险评分总开关关着时，第二条不生效，行为完全由
 * 功能开关决定 —— 两者互不干扰。
 *
 * 本模块不能 import zod、React、`server-only` 或任何组件。
 */

/* -------------------------------------------------------------------------- */
/* 阈值                                                                        */
/* -------------------------------------------------------------------------- */

/**
 * 风险分的取值范围，与 `scoring.ts` 保持一致。
 *
 * 阈值那一列在设置里是 number 控件，这两项是它的 `min`/`max`。写在注册表旁边而不是
 * 散在设置定义里，是因为「阈值的合法范围」属于阈值这个概念本身。
 */
export const MIN_RISK_THRESHOLD = 0;
export const MAX_RISK_THRESHOLD = 1000;

/* -------------------------------------------------------------------------- */
/* 目录                                                                        */
/* -------------------------------------------------------------------------- */

export const PROTECTED_FEATURES = [
  {
    id: "comment.create",
    label: "发表评论",
    description: "匿名与登录用户提交评论时。",
    enabledSetting: "security.feature.comments",
    thresholdSetting: "security.threshold.comments",
    /**
     * 200 分。
     *
     * 评论是最容易被滥用的入口（匿名可发、量大、直接显示），所以阈值取得比登录低 ——
     * 门槛低意味着**更容易被挡住**。
     */
    thresholdFallback: 200,
  },
  {
    id: "moment.comment",
    label: "评论瞬息",
    description: "在瞬息下留言时。",
    enabledSetting: "security.feature.momentComments",
    thresholdSetting: "security.threshold.momentComments",
    /**
     * 200 分，与文章评论同档 —— 它们面对的是同一类滥用（匿名可发、量大、直接显示）。
     *
     * ── 为什么不直接复用 `comment.create` ────────────────────────────────────
     * 那本来是最省事的做法，也是**可以接受**的：两者的风险画像几乎一样。分成两条是
     * 为了留住两件事：
     *
     *   1. **可以分开调。** 瞬息更接近「随手聊两句」，站主完全可能想把它的验证关掉、
     *      只留文章评论那道；反之也一样。合成一条之后这个选择就没了。
     *   2. **行为日志里分得开。** 事件行上带 `feature`，合成一条的话「这个人在刷文章
     *      评论还是在刷瞬息」就看不出来了 —— 而这两个入口的处置方式可能不同。
     *
     * 代价是后台多一行开关。**如果站主觉得多，把这一条删掉、让瞬息评论走
     * `comment.create` 就行** —— 删一条比事后从一个合并的开关里拆出两条容易。
     */
    thresholdFallback: 200,
  },
  {
    id: "auth.register",
    label: "注册",
    description: "创建新账号时。",
    enabledSetting: "security.feature.registration",
    thresholdSetting: "security.threshold.registration",
    /**
     * 220 分。比评论高一点：注册是一次性的，误伤一个真人来注册的代价，
     * 小于放进来一批机器账号。
     */
    thresholdFallback: 220,
  },
  {
    id: "auth.login",
    label: "登录",
    description: "登录现有账号时。",
    enabledSetting: "security.feature.login",
    thresholdSetting: "security.threshold.login",
    /**
     * 180 分，四档里最低的。
     *
     * 登录是**已有用户**的入口，而一个忘了密码、连试几次的人会把自己打到这附近。
     * 阈值取得低，是为了让「被挡住」只发生在确实很像撞库的情形上。
     */
    thresholdFallback: 180,
  },
  {
    id: "auth.passwordReset",
    label: "找回密码",
    description: "未登录时申请重置口令，以及用那枚令牌提交新口令时。",
    enabledSetting: "security.feature.passwordReset",
    thresholdSetting: "security.threshold.passwordReset",
    /*
      与登录同档（180）。

      两者是同一类入口：都不需要会话，都靠一个用户本来就有的东西（口令或邮箱）
      来认人。而这一条比登录更容易被滥用 —— 它会**发信**，而收信人可能是完全
      无关的第三方。阈值定得比登录高会让「忘了密码的普通用户」被挡住，而定得低
      的代价只是发信那条路稍微慢一点，那一边另有按邮箱计的冷却与每日上限。
    */
    thresholdFallback: 180,
  },
  {
    id: "auth.adminLogin",
    label: "后台登录",
    description: "进入管理后台时。",
    enabledSetting: "security.feature.adminLogin",
    thresholdSetting: "security.threshold.adminLogin",
    /**
     * 260 分，四档里最高的。
     *
     * 后台是破坏力最大的入口，所以这里宁可误伤 —— 一个规规矩矩的站主只是在登录
     * 时多点一下，而一次得手的撞库是整站。注意它**高于基线 300 并不多**：阈值高于
     * 300 的话，任何人都永远不会被挡（分数从 300 起，只会因异常下降）。
     */
    thresholdFallback: 260,
  },
] as const;

/* -------------------------------------------------------------------------- */
/* 派生                                                                        */
/* -------------------------------------------------------------------------- */

export type ProtectedFeature = (typeof PROTECTED_FEATURES)[number];
export type ProtectedFeatureId = ProtectedFeature["id"];

const PROTECTED_FEATURE_BY_ID: ReadonlyMap<string, ProtectedFeature> = new Map(
  PROTECTED_FEATURES.map(
    (feature): [string, ProtectedFeature] => [feature.id, feature],
  ),
);

/**
 * 认不出的 id 返回 `null`。
 *
 * 与 `providerById` 同一条理由：不存在「保守的那个功能」，把认不出的 id 当成评论
 * 会让一个被删掉的入口继续受验证影响。
 */
export function protectedFeatureById(raw: unknown): ProtectedFeature | null {
  if (typeof raw !== "string") return null;
  return PROTECTED_FEATURE_BY_ID.get(raw) ?? null;
}

/**
 * 一个阈值从设置里读出来之后的收敛。
 *
 * ── 为什么不是简单的 `Number(raw)` ──────────────────────────────────────
 * 那个值来自 JSONB，可能是旧版本写的、被手工改坏的，或者根本不是数字。而阈值跑偏的
 * 后果是**静默的**：设成 `0` 会让所有人永远被挡，设成 `1000` 会让所有人永远不被挡，
 * 而界面上那个数字看起来都「是个数」。
 *
 * 认不出或者越界时兜回**这一条自己的出厂值**，而不是兜到一个统一的数 —— 四个入口
 * 的出厂值本来就不同（180 到 260），用一个公共兜底会把它们的差别抹掉。
 */
export function riskThresholdValue(
  raw: unknown,
  feature: ProtectedFeature,
): number {
  if (typeof raw !== "number" || !Number.isFinite(raw)) {
    return feature.thresholdFallback;
  }

  if (raw < MIN_RISK_THRESHOLD || raw > MAX_RISK_THRESHOLD) {
    return feature.thresholdFallback;
  }

  return raw;
}
