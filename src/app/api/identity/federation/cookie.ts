import "server-only";

/*
  从站登录过程中那个 cookie 的名字与寿命。

  单独一个文件，因为**两端都要用**（发起登录的端点写它、回调端点读它），
  而两处各写一遍字符串的话，改一处另一处就静默失配 —— 表现是「登录永远
  回不来」，而那种错在日志里什么都没有。
*/

export const FEDERATION_COOKIE = "ice_federation";

/**
 * 10 分钟。
 *
 * 够走完「跳到主站 → 用户登录 → 同意 → 跳回来」，又不至于让一个半途放弃的
 * 登录状态在浏览器里躺一整天。它只装得下 state / verifier / nonce / returnTo，
 * **没有任何凭据** —— 最坏情况是有人捡到一个过期的 state，而那什么都做不了。
 */
export const FEDERATION_TTL_SECONDS = 600;
