/**
 * 清掉某个账号的**全部第二因素**（Passkey + 双重验证 + 恢复码）。
 *
 *   pnpm mfa:reset <用户名或邮箱>          # 会先列清要删什么、要你确认
 *   pnpm mfa:reset <用户名或邮箱> --yes    # 不问，直接做
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它存在，是因为后台那条路会在某一刻走不通
 * ══════════════════════════════════════════════════════════════════════════
 *
 * 后台用户管理里已经有「清除 Passkey」与「清除双重验证」两个动作。它们的**前置**
 * 是「你得先登进后台」—— 而登进后台要过第二因素。
 *
 * 所以当那个人的第二因素**全部**失灵时（手机丢了、Passkey 在旧机器上、恢复码
 * 也找不到了），后台那两个按钮**正需要他去点，而他又正是点不到的那个人**。
 * 站主 2026-09-12 把这件事定成必须有个出口，冰糖原话：
 *
 *   > 「要进后台才能重置 2FA、而进后台要先过 2FA」是个死循环。
 *
 * 这个脚本就是那个出口：**它不需要登录任何账号。**
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 「不需要登录」这件事靠什么兜住
 * ══════════════════════════════════════════════════════════════════════════
 *
 * 靠**主机访问权**。能跑这个脚本的人，本来就能直接改数据库、读 `.env`、
 * 重启服务 —— 拦在这里只是让人绕过它去改库，而不是让人做不到。
 *
 * 所以它**不做鉴权**（与 `lib/identity/mfa/admin.ts` 顶部那段一致：
 * 「这一层不做鉴权，每一个调用点都必须做」—— 这里那个调用点的授权就是
 * 「你有宿主机」）。
 *
 * ⚠️ 但它**必须留痕**，而且**必须让人停一下**：
 *
 *   - 留痕：它是一次**安全等级下降**（少了一道因素），而事后只有审计日志能回答
 *     「这是什么时候、因为什么发生的」。落的是
 *     `identity.secondFactorClearedByAdmin`，与后台那两个动作同一个类型。
 *   - 停一下：默认**要确认**。`--yes` 是给「已经确认过了、正在把它写进
 *     一次运维脚本」的场合用的，不是默认路径。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它与后台那两个动作**共用一个实现**，不共用同一个入口
 * ══════════════════════════════════════════════════════════════════════════
 *
 * 都走 `clearSecondFactorFor()`（`lib/identity/mfa/admin.ts`）。两份实现迟早会
 * 分叉，而分叉的形状特别难发现：脚本清得掉的、后台清不掉（或者反过来），
 * 而两边都「看起来在跑」。
 *
 * 产品语义仍然是两个：后台要的是「清哪一样说哪一样」，这个脚本要的是
 * 「一次清干净」。
 */

import "dotenv/config";

import { createInterface } from "node:readline/promises";

import { clearSecondFactorFor } from "@/lib/identity/mfa/admin";
import { findUserByLogin } from "@/lib/services/users";

/** 脚本这一侧的「操作者」。不进权限判断，只进审计 —— 见文件头。 */
function actorLabel(): string {
  /*
    ⚠️ 记成 `cli:<系统用户名>` 而不是某个账号 id，是**刻意的**：

    这一层的操作者**不是站内任何一个账号** —— 他是能在主机上执行命令的人。
    硬塞一个账号 id 进去，事后读审计的人会以为「是某某登录后做的」，
    而那恰好是这件事不成立的前提。
  */
  return `cli:${process.env.USER ?? process.env.LOGNAME ?? "unknown"}`;
}

async function confirm(question: string): Promise<boolean> {
  /*
    ⚠️ 只在**真的连着终端**时才问。

    `pnpm mfa:reset x < /dev/null` 或者被别的脚本调用时，`question()` 会拿到
    一个立即的 EOF，而那种情况下的答案多半不是「是」。所以这里显式判一次：
    不是 TTY 就**当作没确认**，让调用方去加 `--yes` —— 那一步是有意留的摩擦。
  */
  if (!process.stdin.isTTY) return false;

  const rl = createInterface({ input: process.stdin, output: process.stdout });

  try {
    const answer = await rl.question(question);
    return /^y(es)?$/i.test(answer.trim());
  } finally {
    rl.close();
  }
}

async function main() {
  const args = process.argv.slice(2);
  const skipPrompt = args.includes("--yes") || args.includes("-y");
  const identifier = args.find((arg) => !arg.startsWith("-"));

  if (!identifier) {
    console.error(
      "用法：pnpm mfa:reset <用户名或邮箱> [--yes]\n" +
        "\n" +
        "  清掉那个账号的全部第二因素（Passkey + 双重验证 + 恢复码）。\n" +
        "  ⚠️ 它会记一条审计事件，而且默认要你确认一次。",
    );
    process.exit(2);
  }

  const user = await findUserByLogin(identifier);

  if (!user) {
    /*
      ⚠️ 找不到人时**不要**猜一个近似的（「你是不是要找 alice？」）——
      这个脚本的动作是「拿掉别人的第二因素」，按一个拼错的名字去清别人的凭据
      是这个脚本能犯的最坏的错。宁可让他回去把名字抄准。
    */
    console.error(`✗ 没有找到账号「${identifier}」（按用户名或邮箱，都不区分大小写）。`);
    process.exit(1);
  }

  const label = `${user.username}（${user.email ?? "无邮箱"}，uid ${user.uid}）`;

  console.log(`账号：${label}`);
  console.log("将要清除：");
  console.log("  · 全部 Passkey");
  console.log("  · 双重验证（TOTP）");
  console.log("  · 全部恢复码");
  console.log("");
  console.log("⚠️ 这是一次安全等级下降 —— 那个人从此只需要口令就能登录。");
  console.log("   它会记一条审计事件，事件里写明操作者是 " + actorLabel() + "。");

  if (!skipPrompt) {
    console.log("");
    const agreed = await confirm("确认清掉？(y/N) ");

    if (!agreed) {
      console.error(
        "\n✗ 没有确认，什么都没做。\n" +
          "  （如果这是从别的脚本里调用的，那个调用点要显式加 `--yes`。）",
      );
      process.exit(1);
    }
  }

  const result = await clearSecondFactorFor({
    userId: user.id,
    actorId: actorLabel(),
  });

  console.log("");
  console.log(`✓ 已清除「${user.username}」的第二因素：`);
  console.log(`  · Passkey ${result.removedPasskeys} 条`);
  console.log(
    `  · 双重验证 ${result.totpDisabled ? "已关闭" : "本来就没开"}`,
  );
  console.log(`  · 恢复码 ${result.recoveryCodesRemoved} 条`);
  console.log("");
  console.log("  接下来那个人用口令就能登录，进去之后应当立刻重新绑一次。");
}

main().catch((error) => {
  console.error("✗ 出错了：", error);
  process.exit(1);
});
