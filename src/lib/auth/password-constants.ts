/**
 * 口令规则的常量，单独成模块。
 *
 * `password.ts` 里有 `server-only`（它用到 node:crypto），而校验 schema 的
 * 常量需要在客户端表单里复用（用于 maxLength 之类的即时反馈）。把常量放在
 * 这里，两端都能安全导入。
 */

export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 200;

/**
 * 两次输入的密码不一致时给用户看的一句。
 *
 * 注册表单、OOBE 管理员表单、自助找回与服务端的写入校验共用同一份：几处各写一遍的话，
 * 改口径时必然漏掉一处，而漏掉的位置只在用户填错时才看得见。
 */
export const PASSWORD_MISMATCH_MESSAGE = "两次输入的密码不一致。";
