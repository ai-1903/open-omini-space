/**
 * 轮换全站主密钥（SYSTEM_KEY）。**应急路径，正常不跑。**
 *
 *   pnpm master:rotate              # 体检 → 生成新密钥 → 把密钥环各重包一份
 *   pnpm master:rotate --finish     # 确认过之后，删掉旧主密钥包的那些行
 *   pnpm master:rotate --status     # 只看现在是什么光景，什么都不改
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么是脚本，不是后台按钮
 * ══════════════════════════════════════════════════════════════════════════
 *
 * 因为流程的**第 3 步（改 `.env`）与第 4 步（重启）在主机上**。
 * 界面上放一个按钮，站长点了之后拿到的是一串密钥，然后还是要来主机上改文件 ——
 * 而**中间那段时间库里两种包法并存**，页面上没有任何东西能表达那个状态。
 *
 * 与 `pnpm mfa:reset` 同一个判断：**动作的另一半本来就在主机上，那入口就该在那儿。**
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 顺序不能反
 * ══════════════════════════════════════════════════════════════════════════
 *
 *   ① 体检        有解不开的就**停下**（轮换会把「暂时读不出来」变成「永远读不出来」）
 *   ② 重包并存    用新主密钥各包一份，**只新增、不删** ← 可回滚的全部依据
 *   ③ 改 .env + 重启  ← 由你在主机上做
 *   ④ 删掉旧的     `--finish`，**显式**一步，做完轮换才成立
 *
 * ⚠️ 第 ② 步做完**站点照旧正常运行**（旧的解旧行、新的解新行）。所以它随时可以
 * 停在中间：`.env` 写错了、重启起不来，改回去就是。
 *
 * ⚠️ 第 ④ 步不做完，轮换就等于没做 —— 判据是那句
 * **「旧钥还能解开任何东西，这把锁就没换。」**
 */

import "dotenv/config";

import { fingerprintOfMaterial } from "@/lib/identity/system-key";
import {
  dropPreviousMaster,
  getMasterState,
  prepareMasterRotation,
} from "@/lib/services/master-rotation";

function section(title: string) {
  console.log(`\n${title}`);
}

/** 体检报告。⚠️ 有坏行时返回 `false` —— 调用方据此决定要不要往下走。 */
async function reportHealth(): Promise<boolean> {
  const state = await getMasterState();

  section("现在是什么光景");

  if (!state.current) {
    console.log("  主密钥：**没配置**（.env 里没有 SYSTEM_KEY）");
  } else {
    console.log(
      `  主密钥：v${state.current.version} · ${state.current.chars} 字符 · 指纹 ${state.current.fingerprint}`,
    );
  }

  console.log(`  密钥环里出现过的版本：${state.versions.join("、") || "（空表）"}`);
  console.log(
    `  密钥环：${state.health.totalKeys} 把钥匙 / ${state.health.totalRows} 行`,
  );

  if (state.health.lostKeys.length > 0) {
    console.log(`  体检：✗ **有 ${state.health.lostKeys.length} 把钥匙一行都打不开**`);

    for (const key of state.health.lostKeys) {
      console.log(
        `      · ${key.keyId}（${key.rows.map((r) => `${r.wrapKind}/${r.wrappedBy}`).join("、")}）`,
      );
    }

    return false;
  }

  console.log("  体检：✓ 每一把钥匙都拿得到");

  /*
    ⚠️ 这一段**不是**坏消息，所以措辞不能像坏消息 —— 它恰恰是轮换进行中的样子。
    见 `lib/keyring/index.ts` 里 `auditKeyring` 那段「判据是钥匙还拿得到吗」。
  */
  if (state.health.unopenableRows > 0) {
    console.log(
      `      （另有 ${state.health.unopenableRows} 行当前这个进程开不了 —— ` +
        "同一个代号另有行打得开，那是轮换期间的正常状态）",
    );
  }

  return true;
}

async function main() {
  const args = process.argv.slice(2);

  /* ---- --status：只看，不改 -------------------------------------------- */

  if (args.includes("--status")) {
    await reportHealth();

    const state = await getMasterState();
    if (state.versions.length > 1) {
      section("⚠️ 有一轮轮换停在中间");
      console.log(
        `  库里同时存在 ${state.versions.join(" 与 ")} 两种包法。\n` +
          "  那本身不是错误 —— 但它意味着「旧的还没删」，而删除是最后一步。\n" +
          "  确认 .env 已经换成新的、站点正常之后，跑 `pnpm master:rotate --finish`。",
      );
    }

    return;
  }

  /* ---- --finish：删掉旧的那一代 ---------------------------------------- */

  if (args.includes("--finish")) {
    const healthy = await reportHealth();

    if (!healthy) {
      console.error("\n✗ 体检没过，不往下走。");
      process.exit(1);
    }

    const state = await getMasterState();

    /*
      ⚠️ 「要删哪一代」**不用问**，从库里推出来：出现在 `wrapped_by` 里、
      而**不是** `.env` 里那一版的，就是上一代。

      这样比让站长敲一个版本号安全得多 —— 他敲错一位，删的就是**当前**那一代。
      （服务层还有一道检查挡着这种情况，但在这里就不给它发生的机会。）
    */
    const stale = state.versions.filter(
      (tag) => tag !== `v${state.current?.version ?? 0}`,
    );

    if (stale.length === 0) {
      console.log("\n✓ 没有要删的 —— 库里只有当前这一代主密钥包的行，轮换已经完成。");
      return;
    }

    section(`将要删掉 ${stale.join("、")} 包的那些行`);

    for (const tag of stale) {
      const version = Number.parseInt(tag.replace(/^v/, ""), 10);
      const result = await dropPreviousMaster(version);

      if (!result.ok) {
        console.error(`\n✗ 删 ${tag} 被拒：${result.message}`);
        process.exit(1);
      }

      console.log(`  ✓ ${tag}：删了 ${result.data.deleted} 行`);
    }

    console.log(
      "\n✓ 轮换完成 —— 旧那把主密钥现在解不开任何东西了。\n" +
        "  建议把这台机器上的旧密钥材料（备份、笔记）一并销毁。",
    );

    return;
  }

  /* ---- 默认：体检 → 生成 → 重包并存 ------------------------------------ */

  const healthy = await reportHealth();

  if (!healthy) {
    console.error(
      "\n✗ 体检没过，**一个字节都没动**。\n" +
        "  轮换会把「暂时读不出来」变成「永远读不出来」—— 先弄明白那几行\n" +
        "  为什么打不开（高级保护下未解锁？主密钥对不上？），再来。",
    );
    process.exit(1);
  }

  section("准备轮换");

  const prepared = await prepareMasterRotation();

  if (!prepared.ok) {
    console.error(`\n✗ ${prepared.message}`);
    process.exit(1);
  }

  const { newKey, version, rewrapped, skipped } = prepared.data;

  console.log(`  ✓ 已用新主密钥重包 ${rewrapped} 行（跳过 ${skipped} 行：它们已经是新的了）`);
  console.log("");
  console.log("  ⚠️ 此刻**站点照旧正常运行** —— 旧的解旧行、新的解新行，两条路都通。");

  section("接下来（按顺序做）");

  console.log("  ① 把下面这一行写进 `.env`（**替换**原来那一行，别新增）：");
  console.log("");
  console.log(`     SYSTEM_KEY=${newKey}`);
  console.log("");
  console.log("  ② 重启让新密钥生效：");
  console.log("");
  console.log("     docker compose up -d --force-recreate app        # 开发栈");
  console.log("     docker compose -f docker-compose.prod.yml up -d --force-recreate app   # 正式栈");
  console.log("");
  console.log("  ③ 确认站点正常（能登进后台、密钥值读得出来），然后：");
  console.log("");
  console.log("     pnpm master:rotate --finish");
  console.log("");
  console.log(
    "  ⚠️ **③ 做完之前不要删旧的** —— 旧行还在，所以「改错了」随时可以改回去。",
  );
  console.log(
    "  ⚠️ 先把上面那一串存到安全的地方再动手：**它只显示这一次**，服务端没有副本。",
  );
  console.log("");
  console.log(`  核对用指纹（重启后 \`--status\` 应当显示 v${version} 与它）：`);
  console.log(`     ${fingerprintOfMaterial(newKey.slice(newKey.indexOf(":") + 1))}`);
}

main().catch((error) => {
  console.error("✗ 出错了：", error);
  process.exit(1);
});
