import { z } from "zod";

import {
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  PASSWORD_MISMATCH_MESSAGE,
} from "@/lib/auth/password-constants";
import { MAX_SIGNATURE_LENGTH } from "@/lib/db/schema";

/**
 * 注册与登录的输入校验。
 *
 * 口令的强度规则（长度、常见弱口令）放在 `password.ts` 里，因为它是服务端
 * 逻辑而非输入形状；这里只检查类型和边界。
 */

export const USERNAME_PATTERN = /^[a-zA-Z0-9_-]+$/;
export const MAX_USERNAME_LENGTH = 32;
export const MAX_NICKNAME_LENGTH = 40;
export const MAX_EMAIL_LENGTH = 254;

export const emailSchema = z
  .string()
  .trim()
  .min(1, "请输入邮箱。")
  .max(MAX_EMAIL_LENGTH, "邮箱过长。")
  .email("邮箱格式不正确。")
  .toLowerCase();

export const usernameSchema = z
  .string()
  .trim()
  .min(3, "用户名至少 3 个字符。")
  .max(MAX_USERNAME_LENGTH, `用户名不能超过 ${MAX_USERNAME_LENGTH} 个字符。`)
  .regex(USERNAME_PATTERN, "用户名只能包含字母、数字、下划线和连字符。");

export const nicknameSchema = z
  .string()
  .trim()
  .min(1, "请输入昵称。")
  .max(MAX_NICKNAME_LENGTH, `昵称不能超过 ${MAX_NICKNAME_LENGTH} 个字符。`);

export const passwordSchema = z
  .string()
  .min(PASSWORD_MIN_LENGTH, `密码至少需要 ${PASSWORD_MIN_LENGTH} 位。`)
  .max(PASSWORD_MAX_LENGTH, `密码不能超过 ${PASSWORD_MAX_LENGTH} 位。`);

export const registerSchema = z.object({
  username: usernameSchema,
  email: emailSchema,
  nickname: nicknameSchema,
  password: passwordSchema,
});

export type RegisterInput = z.infer<typeof registerSchema>;

export const loginSchema = z.object({
  /** 用户名或邮箱都可以，服务端两种都查。 */
  identifier: z.string().trim().min(1, "请输入用户名或邮箱。"),
  password: z.string().min(1, "请输入密码。"),
});

export type LoginInput = z.infer<typeof loginSchema>;

/**
 * 头像上传。
 *
 * `File` 来自 FormData，浏览器里一定有，但服务端不能假定如此 —— 校验它确实
 * 是一个 File 且非空。
 */
export const avatarFileSchema = z
  .instanceof(File, { message: "请选择一张图片。" })
  .refine((file) => file.size > 0, "文件是空的。");

/*
  确认密码的校验。

  校验只活在表单层：注册与 OOBE 的表单各有一个确认框，两次不一致时拒绝提交。
  `registerSchema` 保持原来的四个字段 —— 服务层的 `registerUser()` 与后台的
  `createUserByAdmin()` 都拿该 schema 校验业务数据，往其中加一个必填的确认字段会让
  两处调用在该字段缺席时直接失败。因此校验放在下面两个表单 schema 上，并在 transform
  里把确认字段丢掉：`RegisterInput` 与 `OobeAdminInput` 的类型都不变。
*/
function checkConfirmPassword(
  value: { password: string; confirmPassword: string },
  ctx: z.RefinementCtx,
): void {
  if (value.password !== value.confirmPassword) {
    ctx.addIssue({
      code: "custom",
      path: ["confirmPassword"],
      message: PASSWORD_MISMATCH_MESSAGE,
    });
  }
}

/** 注册表单：四个业务字段加一个确认密码。 */
export const registerFormSchema = registerSchema
  .extend({ confirmPassword: z.string() })
  .superRefine(checkConfirmPassword)
  .transform((value) => {
    const { confirmPassword, ...rest } = value;
    void confirmPassword;
    return rest;
  });

/**
 * OOBE 的管理员注册。
 *
 * `acceptTerms` 与 `confirmPassword` 只用于校验（勾选协议、两次密码一致），不进入
 * 业务数据，因此在 transform 里丢掉。用 rest 解构而不是显式 `void` —— 后者会被 lint
 * 判为未使用变量。
 */
export const oobeAdminSchema = registerSchema
  .extend({
    confirmPassword: z.string(),
    acceptTerms: z.literal("on", {
      message: "需要同意用户协议与隐私政策才能继续。",
    }),
  })
  .superRefine(checkConfirmPassword)
  .transform((value) => {
    const { acceptTerms, confirmPassword, ...rest } = value;
    void acceptTerms;
    void confirmPassword;
    return rest;
  });

export type OobeAdminInput = z.infer<typeof oobeAdminSchema>;


/* -------------------------------------------------------------------------- */
/* 公开档案的字段                                                              */
/* -------------------------------------------------------------------------- */

/*
  ⚠️ 这一节的错误消息有一个统一口径：说的是**这个字段要什么**，用户照着填就行。

  「最多 200 个字符」而不是「不能超过 200 个字符」、「请输入以 https:// 开头的
  完整网址」而不是「网址格式错误」—— 两种说法传递的信息一样，但后一种只说了
  「你错了」，用户还得自己猜对的样子。

  📌 这一节只管形状。跨字段的关系（选了「自我性别认同」就要有那段文本、网站名称
  与地址同进同出）在服务层归一，数据库那几条 CHECK 是最后一道。
*/

/** 下面几个长度上限只在这里用，没有对应的数据库约束 —— 它们是界面上的舒服范围。 */
export const MAX_SIGNATURE_TEXT_LENGTH = MAX_SIGNATURE_LENGTH;
export const MAX_GENDER_CUSTOM_LENGTH = 40;
export const MAX_WEBSITE_NAME_LENGTH = 60;
export const MAX_WEBSITE_URL_LENGTH = 200;
export const MAX_GITHUB_USERNAME_LENGTH = 39;

/**
 * 个人签名。**空串是合法的**，服务层会把它归一成 `NULL`（见 `updateOwnProfile()`）。
 *
 * 与昵称不同：昵称是必填的，空串在那里是一个错误；签名留空是「不写」。
 */
export const signatureSchema = z
  .string()
  .trim()
  .max(MAX_SIGNATURE_TEXT_LENGTH, `签名最多 ${MAX_SIGNATURE_TEXT_LENGTH} 个字符。`);

/** 与 `userGenderEnum` 的取值逐字一致（`check:data` 那类守卫管不到这里，靠这张表对账）。 */
export const USER_GENDERS = [
  "male",
  "female",
  "undisclosed",
  "self_described",
] as const;

export const genderSchema = z.enum(USER_GENDERS, { message: "请选择性别。" });

/** 选了「自我性别认同」时自己写的那一段。空串同样归一成 `NULL`。 */
export const genderCustomSchema = z
  .string()
  .trim()
  .max(MAX_GENDER_CUSTOM_LENGTH, `这里最多 ${MAX_GENDER_CUSTOM_LENGTH} 个字符。`);

/** 个人网站的名称。它显示在主页上那枚链接的文字里。 */
export const websiteNameSchema = z
  .string()
  .trim()
  .max(MAX_WEBSITE_NAME_LENGTH, `名称最多 ${MAX_WEBSITE_NAME_LENGTH} 个字符。`);

/*
  ⚠️ 上面这几个带 regex 或 refine 的，**都要显式放行空串**。

  这个表单是一次提交七个字段，没填的那些到服务层就是空字符串 —— 而 `^https?://`
  这样的模式不匹配空串，于是一个「什么都没填」的提交会被拒，且错误挂在网址那一格上。
  那是这一组字段最常见的一次提交（用户只改昵称），而不是边界情况。

  空串的语义是「不填」，服务层会把它归一成 `NULL` —— 见 `normaliseOptional()`。
  所以这里放过它不是放宽校验，而是把「没填」与「填错了」分开。
*/

/*
  个人网站的地址。

  两道：先是它得长得像 http(s) 的绝对地址（相对地址在这里没有意义，它要拼到一个
  外站链接上），再是它得真的能被解析 —— 只看前缀的话，`https://` 后面跟一段空白
  也能通过，而那渲染出来是一个点不动的链接。

  ⚠️ 这里挡在前面，数据库那条 `users_website_url_shape` 是兜底。两处都在，是因为
  绕过服务层直接写库的路（后台脚本、迁移）不走 zod。
*/
export const websiteUrlSchema = z
  .string()
  .trim()
  .max(MAX_WEBSITE_URL_LENGTH, `网址最多 ${MAX_WEBSITE_URL_LENGTH} 个字符。`)
  .refine(
    (value) => value === "" || /^https?:\/\//i.test(value),
    "请输入以 https:// 或 http:// 开头的完整网址。",
  )
  .refine((value) => {
    if (value === "") return true;

    try {
      new URL(value);
      return true;
    } catch {
      return false;
    }
  }, "请输入完整有效的网址。");

/*
  GitHub 用户名。

  存的是用户名不是地址（`https://github.com/<login>` 由渲染层拼），所以这里要的是
  用户名那一段。形状照 GitHub 自己的规定：字母数字与连字符，首尾不能是连字符。
*/
export const githubUsernameSchema = z
  .string()
  .trim()
  .max(MAX_GITHUB_USERNAME_LENGTH, `GitHub 用户名最多 ${MAX_GITHUB_USERNAME_LENGTH} 个字符。`)
  .regex(
    /^$|^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/,
    "请输入 GitHub 用户名，只能包含字母、数字与连字符。",
  );

/*
  Discord 用户 ID。

  ⚠️ 收的是**字符串**，不是数字。Discord 的 snowflake 是 17 到 20 位十进制数字，
  超过 `Number.MAX_SAFE_INTEGER`；先转成数字再校验，低位已经被截断了，而那时
  校验还能通过。数据库那一列也是 text，理由同一条。
*/
export const discordIdSchema = z
  .string()
  .trim()
  .regex(/^$|^\d{17,20}$/, "请输入 17 至 20 位的 Discord 数字 ID。");
