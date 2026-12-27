import "server-only";

import nodemailer from "nodemailer";

import { logSystem } from "@/lib/logs/write";

import { getSmtpConfig } from "./settings";

/**
 * 发信。这一层只做「把一封信送出去」，不认识「验证」那件事。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  每次新建一个 transport，不做连接池
 * ══════════════════════════════════════════════════════════════════════════
 * Nodemailer 允许复用连接池，那在高频发信时省一次握手。这一处的调用频率是「一个人
 * 点了一次按钮」，而配置随时可能被站主改（改完要立刻生效）—— 缓存一个 transport
 * 意味着**改完配置之后发的信还走旧服务器**，而症状是「改了没用」，看不出是缓存。
 *
 * 代价是每次多一次 TLS 握手（几百毫秒）。发信本来就是异步的，那点时间没人等。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 它不抛，一律回一个判别式结果
 * ══════════════════════════════════════════════════════════════════════════
 * 与 `lib/activation/server.ts` 那些调用同一条口径。调用方（注册、找回密码）手里
 * 正做到一半，一个抛出去的错误会让它**整件事回滚**——而「信没发出去」与「账号没建成」
 * 是两件不同严重度的事，不该由前者决定后者。
 */

export type SendEmailResult =
  | { ok: true }
  | { ok: false; reason: "not_configured" | "failed"; message: string };

export async function sendEmail(input: {
  to: string;
  subject: string;
  text: string;
}): Promise<SendEmailResult> {
  const config = await getSmtpConfig();

  if (config.host === "" || config.from === "") {
    /*
       发信未配置属站点级状态，而非某一次调用的问题：注册确认、找回密码
      全都会静默失败，而用户只会说「我没收到信」。落一条系统日志，站主才有地方看。
    */
    await logSystem({
      level: "warning",
      event: "email.notConfigured",
      message: "发信被跳过：尚未配置发信服务器。",
      detail: { reason: "not_configured" },
    });

    return {
      ok: false,
      reason: "not_configured",
      message: "还没有配置发信服务器。",
    };
  }

  try {
    const transport = nodemailer.createTransport({
      host: config.host,
      port: config.port,
      secure: config.secure,
      /*
        ⚠️ **不给认证信息时不传 `auth`**，而不是传一个空对象。

        有的内网中继不吃认证，传一个 `{ user: "", pass: "" }` 会让它在握手那一步被
        拒绝 —— 而报错说的是「认证失败」，看起来像密码填错了。
      */
      auth:
        config.user === ""
          ? undefined
          : { user: config.user, pass: config.password },
    });

    await transport.sendMail({
      from: config.from,
      to: input.to,
      subject: input.subject,
      text: input.text,
    });

    return { ok: true };
  } catch (error) {
    /*
      ⚠️ 错误详情只进日志，**不进返回值**。

      它可能带着服务器地址、账户名、甚至认证失败的细节，而返回值会一路走到界面或者
      接口响应里。这一层给调用方一句固定的、能转述给用户的话就够了。
    */
    console.error("[email] 发信失败：", error);

    /*
       收件地址不写进 detail：本表会被导出成文件交给内测的反馈流程，而收件人是
       该记录里唯一的个人信息。SMTP 服务器地址同理，只在配置页可见。
    */
    await logSystem({
      level: "error",
      event: "email.sendFailed",
      message: "邮件发送失败。",
      detail: {
        errorName: error instanceof Error ? error.name : typeof error,
        errorMessage: error instanceof Error ? error.message : String(error),
      },
    });

    return {
      ok: false,
      reason: "failed",
      message: "邮件没能发出去，请稍后再试。",
    };
  }
}

/**
 * 验证邮件的那封信。
 *
 * ── 为什么是纯文本 ──────────────────────────────────────────────────────
 * 一封只有一句话与一个链接的信，做成 HTML 不会更清楚，倒是更容易被对方判成营销邮件。
 * 这里连模板引擎都不引 —— 正文是拼出来的**字符串**，而字符串不会被求值。
 *
 * ⚠️ 链接里带的是**明文令牌**，它是这一步唯一一次出现在明文里的地方（库里存哈希）。
 */
export function buildVerificationEmail(input: {
  siteName: string;
  url: string;
  purpose: "register" | "reset" | "change";
}): { subject: string; text: string } {
  const reason =
    input.purpose === "register"
      ? "注册账号"
      : input.purpose === "reset"
        ? "找回密码"
        : "更换邮箱地址";

  return {
    subject: `${input.siteName}：确认你的邮箱地址`,
    text: [
      `你正在${reason}，需要确认邮箱地址属于你。`,
      "",
      "打开链接完成确认：",
      input.url,
      "",
      "链接 30 分钟内有效，且只能用一次。",
      "如果这不是你本人操作的，忽略这封邮件即可，不会有任何事情发生。",
    ].join("\n"),
  };
}

/**
 * 自助找回密码的邮件。
 *
 * 与验证邮件链路不同：凭据从链接换成短验证码，用户要回到页面手工输入。验证码单独
 * 成行、前后各留一个空行 —— 部分邮件客户端会把短码与相邻句子排在一起，抄的时候
 * 容易多带字符。
 *
 * 正文里的分钟数由设置项算出，而有效期本身以秒存。除不尽时按分钟向上进位，免得
 * 写给用户的时限比实际可用的更短。
 */
export function buildRecoveryCodeEmail(input: {
  siteName: string;
  code: string;
  ttlSeconds: number;
}): { subject: string; text: string } {
  const minutes = Math.max(1, Math.ceil(input.ttlSeconds / 60));

  return {
    subject: `${input.siteName}：找回密码的验证码`,
    text: [
      "你正在找回密码，请在页面中输入下面的验证码。",
      "",
      input.code,
      "",
      `验证码 ${minutes} 分钟内有效，且只能使用一次。`,
      "若非本人操作，请忽略本邮件。",
    ].join("\n"),
  };
}
