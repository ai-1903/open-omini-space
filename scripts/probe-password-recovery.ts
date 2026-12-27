/**
 * 邮箱验证链路「能否用起来」判据的探针。
 *
 *   NODE_OPTIONS=--conditions=react-server npx tsx scripts/probe-password-recovery.ts
 *
 * 只读：不改设置行、不建令牌、不发信。第三个断言用的是不存在的账号，因此即使
 * 当前 SMTP 已配好，也不会真发一封信出去。
 *
 * 钉住的是一件容易被写漏的事：邮箱验证的开关写着「已启用」，不代表该路径能用。
 * 判据是两条一起成立 —— 开关开着，而且发信服务器配得齐。少了后半截，界面照常渲染、
 * 用户每一步都能点，而信一封也发不出去，站点侧看不出异常。
 *
 * 判红方式：把 isEmailVerificationAvailable() 改回「只看开关」，第 2 至第 4 组会红；
 * 把任一拒绝文案改掉，第 2 与第 4 组会红。
 */

import "dotenv/config";

import {
  completePasswordRecoveryAction,
  requestPasswordResetAction,
  requestRecoveryCodeAction,
  verifyRecoveryCodeAction,
} from "../src/lib/actions/password-reset";
import { type ActionResult } from "../src/lib/errors";
import {
  EMAIL_CHANGE_UNAVAILABLE_MESSAGE,
  PASSWORD_RESET_UNAVAILABLE_MESSAGE,
  getEmailVerificationPolicy,
  getPasswordRecoveryPolicy,
  isEmailConfigured,
  isEmailVerificationAvailable,
} from "../src/lib/email/settings";

let pass = 0;
let fail = 0;

function ok(label: string, condition: boolean, detail = ""): void {
  if (condition) {
    pass += 1;
    console.log(`  PASS  ${label}`);
  } else {
    fail += 1;
    console.log(`  FAIL  ${label}${detail === "" ? "" : `  ${detail}`}`);
  }
}

/**
 * 自助找回的动作在不可用时都该回同一句拒绝。
 *
 * 用不存在的账号：可用时也不会发信，不可用时直接走策略一道。
 */
async function rejectCase(
  label: string,
  run: () => Promise<ActionResult<unknown>>,
): Promise<void> {
  const result = await run();

  ok(
    `${label}回拒绝而不是成功`,
    result.ok === false && result.code === "FORBIDDEN",
    JSON.stringify(result),
  );
  ok(
    `${label}用的是同一句拒绝文案`,
    result.ok === false && result.message === PASSWORD_RESET_UNAVAILABLE_MESSAGE,
    result.ok === false ? result.message : JSON.stringify(result),
  );
}

async function main(): Promise<void> {
  const configured = await isEmailConfigured();

  console.log("\n环境");
  console.log(`  发信服务器已配置：${configured ? "是" : "否"}`);

  console.log("\n一、可用性判据是两条一起成立");

  ok("开关关着时不可用", (await isEmailVerificationAvailable(false)) === false);
  ok(
    "开关开着时，可用性跟随发信配置",
    (await isEmailVerificationAvailable(true)) === configured,
    `实际配置=${configured}`,
  );

  console.log("\n二、不可用时给用户的是同一句固定文案");

  ok(
    "找回密码的文案与约定逐字相同",
    PASSWORD_RESET_UNAVAILABLE_MESSAGE ===
      "暂时不支持找回密码，请联系站点客服或管理员。",
    PASSWORD_RESET_UNAVAILABLE_MESSAGE,
  );
  ok(
    "更改邮箱的文案与约定逐字相同",
    EMAIL_CHANGE_UNAVAILABLE_MESSAGE ===
      "暂时不支持更改邮箱，请联系站点客服或管理员。",
    EMAIL_CHANGE_UNAVAILABLE_MESSAGE,
  );

  console.log("\n三、动作层的出口");

  const policy = await getEmailVerificationPolicy();
  const resetAvailable = await isEmailVerificationAvailable(policy.onReset);

  const form = new FormData();
  /* 不存在的账号：可用时也不会发信，不可用时走拒绝分支。 */
  form.set("identifier", "__probe_password_recovery_absent__");

  const result = await requestPasswordResetAction(null, form);

  if (resetAvailable) {
    ok(
      "可用时回成功，不透露账号是否存在",
      result.ok === true,
      JSON.stringify(result),
    );
  } else {
    ok(
      "不可用时回拒绝，而不是成功",
      result.ok === false && result.code === "FORBIDDEN",
      JSON.stringify(result),
    );
    ok(
      "拒绝文案与常量一致",
      result.ok === false &&
        result.message === PASSWORD_RESET_UNAVAILABLE_MESSAGE,
      result.ok === false ? result.message : JSON.stringify(result),
    );
  }

  console.log("\n四、自助找回三个动作在当前环境下走拒绝分支");

  const recoveryPolicy = await getPasswordRecoveryPolicy();

  if (recoveryPolicy.enabled) {
    console.log(
      "  跳过：自助找回当前可用，三个动作会继续走到人机验证，而脚本里无请求上下文。",
    );
  } else {
    const recoveryForm = new FormData();
    recoveryForm.set("email", "__probe_recovery_absent__@example.test");
    recoveryForm.set("username", "__probe_recovery_absent__");
    recoveryForm.set("method", "email_code");
    recoveryForm.set("code", "000000");
    recoveryForm.set("ticket", "probe-ticket");

    await rejectCase("请求验证码", () =>
      requestRecoveryCodeAction(null, recoveryForm),
    );
    await rejectCase("校验验证码", () =>
      verifyRecoveryCodeAction(null, recoveryForm),
    );
    await rejectCase("设置新密码", () =>
      completePasswordRecoveryAction(null, recoveryForm),
    );
  }

  console.log(`\n${pass} 通过 / ${fail} 失败`);
  process.exit(fail === 0 ? 0 : 1);
}

void main();
