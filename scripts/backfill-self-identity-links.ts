/**
 * 主站模式下存量用户的自我绑定回填。
 *
 *   NODE_OPTIONS=--conditions=react-server npx tsx scripts/backfill-self-identity-links.ts [--apply]
 *
 * 做的事：给尚未 `identity_links` 行的账号，补上一行「绑到本站自身」的记录
 * （`remote_issuer = selfIssuer()`、`remote_subject = users.sso_id`）。如此从从站
 * 切回主站的存量账号不会在缓冲期到期后被要求「再绑一次」，而该次绑定实际上只是
 * 绕回本站的同一趟登录。
 *
 * ── 默认 dry-run
 * 不带 `--apply` 时只读取、只计数：扫到多少人、其中多少人还没绑。要真写必须显式加参数。
 * 与其它回填脚本同一条口径 —— 一条会写库的命令，误执行一次的代价不该由「记得加参数」
 * 来承担。
 *
 * ── 可重复执行
 * 判据完全来自库里的现状（谁的 `identity_links` 里无本站该行），不依赖内存标记。
 * 执行第二次时「待补」为 0、写入为 0。
 *
 * ── 只在主站模式做
 * 身份中心关着、或者本站是从站时，脚本只报告原因、不写库。从站的绑定行要由远端
 * OIDC 回调写（该才带着远端给的 subject），凭空补一行等于伪造身份。
 *
 * 真正干活的函数在 `lib/identity/binding.ts` —— 与登录钩子
 * （`ensureSelfIdentityLink()`）共用同一份判据与同一条写入路径。脚本本层只负责把
 * 结果打印成人能读的样子：「登录时能补」与「命令行能补」分成两份实现的话，迟早会
 * 在判据上分叉，而该类分叉无人能回答「到底还差几个人」。
 */

import "dotenv/config";

import { backfillSelfIdentityLinks } from "@/lib/identity/binding";

function readFlag(name: string): boolean {
  return process.argv.includes(`--${name}`);
}

/** 不适用的原因与对应的一句话说明。 */
const REASONS = {
  "identity-disabled": "统一身份中心当前未启用，不需要绑定。",
  "role-not-hub": "本站当前是从站，绑定行由远端 OIDC 回调写入，本脚本不处理。",
 "issuer-missing": "本站尚无可用 issuer（身份中心自身的凭据未配置）。",
} as const;

async function main(): Promise<void> {
  const apply = readFlag("apply");

  const result = await backfillSelfIdentityLinks({ apply });

  console.log(
    `模式：${apply ? "写入（--apply）" : "试运行（默认，不写库）"}`,
  );

  if (!result.eligible) {
    console.log(
      `不适用：${result.reason === null ? "未知原因" : REASONS[result.reason]}`,
    );
    return;
  }

  console.log(`自身 issuer：${result.issuer}`);
  console.log(
    `范围：扫描 ${result.scanned} 个账号（不含已注销）；其中 ${result.missing} 个尚未绑定。`,
  );

  if (!apply) {
    if (result.missing > 0) {
      console.log("加 --apply 才会真的写入。");
    } else {
      console.log("全部账号都已绑定，无需回填。");
    }

    return;
  }

  console.log(`结果：本次新建 ${result.created} 条绑定记录。`);

  /*
 写入之后重新数一次剩余：`created` 是数据库真的收下的行数，而
    `missing - created` 可能是并发插入/冲突造成的差额。用同一个函数再读一遍
    才是「现在还有几个没绑」的答案，而不是拿两个数相减去猜。
  */
  const after = await backfillSelfIdentityLinks({ apply: false });

  if (after.missing > 0) {
    console.log(`仍有 ${after.missing} 个账号未绑定，再执行一次（本脚本幂等）。`);
    process.exitCode = 1;
  } else {
    console.log("剩余未绑定：0。");
  }
}

main()
  .then(() => process.exit(process.exitCode ?? 0))
  .catch((error) => {
    console.error("\n回填失败：", error);
    process.exit(1);
  });
