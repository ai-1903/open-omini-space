import "server-only";

import { decideSsoEntry, type SsoEntry } from "@/lib/sso-entry";

import { getFederation } from "./federation";
import { committedIdentityMode } from "./mode";
import { describeSelfHosting } from "./self-hosting";
import { getCommittedSettingValue } from "@/lib/services/settings";

/*
  「前台那些『使用 XX 登录』的按钮，现在该不该出现、点下去走哪条链路」。

  ⚠️ **这个文件只做一件事：把三个事实读出来。** 判定本身在
  `lib/sso-entry.ts` 的 `decideSsoEntry()` —— 那是一个纯函数，探针能喂任意输入
  给它。两者分开的理由写在那个函数上面（读库那版没法测，只能断言「现在的库
  状态对应现在的答案」，是同义反复）。

  ══════════════════════════════════════════════════════════════════════════
  读的是**已发布版本**，不是工作副本
  ══════════════════════════════════════════════════════════════════════════
  `committedIdentityMode()` 走 `getCommittedSettingValue`。理由写在
  `mode.ts` 文件头那张表里：**前台与对外的判定用已发布版本**。用工作副本的话，
  站长在后台点一下「主站」、还没确认，前台所有人的登录入口就跟着变了。

  ══════════════════════════════════════════════════════════════════════════
  它**不缓存、也不做副作用**
  ══════════════════════════════════════════════════════════════════════════
  与 `getBindingState()` 同一条：渲染一个页面不该写库。这里**不**顺手去
  provision 自调用三件套 —— 建凭据是后台的动作（「运行模式」页开启主站时会做），
  一个访客打开首页不该触发它。这与「展示值不落库」是同一条判据。

  ══════════════════════════════════════════════════════════════════════════
  ⚠️ 两次查询是**有条件**的，而且这个条件值得留意
  ══════════════════════════════════════════════════════════════════════════
  身份中心关着的时候，下面两句都不会执行 —— 所以「关着」这个常见状态下，
  这个函数总共只读一次设置。这与 `resolveClientChallenge` 在总开关关着时
  不查公钥是同一条形状（顶栏里那两个是并排调的，它们各自都该便宜）。
*/

/**
 * 现在这一台站上的统一身份认证入口该长什么样。
 *
 * `null` = 前台**不渲染**任何登录入口按钮。
 *
 * ⚠️ 调用它的地方都在服务端（`SiteHeader`），算好的结果当 props 传给客户端组件。
 * 客户端**不能**自己算：那需要读库，而且「该信任哪台身份中心」是服务端的决定
 * —— 与 `resolveClientChallenge` 那条理由完全一样（见 `site-header.tsx` 里那段注释）。
 */
export async function resolveSsoEntry(): Promise<SsoEntry> {
  const mode = await committedIdentityMode();

  /*
    ⚠️ 关着就**立刻返回**，不去发下面那两次查询。

    这不只是省一次往返：`getFederation()` 会去解一条密钥（`openValue`），
    而站点还没配 `SYSTEM_KEY` 时那会抛。虽然它自己兜住了（返回 `null`），
    但「一个没开身份中心的站点，每次渲染顶栏都去试着解一把钥匙」这件事本身
    没有道理。
  */
  if (!mode.enabled) {
    return decideSsoEntry({
      mode,
      hasFederation: false,
      selfProvisioned: false,
      primary: false,
    });
  }

  /*
    ⚠️ 两次都查、而不是按 role 只查一次。

    按 role 分支看起来更省，但那样 `decideSsoEntry` 拿到的就是**已经按 role
    筛过**的输入，于是「从站却查了自调用」这类错误在纯函数里永远测不出来 ——
    而纯函数存在的意义正是能测这些。查询本身很轻（各一条带索引的 `limit(1)`），
    换来的是一处能被探针钉住的判定。
  */
  const [federation, selfHosting, primary] = await Promise.all([
    getFederation(),
    describeSelfHosting(),
    /*
      ⚠️ 这一条**读的是已提交的值**（`getCommittedSettingValue`），与上面那个
      总开关同一个口径。用未提交的那一份的话，站主在后台改一下、还没保存，
      前台的登录页就先变了 —— 而登录页是给人用的，不是预览。
    */
    getCommittedSettingValue<boolean>("identity.mode.primary", false),
  ]);

  return decideSsoEntry({
    mode,
    /*
      ⚠️ `getFederation()` 返回的是 **`is_self = false`** 的那条（见它的查询
      条件）。少了那条过滤，主站模式下这个函数会把本站自己那条返回出去 ——
      于是「从站」这条分支在主站下也成立，按钮指向一场跳回自己的循环。
    */
    hasFederation: federation !== null,
    /*
      ⚠️ `provisioned` 要求互联密钥那一半是 **active** 的（见
      `describeSelfHosting`）。也就是说 `/token` 那一步真的换得回令牌。
      三件套只建了一半时它是 `false`，这里就不摆按钮 —— 而不是摆一个点下去
      在回调那一步才失败的按钮。
    */
    selfProvisioned: selfHosting.provisioned,
    primary,
  });
}
