/**
 * 用户公开档案七列的密文回填。
 *
 *   NODE_OPTIONS=--conditions=react-server npx tsx scripts/backfill-user-protected-fields.ts [--apply] [--uid=N]
 *
 * ---
 *  默认是 dry-run，不写库
 * ---
 * 不带 `--apply` 时其只报告「哪一行、哪一列会被填」，以及将要写入的密文长什么样
 * （前缀与长度，不是全文）。要真写必须显式加 `--apply`：
 *
 *   --uid=N    只看/只处理该行（uid 是对外该数字编号）。用其在一行上确认行为。
 *   --apply    真的写。
 *
 * ---
 *  其改到什么，一目了然
 * ---
 * 只写 `users` 的七个 `*_enc` 列，而且只在「旧列有值、新列为空」时写。
 * 旧列（明文）一个字节都不碰 —— 该是本脚本最重要的性质：其不可能处理丢任何原文，
 * 最坏的结果只是某些密文没写上去，重新执行一次即可。
 *
 * 幂等：执行完再执行一次，报告里「将写入」为 0、剩余未回填为 0。
 * 断点续执行：判据是行自身的状态（哪几列空着），不依赖任何内存标记。
 */

import "dotenv/config";

import { backfillVerificationEmails } from "@/lib/email/verification";
import { backfillUserProtectedFields } from "@/lib/services/users";

function readFlag(name: string): boolean {
  return process.argv.includes(`--${name}`);
}

function readNumber(name: string): number | null {
  const prefix = `--${name}=`;
  const hit = process.argv.find((arg) => arg.startsWith(prefix));
  if (!hit) return null;

  const parsed = Number(hit.slice(prefix.length));
  return Number.isInteger(parsed) ? parsed : null;
}

async function main(): Promise<void> {
  const apply = readFlag("apply");
  const uid = readNumber("uid");

  /*
    真正干活的函数在 `lib/services/user-protected-fields.ts` 里，与「数据库需要
    更新」该按钮共用同一份实现。脚本本层只负责把结果打印成人能读的样子 ——
    「命令行能迁、按钮不能」本类分叉一旦出现，就无人能回答「到底还差几行」。
  */
  const result = await backfillUserProtectedFields({
    apply,
    uid: uid ?? undefined,
  });

  /*
    验证行该域在另一张表上（短命行，但同样要能迁：不然其会把后台拦在门前最多
    30 分钟）。其走的是同一个形状的回填函数，不是本脚本里另写的一段。
  */
  const verification = await backfillVerificationEmails({
    apply,
    uid: uid ?? undefined,
  });

  console.log(
    `模式：${apply ? "写入（--apply）" : "试运行（默认，不写库）"}` +
      `${uid === null ? "" : `  目标：uid=${uid}`}`,
  );
  console.log(
    `范围：${result.scanned} 行；只写 *_enc 列，旧列一个字节都不碰。`,
  );

  for (const plan of result.plans) {
    if (apply) {
      console.log(`  uid=${plan.uid} 已补 ${plan.pending.join("/")}`);
      continue;
    }

    console.log(`  uid=${plan.uid} 待补 ${plan.pending.join("/")}  ${plan.preview}`);
  }

  for (const plan of verification.plans) {
    console.log(
      apply
        ? `  验证行 ${plan.id} 已补地址密文`
        : `  验证行 ${plan.id} 待补地址密文 ${plan.preview}`,
    );
  }

  const remaining = result.remaining + verification.remaining;

  console.log(
    `\n结果：${apply ? `写入 ${result.written} 行用户` : `将写入 ${result.plans.length} 行用户`}` +
      `、${apply ? `写入 ${verification.written} 行验证` : `将写入 ${verification.plans.length} 行验证`}` +
      `，跳过 ${result.skipped} 行，剩余未回填 ${remaining} 条（用户 ${result.remaining} + 验证 ${verification.remaining}）。`,
  );

  if (!apply && remaining > 0) {
    console.log("加 --apply 才会真的写入。");
  }

  if (apply && remaining > 0) {
    console.log(" 仍有未回填的条目 —— 再执行一次（本脚本幂等）。");
    process.exitCode = 1;
  }
}

main()
  .then(() => process.exit(process.exitCode ?? 0))
  .catch((error) => {
    console.error("\n回填失败：", error);
    process.exit(1);
  });
