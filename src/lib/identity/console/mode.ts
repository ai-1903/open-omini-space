import "server-only";

import { getDescriptor } from "@/lib/settings/registry";
import { valueSchemaFor } from "@/lib/settings/schema";
import { recordEvent } from "@/lib/services/security-events";
import { getSettingValue, upsertSetting } from "@/lib/services/settings";

import { getFederation } from "../federation";
import {
  MODE_ENABLED_KEY,
  MODE_INLINE_LOGIN_KEY,
  MODE_ROLE_KEY,
  type IdentityMode as IdentityModeBase,
  type IdentityRole,
} from "../mode";
import { provisionSelfHosting } from "../self-hosting";
import { revokeAllSiteSessions } from "@/lib/auth/session";
import { IdentityConsoleError } from "./shared";

/*
  统一身份中心的「运行模式」：关闭 / 主站 / 从站 —— **后台这一侧**。

  ══════════════════════════════════════════════════════════════════════════
  ⚠️ 这个文件与 `lib/identity/mode.ts` 分工，别合并
  ══════════════════════════════════════════════════════════════════════════
  它读同样的两个键，但读的是**不同的那一份值**：

  | | 读哪一份 | 用途 |
  |---|---|---|
  | `lib/identity/mode.ts` | **已发布版本** | 对外的判定：那七条端点通不通 |
  | 这里 | **工作副本** | 后台的显示与写入：站主此刻看到、并即将保存的那一份 |

  键名与两个类型都从那边 import —— 同一个键字符串在这个仓库里**只能有一个定义**，
  否则两处迟早会不一样，而症状是「后台说开着、端点却是 404」。

  ── 这个文件做三件事（顺序有意义）─────────────────────────────────────
  1. 写两项设置；
  2. 记 `identity.modeChanged` 审计事件 —— 站主要求「它会改变全站登录方式，必须留痕」；
  3. **开启主站时把自调用三件套建起来**（产品 + 应用 + interkey）。

  📌 2026-09-12 更新：这个文件原来开头写着「模式开关今天几乎没有任何代码按它分流
  ……关着模式，`/authorize` 照样发授权码」。**那句话已经不作数了** ——
  `lib/identity/mode.ts` 落地之后，那七条对外地址真的按模式开了关。
  这一页的分流事实以那个文件为准。
 */

export type { IdentityRole };

/**
 * 后台看到的模式 —— 比运行时那份多一个 `spokeIssuer`。
 *
 * 多出来的那一项**不是模式设置的一部分**：它取自 `identity_interkeys` 的 `outbound` 行。
 * 放在这里只是为了让运行模式页能说一句「你选了从站，但远端还没连」——
 * 那是后台才需要的信息，对外判定用不着。
 */
export type IdentityMode = IdentityModeBase & {
  spokeIssuer: string | null;
};

/**
 * 现在是什么模式。
 *
 * ⚠️ 读的是**工作副本**（`getSettingValue`，不是 `…Committed…`）：这是后台的**写入
 * 路径**，站主此刻看到的就应该是他刚存的那一份。与 `binding.ts` 里那些
 * `getCommittedSettingValue` 的分界，正是 `services/settings.ts` 那段注释写的
 * 「前台与对外的判定用已发布版本，后台与写入路径用工作副本」。
 */
export async function getIdentityMode(): Promise<IdentityMode> {
  const [enabled, role, inlineLogin, federation] = await Promise.all([
    getSettingValue<boolean>(MODE_ENABLED_KEY, false),
    getSettingValue<string>(MODE_ROLE_KEY, "hub"),
    getSettingValue<boolean>(MODE_INLINE_LOGIN_KEY, false),
    getFederation(),
  ]);

  return {
    enabled,
    // 认不出的取值退回 "hub"，与 `overview.ts` 同一条判据：契约里这个字段是二选一，
    // 一个手改坏的值不该原样带到界面上去。
    role: role === "spoke" ? "spoke" : "hub",
    inlineLogin,
    spokeIssuer: federation?.issuer ?? null,
  };
}

/**
 * 切换模式。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 它不是**一个事务**，而契约（`console-service-api.md` §13）写的是「一个事务里」
 * ══════════════════════════════════════════════════════════════════════════
 * 做不到，原因在现有代码的形状上，不在这一层偷懒：
 *
 *   - `upsertSetting()` 每次开自己的连接、**只写一行**，没有批量形态；
 *   - `recordEvent()` 自己内部有一个事务（碰主体 + 写事件）；
 *   - `provisionSelfHosting()` 自己内部有一个事务。
 *
 * 三者都吃全局 `db`。要合成一个事务得让它们都接受一个 `tx` 参数 —— 那是设置系统与
 * 安全事件两条线的公共接口，不是这一页能顺手改的。项目里连 `saveSettingsAction`
 * 自己也是逐条写、**有意不做事务**（「一个字段出错不影响别的字段」）。
 *
 * ── 那靠什么保证不出坏状态 ──────────────────────────────────────────────
 * **靠顺序**，让每一步失败时留下的中间态都是「可重试且无害」的：
 *
 *   1. 先跑 `provisionSelfHosting()`（只在开启主站时）。它**幂等**，而且它的失败会
 *      在这里直接中止 —— **设置一个字都不写**，模式停在原处。
 *   2. 再写两项设置。
 *   3. 最后记审计事件。
 *
 * 于是最坏的两条路是：
 *
 *   - 第 1 步成功、第 2 步失败 → 三件套建好了但模式还是关的。**无害**：
 *     再点一次就补齐（第 1 步幂等），而仪表盘那条「主站开着但三件套不齐」的告警
 *     也管不着它（模式压根没开）。
 *   - 第 2 步成功、第 3 步失败 → 模式改了但没留痕。这是三条里唯一不理想的，
 *     而它需要「两次 upsert 都成功、紧接着一次 insert 失败」。**审计事件在最后**
 *     是有意的：事件里记的是「从什么变成什么」，那要等设置真的写进去了才成立。
 *
 * 比「先记事件再写」好：那样会在写失败时留下一条**描述了一件没发生的事**的审计记录，
 * 而审计记录的价值全在它可信。
 *
 * ── 它幂等 ──────────────────────────────────────────────────────────────
 * 值没变时不写设置、不记事件，但**仍然会去补齐三件套** —— 那正是「做到一半」
 * 的手工修复入口（仪表盘会告警，密钥管理页也有一个同名按钮）。
 */
export async function setIdentityMode(input: {
  enabled: boolean;
  role: IdentityRole;
  /**
   * 站内那个登录窗本身就是身份中心的表单。
   *
   * ⚠️ **它与上面两项是两种性质的东西，所以在这一层分开处理。**
   * 关闭 / 主站 / 从站会改变全站的登录方式（要建三件套、要作废会话、要留痕），
   * 而这一项只是「同一个登录动作长什么样」—— 它不建任何东西、也用不着把谁踢下线。
   * 所以它进 `changed` 的判据，但**不进** `revokeAllSiteSessions()` 那个守卫
   * （那一处的注释里写明了为什么）。
   */
  inlineLogin: boolean;
  /**
   * 开启主站时要建自调用三件套，需要站点名与本站对外地址。
   *
   * **由调用方解析**（`actions/identity-console.ts` 里那两个来自请求头），不在这里
   * 调 `currentIssuer()`：那个函数走 `headers()`，只在请求上下文里可用，探针与脚本
   * 调不动它。`provisionSelfHosting()` 从一开始就是同样的形状（它收 `issuer` 参数），
   * 这一层跟着它走。
   */
  self?: { siteName: string; issuer: string };
}): Promise<IdentityMode> {
  const { enabled, role, inlineLogin } = input;

  if (
    typeof enabled !== "boolean" ||
    typeof inlineLogin !== "boolean" ||
    (role !== "hub" && role !== "spoke")
  ) {
    throw new IdentityConsoleError(
      "invalid_input",
      `模式取值不合法：enabled=${String(enabled)} role=${String(role)} inlineLogin=${String(inlineLogin)}。`,
    );
  }

  const previous = await getIdentityMode();

  /*
    两个「变了」分开算，因为它们的后果不一样（见下面那一节）。
    `changed` 是「有没有任何一项变了」，只用来决定「要不要写库、要不要留痕」。
  */
  const modeChanged = previous.enabled !== enabled || previous.role !== role;
  const inlineChanged = previous.inlineLogin !== inlineLogin;
  const changed = modeChanged || inlineChanged;

  /*
    ① 开启主站 → 先把自调用三件套建起来（幂等）。

    **放在写设置之前**，理由见函数头那段「靠顺序」：这一步失败时模式必须还没变，
    否则站长会得到一个「显示为主站、实际半成品」的状态。
  */
  if (enabled && role === "hub") {
    if (!input.self) {
      throw new IdentityConsoleError(
        "invalid_input",
        "开启主站需要站点名与本站对外地址。",
      );
    }

    await provisionSelfHosting({
      siteName: input.self.siteName,
      issuer: input.self.issuer,
    });
  }

  // 值没变：三件套已经补过了，到此为止 —— 不写设置、不记事件。
  if (!changed) return await getIdentityMode();

  /*
    ② 写两项设置。

    元数据（分类 / 说明 / 暴露域）**照注册表带过去**，与 `saveSettingsAction` 自己
    那条路径保持一致。不这么办的话，同一条设置在两条写入路径下会有两套元数据，
    而列表按分类分组、按暴露域判定时就会看出差别。

    值走 `valueSchemaFor()` 校验 —— 用的是**值**那一套（`z.boolean()` / `z.enum`），
    不是表单那一套（收字符串的）。这一层收到的是真的布尔与真的字面量。
  */
  const writes: ReadonlyArray<[string, unknown]> = [
    [MODE_ENABLED_KEY, enabled],
    [MODE_ROLE_KEY, role],
    [MODE_INLINE_LOGIN_KEY, inlineLogin],
  ];

  for (const [key, value] of writes) {
    const descriptor = getDescriptor(key);

    /*
      注册表里没有这一项就直接抛。

      它是「这一层的契约被上游改掉了」的信号，而不是用户输入错误 —— 用默认值兜过去
      的话，模式会**静默地存不进任何地方**，而界面上一切正常。
    */
    if (!descriptor) {
      throw new IdentityConsoleError(
        "invalid_input",
        `设置注册表里没有 "${key}"。模式开关无处可写。`,
      );
    }

    const parsed = valueSchemaFor(descriptor).safeParse(value);

    if (!parsed.success) {
      throw new IdentityConsoleError(
        "invalid_input",
        `「${descriptor.label}」的值不合法。`,
      );
    }

    const result = await upsertSetting({
      key,
      value: parsed.data,
      category: descriptor.group,
      description: descriptor.description,
      exposure: descriptor.exposure,
    });

    if (!result.ok) {
      throw new IdentityConsoleError("invalid_input", result.message);
    }
  }

  /*
    ③ 作废**全部前台会话** —— 站主 2026-09-13 定。

    ⚠️ **只在真的改了的时候踢，而且要开着才踢。**

    守卫是 `changed && enabled`，两条都不能少：
      · 少了 `changed` —— 上面那个「值没变也继续往下走」的分支是为了补齐
        三件套（站长每次打开那一页保存一下都会走到），在那儿踢人等于
        **每保存一次就把全站踢下线一次**。
      · 少了 `enabled` —— 关掉这个功能也踢一遍，那是没道理的：关掉之后
        没有任何与身份中心有关的东西要让人看见。

    踢的是 `site` scope，后台那一条不动 —— 理由写在
    `revokeAllSiteSessions()` 自己的注释里（关掉这个开关的地方就在后台）。

    这一步**不单独记审计事件**：④ 那条已经记了「模式从什么变成了什么」，
    而踢人只是这次变更的一个后果。多一条「踢了 N 个会话」的信息价值不大，
    却要在事件注册表里多占一格。

    ⚠️ **守卫是 `modeChanged && enabled`，不是 `changed && enabled`。**
    只调那个「登录窗即身份表单」开关时不该把全站踢下线：登录**方式**没变，
    变的只是那个窗子长什么样，而已经在会话里的人一个都不受影响。
    用 `changed` 的话，站长点一下那个开关就等于把全站踢了一次 ——
    而这一页的保存按钮是**两项一起提交**的（见 `identity-mode.tsx`）。
  */
  if (modeChanged && enabled) {
    await revokeAllSiteSessions();
  }

  /*
    ④ 记审计事件。

    ⚠️ 事件类型必须在 `lib/security/event-types.ts` 的 `EVENT_TYPES` 里 ——
    不在的话 `recordEvent()` **不抛异常，只打一条 warn 然后返回 false**。
    所以这里不「检查返回值」，而是**由探针钉住这条事件真的落了库**：
    一个悄悄不记的审计事件，在界面上与一个记了的事件长得一模一样。
  */
  await recordEvent({
    type: "identity.modeChanged",
    metadata: {
      /*
        `inlineLogin` 一起记。它虽然不改登录方式，但它决定**访客看到的那个窗子
        是谁的** —— 一次「什么时候起首页的登录框变成 iCe ID 的样子」的追问，
        答案只可能在这条记录里（前台没有别的痕迹）。
      */
      from: {
        enabled: previous.enabled,
        role: previous.role,
        inlineLogin: previous.inlineLogin,
      },
      to: { enabled, role, inlineLogin },
    },
  });

  return await getIdentityMode();
}
