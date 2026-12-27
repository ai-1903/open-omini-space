/**
 * 注册域 —— 「这些东西是谁注册的」，以及**谁能读到它**。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  这一份补的是 `EXPOSURES` 里那三档一直没有实现的口径
 * ══════════════════════════════════════════════════════════════════════════
 *
 * `registry.ts` 里 `EXPOSURES` 的四档含义早就写清楚了：
 *
 *     system    —— 系统域与该设置自己的域可读
 *     private   —— 只有拥有它的那个域可读
 *     protected —— 任何后台域可读，但绝不下发到浏览器
 *     public    —— 谁都能读，而且是唯一会进客户端产物的
 *
 * ⚠️ **但在此文件之前，只有 `public` 真的被执行**（`services/settings.ts` 里
 * 那四处的过滤），另外三档只是注释和界面文案。任何代码只要直接调
 * `getSetting(key)` 就能拿到 `system` 档的值 —— 也就是说那三档**写着没实现**。
 *
 * 站主 2026-09-12 要把缓冲天数做成一个 `system` 暴露域的可配置项，并要求
 * 「只有验证请求方为对应的暴露域，才能允许传出值」。这一份就是那句话的实现。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 它**不是**一道安全边界，别把它当边界用
 * ══════════════════════════════════════════════════════════════════════════
 *
 * 本站是一个进程。所谓「请求方」在这里就是**调用这段代码的那个模块**，而模块
 * 之间没有沙箱 —— 任何模块都能声明自己是任意一个域。所以下面那个
 * `RegisteredDomain` 参数是一次**声明**，不是一次**证明**。
 *
 * 那它有什么用？两条，都是真的：
 *
 *   1. **它让「谁在读这个值」这件事在代码里可见、可 grep、可复查。**
 *      今天 `getSettingValue("system.unifiedId.bindingGraceDays", 30)` 和
 *      `getSettingValue("site.title", "")` 长得一模一样，读的人分不出前者
 *      是不是越权。带域的调用一眼能看出「这里在跨域取值」。
 *
 *   2. **越权读会拿到兜底值，而不是那个值。** 见
 *      `services/settings.ts` 的 `getDomainSettingValue` —— 它在那里选择
 *      「不抛错、返回默认」，理由写在那个函数上（配置问题不该让整条路径挂掉）。
 *
 * 真正的保护来自别处，而且已经在生效：这些值**从不进入客户端产物**
 * （只有 `public` 会），也不经过任何面向浏览器的读取路径。
 *
 * 将来身份中心真的拆成独立部署时，这个参数就是现成的接入点 —— 那时候它才
 * 第一次变成真的边界（请求方变成另一个进程，域由凭据证明）。现在写成这个
 * 形状，是为了那一天不用重构调用方。
 */

/**
 * 已登记的域。
 *
 * ⚠️ **加一个域是一次刻意的动作**，不是随手写个字符串。名字进这张表意味着
 * 有人为它负责 —— 尤其是当一个设置的暴露域写成它的时候（写了它、却不在表里，
 * 那个值就没人读得到，而不会有任何报错）。
 *
 * 反向域名（`com.icerya`）是推荐的写法，但对**本站自己**的域来说，短名字更
 * 好读，而且这些域本来就不打算给外部注册。
 */
export const REGISTERED_DOMAINS = [
  /** 系统自身：构建期注入的值、`.env`、内部开关（看板式的配置项都在这里）。 */
  "system",
  /** 站点本身 —— 主站那半，也就是「个人空间」。 */
  "site",
  /** 统一身份中心。 */
  "identity",
  /** 安全校验线：人机验证、风险评分、行为日志。 */
  "security",
] as const;

export type RegisteredDomain = (typeof REGISTERED_DOMAINS)[number];

export function isRegisteredDomain(value: string): value is RegisteredDomain {
  return (REGISTERED_DOMAINS as readonly string[]).includes(value);
}

/**
 * 可以读任何后台值的域 —— 对应 `protected` 那一档。
 *
 * ⚠️ 它是一个**具体的短名单**，而不是「除了 site 都算」。写成后者的话，
 * 将来加一个域时会**自动**获得读全部后台值的能力 —— 一次为了别的事做的
 * 登记，顺带扩了权，而没有人会注意到。
 */
const BACKEND_DOMAINS: readonly RegisteredDomain[] = ["system", "identity"];

export function isBackendDomain(domain: RegisteredDomain): boolean {
  return BACKEND_DOMAINS.includes(domain);
}

/**
 * 按暴露域判定：`requester` 能不能读这一条。
 *
 * 判据表就是 `EXPOSURES` 那段注释，逐条落下来：
 *
 * | exposure    | 谁能读                                                   |
 * |-------------|----------------------------------------------------------|
 * | `public`    | 谁都能读                                                  |
 * | `protected` | 后台域（`BACKEND_DOMAINS`）                               |
 * | `system`    | 系统域，**以及拥有这条设置的那个域**                       |
 * | `private`   | 只有拥有这条设置的那个域                                   |
 *
 * ⚠️ `system` 那一档里「以及拥有它的域」不是补丁：`system.env.SYSTEM_KEY`
 * 这类值的 `domain` 就是 `system`，两者重合；但将来若有个 `identity` 域注册的
 * 值把暴露域写成 `system`（意思是「系统级、但归我」），那条规则让它仍然读得到
 * 自己的东西 —— 否则它会**注册完就读不回来**，而那是个很难想到的坑。
 *
 * ⚠️ 不认识的暴露域**一律拒绝**（返回 `false`）。这一档是防御性的：库里可能有
 * 历史行，或者有人手工往那一列塞了东西。默认放行会让「认不出的值」变成后门；
 * 默认拒绝只会让一个值读不到，而读不到会立刻被发现。
 */
export function canReadByExposure(
  exposure: string,
  /** 拥有这条设置的那个域（`site_settings.domain` 那一列）。 */
  ownerDomain: string,
  requester: RegisteredDomain,
): boolean {
  switch (exposure) {
    case "public":
      return true;
    case "protected":
      return isBackendDomain(requester);
    case "system":
      return requester === "system" || requester === ownerDomain;
    case "private":
      return requester === ownerDomain;
    default:
      return false;
  }
}
