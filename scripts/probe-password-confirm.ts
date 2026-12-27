/**
 * 确认密码的判据探针。
 *
 *   npx tsx scripts/probe-password-confirm.ts
 *
 * 只读：不写库、不建会话。四组判据：
 *
 * - 注册与 OOBE 两个表单 schema：两次一致放行，不一致拒绝且指向确认密码字段
 * - 校验字段不进入业务数据：输出里不含 confirmPassword 与 acceptTerms
 * - 业务 schema 未被牵连：registerSchema 仍是四个字段，后台建号流程照旧
 * - 提示语只有一份来源：全库只允许 password-constants.ts 出现该字面量
 */

import { readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";

import { PASSWORD_MISMATCH_MESSAGE } from "../src/lib/auth/password-constants";
import {
  oobeAdminSchema,
  registerFormSchema,
  registerSchema,
} from "../src/lib/validation/auth";

let pass = 0;
let fail = 0;

function ok(label: string, condition: boolean, detail = ""): void {
  if (condition) {
    pass += 1;
    console.log(`  PASS  ${label}`);
    return;
  }

  fail += 1;
  console.log(`  FAIL  ${label}${detail === "" ? "" : `  (${detail})`}`);
}

function section(name: string): void {
  console.log(`\n${name}`);
}

const account = {
  username: "zz-probe-user",
  email: "zz-probe@example.com",
  nickname: "探针",
  password: "a-long-enough-password",
};

function main(): void {
  section("一、注册表单：两次一致 / 不一致");
  const matched = registerFormSchema.safeParse({
    ...account,
    confirmPassword: account.password,
  });
  ok("两次一致时放行", matched.success, matched.success ? "" : JSON.stringify(matched.error.issues));
  ok(
    "输出里不含确认密码",
    matched.success && !("confirmPassword" in matched.data),
  );

  const mismatched = registerFormSchema.safeParse({
    ...account,
    confirmPassword: "another-password",
  });
  const issue = mismatched.success ? undefined : mismatched.error.issues[0];
  ok("两次不一致时拒绝", !mismatched.success);
  ok(
    "错误指向确认密码字段",
    issue?.path.join(".") === "confirmPassword",
    issue ? issue.path.join(".") : "无 issue",
  );
  ok(
    "错误用的就是共享提示语",
    issue?.message === PASSWORD_MISMATCH_MESSAGE,
    issue?.message,
  );

  section("二、OOBE 管理员表单");
  const oobe = oobeAdminSchema.safeParse({
    ...account,
    confirmPassword: account.password,
    acceptTerms: "on",
  });
  ok("两次一致且勾选协议时放行", oobe.success, oobe.success ? "" : JSON.stringify(oobe.error.issues));
  ok(
    "输出里既不含确认密码也不含协议勾选",
    oobe.success && !("confirmPassword" in oobe.data) && !("acceptTerms" in oobe.data),
  );

  const oobeMismatch = oobeAdminSchema.safeParse({
    ...account,
    confirmPassword: "another-password",
    acceptTerms: "on",
  });
  const oobeIssue = oobeMismatch.success ? undefined : oobeMismatch.error.issues[0];
  ok("OOBE 两次不一致时拒绝", !oobeMismatch.success);
  ok(
    "OOBE 的错误也指向确认密码字段",
    oobeIssue?.path.join(".") === "confirmPassword",
    oobeIssue ? oobeIssue.path.join(".") : "无 issue",
  );

  const oobeNoTerms = oobeAdminSchema.safeParse({
    ...account,
    confirmPassword: account.password,
  });
  ok("OOBE 未勾选协议时仍拒绝", !oobeNoTerms.success);

  section("三、业务 schema 未被牵连");
  const business = registerSchema.safeParse(account);
  ok("registerSchema 仍只要四个字段", business.success);
  ok(
    "registerSchema 的输出正好四个键",
    business.success && Object.keys(business.data).sort().join(",") === "email,nickname,password,username",
    business.success ? Object.keys(business.data).sort().join(",") : "",
  );
  const businessWithExtra = registerSchema.safeParse({
    ...account,
    confirmPassword: "x",
  });
  ok("多余字段按 zod 默认剥掉，不报错", businessWithExtra.success);
  ok(
    "剥掉之后输出里不含确认字段",
    businessWithExtra.success && !("confirmPassword" in businessWithExtra.data),
  );

  section("四、提示语只有一份来源");
  const hits: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
        continue;
      }
      if (!/\.(ts|tsx)$/.test(entry.name)) continue;
      if (readFileSync(full, "utf8").includes(PASSWORD_MISMATCH_MESSAGE)) {
        hits.push(relative(".", full));
      }
    }
  };
  walk("src");
  ok(
    "全库只有 password-constants.ts 出现该字面量",
    hits.length === 1 && hits[0].endsWith("password-constants.ts"),
    hits.join(", "),
  );

  console.log(`\n${pass} 通过 / ${fail} 失败`);
  process.exit(fail === 0 ? 0 : 1);
}

main();
