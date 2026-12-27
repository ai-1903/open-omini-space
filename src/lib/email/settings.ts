import "server-only";

import { isRelyingPartyConfigured } from "@/lib/identity/mfa";
import {
  SECURITY_DEFAULTS,
  SECURITY_SETTING_KEYS,
} from "@/lib/security/settings";
import { getSettingValue } from "@/lib/services/settings";

/**
 * 邮箱验证的配置与几条固定规矩。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  三个数字为什么写死在这里而不是做成设置项
 * ══════════════════════════════════════════════════════════════════════════
 * 令牌有效期（30 分钟）、重发冷却（60 秒）、每日上限（5 次）—— 它们是清单里点名的
 * 取值，而且**互相之间有关系**：有效期越长，每日上限那 5 封的窗口就越宽；冷却太短，
 * 每日上限就形同虚设。让站主各自调一个数，等于让他去维护这三者之间的关系，而
 * 调坏的表现（`5` 填成 `500`）是「我们的域名开始被对方判成垃圾邮件」——
 * 那件事发生在别人的服务器上，这里看不出任何异常。
 *
 * 所以它们是常量。真要放开，先把这三者之间的约束写成一条判据。
 */

/** 令牌有效期：30 分钟。 */
export const EMAIL_VERIFICATION_TTL_MS = 30 * 60 * 1000;

/** 重发冷却：60 秒。 */
export const EMAIL_RESEND_COOLDOWN_MS = 60 * 1000;

/** 每天最多发几封（同一个邮箱）。 */
export const EMAIL_DAILY_LIMIT = 5;

/**
 * 邮件验证链路不可用时给用户的一句话。
 *
 * 找回密码的提示写在服务端，界面与入口读同一个常量：两处各写一遍的话，改口径时
 * 只会改到一处，而两句话不一致读起来像两个功能。
 */
export const PASSWORD_RESET_UNAVAILABLE_MESSAGE =
  "暂时不支持找回密码，请联系站点客服或管理员。";

/** 更改邮箱链路不可用时给用户的一句话。与上一条同源，只是动作不同。 */
export const EMAIL_CHANGE_UNAVAILABLE_MESSAGE =
  "暂时不支持更改邮箱，请联系站点客服或管理员。";

/**
 * 身份验证方式「通用身份密钥」此刻不可用时给用户的一句话。
 *
 * 两种情形共用同一句，刻意不分开：
 * - 站点地址未配时，本机的 Passkey 无法使用（relying-party.ts 的硬边界）；
 * - 站点配好了，但该账号无已注册的凭据。
 *
 * 分开写的话，「该账号有无凭据」就成了一句可以从错误文案里读出来的事实，
 * 而该事实正是本步要避免泄露的东西（与第一步防枚举同一口径）。界面拿到该句
 * 就把方式切回邮箱验证码：界面只需要一句能显示的话，无需知道属于何种情形。
 */
export const RECOVERY_IDENTITY_KEY_UNAVAILABLE_MESSAGE =
  "该方式当前不可用，请使用邮箱验证码。";

/**
 * 「验证码重发」关闭时给用户的一句话。
 *
 * 界面此时不摆重发入口，所以该句多数时候看不到：本句是服务端的兜底，手工构造
 * 一次重发请求时得到的是一句能读的拒绝，而不是一个 500。
 */
export const RECOVERY_RESEND_DISABLED_MESSAGE = "验证码重发当前未开启。";

const DAY_MS = 24 * 60 * 60 * 1000;

export type SmtpConfig = {
  host: string;
  port: number;
  secure: boolean;
  user: string;
  password: string;
  /** 发件人。**已经解析过**：配置里留空时这里就是账户那一项。 */
  from: string;
};

export type EmailVerificationPolicy = {
  onRegister: boolean;
  onReset: boolean;
  onChange: boolean;
  /**
   * 注册时强制。
   *
   * ⚠️ 它为真时 `onRegister` 也在生效 —— 读取侧直接把它并进去（见下面），
   * 免得每个调用点都要记得「强制也算一种验证」。
   */
  requireOnRegister: boolean;
};

/**
 * 读 SMTP 配置。
 *
 * ⚠️ 密码那一项是 `control: "secret"`，读出来的是**明文**（设置系统会在读的时候
 * 解密）。所以这个函数的返回值**不能往外传** —— 它只该进 Nodemailer 的传输对象。
 * 类型上没法保证这一点（它就是一个字符串字段），所以这条只能写在注释里，
 * 而调用点只有一处（`send.ts`）。
 */
export async function getSmtpConfig(): Promise<SmtpConfig> {
  const [host, port, secure, user, password, from] = await Promise.all([
    getSettingValue<string>(
      SECURITY_SETTING_KEYS.emailHost,
      SECURITY_DEFAULTS.emailHost,
    ),
    getSettingValue<number>(
      SECURITY_SETTING_KEYS.emailPort,
      SECURITY_DEFAULTS.emailPort,
    ),
    getSettingValue<boolean>(
      SECURITY_SETTING_KEYS.emailSecure,
      SECURITY_DEFAULTS.emailSecure,
    ),
    getSettingValue<string>(
      SECURITY_SETTING_KEYS.emailUser,
      SECURITY_DEFAULTS.emailUser,
    ),
    getSettingValue<string>(
      SECURITY_SETTING_KEYS.emailPassword,
      SECURITY_DEFAULTS.emailPassword,
    ),
    getSettingValue<string>(
      SECURITY_SETTING_KEYS.emailFrom,
      SECURITY_DEFAULTS.emailFrom,
    ),
  ]);

  /*
    ⚠️ 端口要自己判一次范围。设置注册表那条 `constraints` 管的是「从设置页存进来的」，
    管不了手工改库与更早的历史数据 —— 一个 0 或 70000 会让 Nodemailer 抛一个与端口
    有关的错，而那个错看起来像「服务器连不上」。与 Linker 那里读间隔是同一条理由。
  */
  const safePort =
    Number.isInteger(port) && port >= 1 && port <= 65535
      ? port
      : SECURITY_DEFAULTS.emailPort;

  return {
    host: host.trim(),
    port: safePort,
    secure,
    user: user.trim(),
    password,
    from: from.trim() === "" ? user.trim() : from.trim(),
  };
}

/**
 * 配得齐不齐 —— 能不能发信。
 *
 * 判据是「有没有服务器与发件人」，**不看密码**：有的内网中继不需要认证，而把密码
 * 也算进来的话，那种部署会被判成「没配」。
 */
export async function isEmailConfigured(): Promise<boolean> {
  const config = await getSmtpConfig();

  return config.host !== "" && config.from !== "";
}

/**
 * 邮箱验证的某项功能此刻能否真的用起来。
 *
 * 判据是两条一起成立：该项的开关开着，而且发信服务器配得齐。
 *
 * 只看开关是不够的，而且不够的方式很隐蔽：开关写着「已启用」、界面照常渲染入口、
 * 用户每一步都能点，而信一封也发不出去。用户侧看到的是「操作成功」或者一句
 * 内部味的报错，站点侧看不出任何异常 —— 因为失败发生在对方的邮件服务器上。
 * 因此「能不能用」与「开没开」必须是两个判断，而入口、页面与动作都读同一个。
 *
 * 调用点只需传入该项的开关：把两个开关的读法都收在同一处，新加链路时不会漏掉
 * 后半截判据。
 */
export async function isEmailVerificationAvailable(
  enabled: boolean,
): Promise<boolean> {
  if (!enabled) return false;

  return isEmailConfigured();
}

/** 自助找回密码可用的身份验证方式。 */
export type RecoveryVerifyMethod = "email_code" | "identity_key";

export type PasswordRecoveryPolicy = {
  /** 该路径此刻是否可用：开关开着，而且发信服务器配得齐。 */
  enabled: boolean;
  /** 可用的验证方式。见 `getPasswordRecoveryPolicy()` 的说明。 */
  methods: readonly RecoveryVerifyMethod[];
  /** 验证码位数。 */
  codeLength: number;
  /** 验证码有效时长（秒）。 */
  codeTtlSeconds: number;
  /** 身份验证通过后凭据的有效时长（秒）。 */
  ticketTtlSeconds: number;
  /** 单枚验证码允许的连续错误次数，超过即失效。 */
  maxAttempts: number;
  /** 重发冷却（秒）。 */
  resendCooldownSeconds: number;
  /** 每个邮箱每天的发送上限。 */
  dailyLimit: number;
  /**
   * 验证码重发的设置。
   *
   * `enabled` 为假时界面不摆重发入口，服务端也拒绝重发动作。
   * `intervalSeconds` 只在 enabled 为真时有意义，且取代该链路上的 60 秒通用冷却
   * （取代，不取更严的一侧）—— 取更严的话设置里的 30 秒永远不生效。
   */
  resend: {
    enabled: boolean;
    intervalSeconds: number;
  };
};

/**
 * 读回来的整数按范围收一次。
 *
 * 设置注册表里的 constraints 管的是「从设置页存进来的」，管不了手工改库与更早的
 * 历史数据 —— 一个 0 或 9999 会让验证码长度变成一个没人能输对的值。取法与
 * `getSmtpConfig()` 的端口判断一致。
 */
function clampInt(
  value: number,
  min: number,
  max: number,
  fallback: number,
): number {
  return Number.isInteger(value) && value >= min && value <= max
    ? value
    : fallback;
}

/**
 * 自助找回密码当前的策略。
 *
 * 页面、入口与三个动作都读同一个来源，判据只有一处。`enabled` 不是单看开关：
 * 发信服务器配不齐时该路径一律拒绝，理由见 `isEmailVerificationAvailable()`。
 *
 * `methods` 按此刻实际能走的方式给：
 *
 * - `email_code` 恒在（`enabled` 为真就表示发信配得齐）。
 * - `identity_key`（Passkey 断言）只在站点地址配好时出现：该方式的 rpID /
 *   origin 全部只认 `site.url`，配不出来就一条都验不过（见 `mfa/relying-party.ts`
 *   文件头的硬边界）。放进列表等于把界面指向一条必定失败的路径。
 *
 * `methods` 属于站点级判据，回答的是「本台上该路径能否可用」。
 * 「某账号有无已注册凭据」属于按账号的判据，不在此处：对无凭据的账号，该判据
 * 必须与「账号不存在」不可区分（防枚举），所以只能由
 * `startRecoveryIdentityKeyAction()` 在定位到账号之后单独回一个同形的
 * `available: false`。页面读 `methods` 决定要不要摆该入口，动作读同一个值。
 */
export async function getPasswordRecoveryPolicy(): Promise<PasswordRecoveryPolicy> {
  const [
    onReset,
    codeLength,
    codeTtlSeconds,
    ticketTtlSeconds,
    maxAttempts,
    resendEnabled,
    resendIntervalSeconds,
  ] = await Promise.all([
    getSettingValue<boolean>(
      SECURITY_SETTING_KEYS.emailVerifyOnReset,
      SECURITY_DEFAULTS.emailVerifyOnReset,
    ),
    getSettingValue<number>(
      SECURITY_SETTING_KEYS.emailRecoveryCodeLength,
      SECURITY_DEFAULTS.emailRecoveryCodeLength,
    ),
    getSettingValue<number>(
      SECURITY_SETTING_KEYS.emailRecoveryCodeTtlSeconds,
      SECURITY_DEFAULTS.emailRecoveryCodeTtlSeconds,
    ),
    getSettingValue<number>(
      SECURITY_SETTING_KEYS.emailRecoveryTicketTtlSeconds,
      SECURITY_DEFAULTS.emailRecoveryTicketTtlSeconds,
    ),
    getSettingValue<number>(
      SECURITY_SETTING_KEYS.emailRecoveryMaxAttempts,
      SECURITY_DEFAULTS.emailRecoveryMaxAttempts,
    ),
    getSettingValue<boolean>(
      SECURITY_SETTING_KEYS.emailResendEnabled,
      SECURITY_DEFAULTS.emailResendEnabled,
    ),
    getSettingValue<number>(
      SECURITY_SETTING_KEYS.emailRecoveryResendIntervalSeconds,
      SECURITY_DEFAULTS.emailRecoveryResendIntervalSeconds,
    ),
  ]);

  const identityKeyAvailable = await isRelyingPartyConfigured();

  return {
    enabled: await isEmailVerificationAvailable(onReset),
    methods: identityKeyAvailable
      ? (["email_code", "identity_key"] as const)
      : (["email_code"] as const),
    codeLength: clampInt(
      codeLength,
      4,
      8,
      SECURITY_DEFAULTS.emailRecoveryCodeLength,
    ),
    codeTtlSeconds: clampInt(
      codeTtlSeconds,
      60,
      3600,
      SECURITY_DEFAULTS.emailRecoveryCodeTtlSeconds,
    ),
    ticketTtlSeconds: clampInt(
      ticketTtlSeconds,
      60,
      3600,
      SECURITY_DEFAULTS.emailRecoveryTicketTtlSeconds,
    ),
    maxAttempts: clampInt(
      maxAttempts,
      1,
      20,
      SECURITY_DEFAULTS.emailRecoveryMaxAttempts,
    ),
    resendCooldownSeconds: Math.round(EMAIL_RESEND_COOLDOWN_MS / 1000),
    dailyLimit: EMAIL_DAILY_LIMIT,
    resend: {
      enabled: resendEnabled,
      /*
        范围收一次，与上面四个数字同一条理由：注册表 constraints 管的是从设置页
        存进来的值，管不了手工改库与更早的历史数据。下限 10 秒是为了让「间隔」
        仍然是一道限流，而不是一个形同虚设的数。
      */
      intervalSeconds: clampInt(
        resendIntervalSeconds,
        10,
        3600,
        SECURITY_DEFAULTS.emailRecoveryResendIntervalSeconds,
      ),
    },
  };
}

/**
 * 四个开关。
 *
 * 📌 `requireOnRegister` 会把 `onRegister` **一起点亮** —— 「强制验证」蕴含「要发那
 * 封信」，而让调用点各自记得这一条，就是等着某一天有人只读了后者。
 */
export async function getEmailVerificationPolicy(): Promise<EmailVerificationPolicy> {
  const [onRegister, onReset, onChange, requireOnRegister] = await Promise.all([
    getSettingValue<boolean>(
      SECURITY_SETTING_KEYS.emailVerifyOnRegister,
      SECURITY_DEFAULTS.emailVerifyOnRegister,
    ),
    getSettingValue<boolean>(
      SECURITY_SETTING_KEYS.emailVerifyOnReset,
      SECURITY_DEFAULTS.emailVerifyOnReset,
    ),
    getSettingValue<boolean>(
      SECURITY_SETTING_KEYS.emailVerifyOnChange,
      SECURITY_DEFAULTS.emailVerifyOnChange,
    ),
    getSettingValue<boolean>(
      SECURITY_SETTING_KEYS.emailRequireOnRegister,
      SECURITY_DEFAULTS.emailRequireOnRegister,
    ),
  ]);

  return {
    onRegister: onRegister || requireOnRegister,
    onReset,
    onChange,
    requireOnRegister,
  };
}

/** 每日上限那个窗口的起点。给限流判据用。 */
export function dailyWindowStart(now: Date = new Date()): Date {
  return new Date(now.getTime() - DAY_MS);
}
