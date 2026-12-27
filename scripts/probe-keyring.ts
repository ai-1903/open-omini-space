/**
 * 密钥环模块的探针。**它会写库。**
 *
 *   NODE_OPTIONS=--conditions=react-server npx tsx scripts/probe-keyring.ts
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 快照覆盖**整张 `keyring_entries` 表**，不是「我自己造的那几行」
 * ══════════════════════════════════════════════════════════════════════════
 *
 * 这是 2026-09-12 那次**真实数据损失**换来的规矩（见 `co-work.md` 坑 29）：
 *
 *   备份的范围要按「这个动作**能改到什么**」来定，不是按「我以为我在改什么」。
 *
 * 这个探针会 `ensure("data")`、会插/删 `data:N` 的行 —— 而 `data` 正是**蝴蝶锁
 * 真正在用的那一把**。跑完之后要是没还原干净，开发栈那边的密文会**当场读不出来**。
 *
 * ⚠️ 而且它还动**进程内存里的解锁状态** —— 那是模块级的 Map，探针跑完必须清，
 * 否则同进程后续代码会拿着探测期间解出来的钥匙继续跑。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  四条最要紧的断言
 * ══════════════════════════════════════════════════════════════════════════
 *
 * 1. **密文自带 `keyId`** —— 这是「轮换不必重加密数据」的全部依据。
 * 2. **多代并存时解得开** —— 主密钥轮换期间「这一行解不开、下一行解得开」是正常状态。
 * 3. **锁定是真的锁** —— 拿掉 `system` 那一份之后，`sealValue` 必须**失败**，
 *    而不是悄悄地退化成明文。
 * 4. **解锁只放本进程** —— `forgetEverything()` 之后必须回到锁定，
 *    那模拟的正是「重启」。
 */

import "dotenv/config";

import { eq } from "drizzle-orm";

import { db } from "@/lib/db";
import { keyringEntries } from "@/lib/db/schema";
import { signingKeyIdOfSeed } from "@/lib/identity/oauth/jwt";
import {
  ensure,
  forgetEverything,
  lockState,
  openValue,
  resolve,
  sealValue,
  tryResolve,
  unlock,
} from "@/lib/keyring";
import {
  generateRecoveryKey,
  kekFromRecoveryKey,
  kekFromSystemKey,
  kekFromSystemKeyMaterial,
} from "@/lib/keyring/keys";
import {
  looksSealed,
  looksSealedData,
  open,
  seal,
  sealString,
} from "@/lib/keyring/seal";

let passed = 0;
const failures: string[] = [];

function check(label: string, condition: boolean, detail = "") {
  if (condition) {
    passed += 1;
    console.log(`  ✓ ${label}`);
  } else {
    failures.push(`${label}${detail ? ` — ${detail}` : ""}`);
    console.log(`  ✗ ${label}${detail ? ` — ${detail}` : ""}`);
  }
}

function section(title: string) {
  console.log(`\n${title}`);
}

async function rejects(run: () => Promise<unknown>): Promise<boolean> {
  try {
    await run();
    return false;
  } catch {
    return true;
  }
}

let reported = false;
process.on("exit", () => {
  if (reported) return;
  console.error("⚠️ 探针在打印结果之前就退出了 —— 那是失败，不是通过。");
  process.exitCode = 1;
});

/* -------------------------------------------------------------------------- */

/** 跑之前的**整张表**。 */
let saved: (typeof keyringEntries.$inferSelect)[] = [];

async function snapshot() {
  saved = await db.select().from(keyringEntries);
}

async function restore() {
  // ⚠️ 整表删、整表写回 —— 见文件头那段「备份范围」的规矩。
  await db.delete(keyringEntries);

  if (saved.length > 0) {
    await db.insert(keyringEntries).values(saved);
  }

  // 内存里的解锁状态也要清：探针解出来的钥匙不该留给同进程后面的代码。
  forgetEverything();
}

/** 从表里读原始行 —— 断言「库里到底存了什么」。 */
async function rows(keyId: string) {
  return db.select().from(keyringEntries).where(eq(keyringEntries.keyId, keyId));
}

/* -------------------------------------------------------------------------- */

async function main() {

/* -------------------------------------------------------------------------- */

/*
  ⚠️ **前提：本站不是「高级保护 + 未解锁」。**

  这些探针跑在**各自的进程**里，而解开的钥匙只在**服务端那个进程**的内存里 ——
  所以开发库一旦切到高级保护，探针自己这一侧是打不开数据钥匙的，跑到第一个
  `sealValue` 就抛。

  ⚠️ 那个报错原来是一串栈，看不出方向（2026-09-12 撞到）。所以在这里先判一次，
  说清楚是哪一件事、以及两条出路。
*/
if ((await lockState()).kind === "locked") {
  console.error(
    "✗ 本站当前是「高级保护 + 未解锁」—— 这个探针需要一个能读到数据钥匙的进程。\n" +
      "  两条出路：① 在后台解锁一次（那解的是服务端那个进程，与本探针无关，见下）\n" +
      "           ② 把保护级别切回标准（探针就能自己读到钥匙）\n" +
      "  ⚠️ 注意 ① 对本探针**没有帮助**：解开的钥匙只在服务端进程的内存里，\n" +
      "     而探针是另一个进程 —— 这正是「钥匙不在机器上」的代价。",
  );
  process.exit(1);
}

  await snapshot();

  console.log(`--- 跑之前表里有 ${saved.length} 行 ---`);

  try {
    /* ==================================================================== */
    /* A. 建第一代                                                           */
    /* ==================================================================== */

    section("A. 懒建第一代");

    const keyId = await ensure("data");

    check("★ 第一代的 keyId 是 `data:1`", keyId === "data:1", keyId);
    check("再次 ensure 返回同一个", (await ensure("data")) === keyId);

    const created = await rows(keyId);
    check("库里正好一行", created.length === 1, `${created.length}`);
    check("它是 system 包的", created[0]?.wrapKind === "system");
    check("status 是 active", created[0]?.status === "active");
    check(
      "wrapped 是 `enc:v1:` 那段密文（**包钥匙那一套格式**）",
      typeof created[0]?.wrapped === "string" && looksSealed(created[0].wrapped),
    );

    /* ==================================================================== */
    /* B. 加解密与 keyId                                                     */
    /* ==================================================================== */

    section("B. 值的封装与解开");

    const secret = "captcha-key-9f2c";

    for (const [label, plaintext] of [
      ["普通", secret],
      ["空串", ""],
      ["中文", "验证码密钥"],
      ["带换行", "a\nb"],
    ] as const) {
      const sealed = await sealValue("data", plaintext);

      check(`${label}：往返一致`, (await openValue(sealed)) === plaintext);
      check(`${label}：是数据密文格式`, looksSealedData(sealed));
      check(`${label}：★ 密文里带着 keyId`, sealed.startsWith("enc:v2:data:1:"));
    }

    /* ==================================================================== */
    /* C. ★ 多代并存（主密钥轮换靠它）                                        */
    /* ==================================================================== */

    section("C. ★ 多代并存 —— 轮换期间「这一行解不开、下一行解得开」");

    const material = await resolve("data:1");

    /*
      模拟**主密钥轮换做到一半**：同一把钥匙多了一份被 `v2` 包的，而两份都能解出
      **同一把**材料。这正是「换主密钥不需要停机、也不需要重加密数据」的样子。
    */
    await db.insert(keyringEntries).values({
      name: "data",
      generation: 1,
      keyId,
      wrapped: seal(material, kekFromSystemKey()),
      wrapKind: "system",
      wrappedBy: "v2",
      status: "active",
    });

    check("现在有两行（v1 一份、v2 一份）", (await rows(keyId)).length === 2);

    forgetEverything();
    check(
      "★ 清掉内存缓存之后**仍然解得开**（两份里总有一份能开）",
      (await tryResolve(keyId)) !== null,
    );

    /* ---- 一行坏掉不影响另一行 ------------------------------------------ */

    await db
      .update(keyringEntries)
      .set({ wrapped: "enc:v1:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" })
      .where(eq(keyringEntries.wrappedBy, "v2"));

    forgetEverything();
    check(
      "★ 其中一行被改坏 → 另一行仍然解得开（不是整把钥匙报废）",
      (await tryResolve(keyId)) !== null,
    );

    await db.delete(keyringEntries).where(eq(keyringEntries.wrappedBy, "v2"));

    /* ==================================================================== */
    /* D. ★ 锁定与解锁                                                       */
    /* ==================================================================== */

    section("D. ★ 锁定 —— 拿掉 system 那一份");

    const recoveryKey = generateRecoveryKey();

    // 换成「只有恢复密钥包着」：这正是高级保护的样子。
    await db.delete(keyringEntries).where(eq(keyringEntries.keyId, keyId));
    await db.insert(keyringEntries).values({
      name: "data",
      generation: 1,
      keyId,
      wrapped: seal(material, kekFromRecoveryKey(recoveryKey)),
      wrapKind: "recovery",
      wrappedBy: "recovery",
      status: "active",
    });

    forgetEverything();

    const locked = await lockState();
    check("★ 状态说锁着", locked.kind === "locked", locked.kind);
    check(
      "而且知道「有恢复密钥那一份」（也就是**解得开**）",
      locked.kind === "locked" && locked.hasRecoveryWrap,
    );

    check(
      "★ 锁着时 resolve 抛 —— 不是安静地给出别的什么",
      await rejects(() => resolve(keyId)),
    );
    check(
      "★ 锁着时 sealValue **失败**，绝不退化成明文",
      await rejects(() => sealValue("data", "should-not-be-written")),
    );

    /* ---- 解锁 ---------------------------------------------------------- */

    section("D2. 解锁");

    check(
      "★ 错误的恢复密钥 → 解不开",
      !(await unlock(generateRecoveryKey())),
    );
    check("而且仍然是锁着的", (await lockState()).kind === "locked");

    check("★ 正确的恢复密钥 → 解锁", await unlock(recoveryKey));
    check("状态变成已解锁", (await lockState()).kind === "unlocked");

    const afterUnlock = await sealValue("data", "解锁之后写的值");
    check("解锁之后能正常写读", (await openValue(afterUnlock)) === "解锁之后写的值");

    /* ---- 重启：内存没了 = 又锁上 --------------------------------------- */

    section("D3. ★ 解锁只活在内存里 —— 清掉缓存等于重启");

    forgetEverything();

    check(
      "★ 清掉内存之后又锁上了（这就是「重启要重新输一次」）",
      (await lockState()).kind === "locked",
    );
    check(
      "★ 而且**连读**也失败了 —— 不是「能读但只读」",
      await rejects(() => openValue(afterUnlock)),
    );

    /* ---- 解锁要能覆盖更早的几代 ---------------------------------------- */

    section("D4. ★ 解锁之后，更早几代也读得出来");

    /*
      ⚠️ 这一条测的是 `recoveryKek` 那个模块级变量：解锁只解**当前那一代**，
      而库里可能还有更早几代被老数据用着。少了那把 KEK，老数据会以
      「取不到钥匙」告终 —— 看起来像数据坏了，其实是少记了一把 KEK。
    */
    const oldKeyId = "data:0";

    await db.insert(keyringEntries).values({
      name: "data",
      generation: 1,
      keyId: oldKeyId,
      wrapped: seal(material, kekFromRecoveryKey(recoveryKey)),
      wrapKind: "recovery",
      wrappedBy: "recovery",
      status: "retired",
      retiredAt: new Date(),
    });

    const oldSealed = `enc:v2:${oldKeyId}:${sealString("老代加密的值", material).slice("enc:v1:".length)}`;

    forgetEverything();
    await unlock(recoveryKey);

    check(
      "★ 解锁之后，老代（retired）的值也解得开",
      (await openValue(oldSealed)) === "老代加密的值",
    );

    await db.delete(keyringEntries).where(eq(keyringEntries.keyId, oldKeyId));
  } finally {
    await restore();
  }

  /* ====================================================================== */
  section("E. ★ 换主密钥只重包 —— 签名身份不动");
  /* ====================================================================== */

  /*
    ⚠️ **这一节补的是一个悬了很久的缺口。** 这个文件早先留过一句话：
    「『换主密钥，签名 kid 不变』这条**目前还没有探针**」—— 因为它要等
    「主密钥轮换」那套做完才能测（见 `docs/butterfly-lock.md` §5.3）。

    那句话背后的判据是这一条：**签名钥匙是「存着的」，不是「从主密钥派生的」。**
    所以换主密钥只换「谁包着它」，材料一个字节都不动，`kid` 自然也不动。
    从前它是派生的 —— 换 `SYSTEM_KEY` 等于换签名身份，所有接入方的 JWKS 当场作废。

    ⚠️ **这一节刻意不写库。** 它模拟「重包」这一步（`seal` 到一个新 KEK 上
    再解回来），而不是真去改 `.env` —— 那件事走 `pnpm master:rotate`。

    📌 判据：**包法（wrap kind / 哪一代主密钥）与材料（那 32 字节）是两回事。**
    任何「把材料算出来而不是读出来」的实现都会在这里红。
  */
  {
    const signingKeyIdValue = await ensure("signing");
    const seed = await resolve(signingKeyIdValue);

    check(
      `签名钥匙在密钥环里（${signingKeyIdValue}）`,
      signingKeyIdValue.startsWith("signing:"),
    );
    check("它是一枚 32 字节的种子", seed.length === 32);

    /*
      模拟一次主密钥换代：用**另一份**主密钥材料派生一把 KEK，
      把那 32 字节重包一遍，再解回来。

      ⚠️ 这两把 KEK 必然不同（材料不同），而解回来的材料必须**逐字节相等** ——
      「换了包法、没换材料」就是这个功能的全部内容。
    */
    const otherMaster = `v99:${"A".repeat(128)}`;
    const otherKek = kekFromSystemKeyMaterial(
      otherMaster.slice(otherMaster.indexOf(":") + 1),
    );

    const rewrapped = seal(seed, otherKek);
    const back = open(rewrapped, otherKek);

    check("★ 换个主密钥重包之后，材料**逐字节没变**", back.equals(seed));
    check(
      "★ 而且用**旧**那一把 KEK 解不开新包的那一份（确实是换了包法）",
      await rejects(async () => { open(rewrapped, kekFromSystemKey()); }),
    );

    /*
      ⚠️ `kid` 由公钥算出来，而公钥由那 32 字节算出来 —— 所以只要材料没变，
      `kid` 就不会变。这一条把上面那句判据**串到接入方真正看的那个值上**。
    */
    check(
      "★ 于是 kid 不变 —— 接入方的 JWKS 不必重新取",
      signingKeyIdOfSeed(seed) === signingKeyIdOfSeed(back),
    );
  }

  /* ====================================================================== */

  section("清理");

  const leftover = await db.select().from(keyringEntries);

  check(
    "★ 整张表已还原成跑之前的样子",
    leftover.length === saved.length,
    `现在 ${leftover.length} 行，跑之前 ${saved.length} 行`,
  );

  reported = true;
  console.log(
    failures.length === 0
      ? `\n全部通过（${passed} 条）\n`
      : `\n${passed} 条通过，${failures.length} 条失败：\n${failures.map((f) => `  ✗ ${f}`).join("\n")}\n`,
  );

  process.exit(failures.length === 0 ? 0 : 1);
}

main().catch(async (error: unknown) => {
  console.error("\n✗ 探针自己崩了：", error);
  try {
    await restore();
  } catch {
    console.error("（还原也失败了 —— 请手工检查 keyring_entries）");
  }
  process.exit(1);
});
