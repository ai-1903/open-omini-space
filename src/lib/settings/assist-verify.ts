/**
 * 「信息辅助验证」提示语的键与出厂值。
 *
 * 为何独立成一个纯数据模块：`lib/settings/registry.ts` 必须保持零依赖，该文件被
 * 种子脚本、客户端组件与服务端页面三处加载。注册表要 import 本模块来写描述符，所以
 * 本模块不能 import `server-only`，也不能拖进 `services/settings`。
 *
 * 读值部分在 `assist-verify-value.ts`：只有该模块才 import 数据服务。分开放还有
 * 一个直接好处：注册表里的 `default` 与读取函数的兜底引用同一个常量，两处不会各写
 * 一句然后慢慢分叉。
 */

export const ASSIST_VERIFY_SETTING_KEYS = {
  /** 找回密码第二步选中「信息辅助验证」后显示的提示语。 */
  failureMessage: "users.assistVerify.failureMessage",
} as const;

export const ASSIST_VERIFY_DEFAULTS = {
  /*
    出厂句沿用原硬编码文案的措辞，只去掉第一人称复数自称。

    该提示原先写死在找回密码流程组件里，站主改不了；改为设置项之后出厂值等于原句，
    因此老站升级后前台表现不变。
  */
  failureMessage: "信息验证失败：暂时无法确认环境安全，请选择其他方式验证。",
} as const;
