/**
 * 「蝴蝶锁」接进设置读写那一层的探针。**它会写库。**
 *
 *   NODE_OPTIONS=--conditions=react-server npx tsx scripts/probe-settings-encryption-db.ts
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它的规矩
 * ══════════════════════════════════════════════════════════════════════════
 *
 * ⚠️ 它会把保护级别**真的切一遍**（标准 → 高级 → 标准）—— 那会改写
 * `keyring_entries` 里 `data` 那几行，也会顺手建出它们（`ensure()` 是懒建的）。
 *
 *   - 跑之前把**整张 `keyring_entries`**、所有 `secret` 设置的原始行、**以及那个
 *     对照项**记下来。
 *   - 跑完逐行写回原样，包括「原来是**没有**这一行」的状态。
 *   - ⚠️ **绝不动真实值**：试的那个 secret 用的是探针自己造的一串，
 *     原始内容从头到尾留在内存里，最后写回去。
 *
 * 这一点尤其要紧：这是**共享的开发库**，站主与另外两个 Agent 都在用。
 * 一个把别人的验证码密钥改成 `probe-...` 然后不还回去的探针，
 * 会让站主的登录突然一直失败，而原因在几个小时前的某一次跑测试里。
 *
 * ⚠️ 备份的范围按「**这个动作能改到什么**」来定（见 `co-work.md` 坑 29，
 * 那条是 2026-09-12 一次真实的密钥损失换来的）：切保护级别会改写密钥环，
 * 所以**整张密钥环表**都在快照里，而不只是探针自己插的那几行。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  四条最要紧的断言
 * ══════════════════════════════════════════════════════════════════════════
 *
 * 1. **`secret` 控件的值落库时是密文，读出来是明文。** 这是整个功能的全部意义。
 *
 * 2. **非 `secret` 控件的值原样落库。** 加密层写宽了（比如按「键名里有没有
 *    secret」判）会把普通设置也加密，而那一页会显示出一串 base64 ——
 *    站长没有任何办法知道发生了什么。
 *
 * 3. **数据永远加密。** 没有任何开关能让新值落库时变成明文 —— 从前的 `enabled`
 *    设置项已经删掉了，这一条防的是有人把它以别的形式加回来。
 *
 * 4. ★ **切保护级别时，库里那些密文一个字节都不动**，而钥匙材料也不换 ——
 *    换的只是「外面那层包装」。这是新语义的全部兑现：开关从 O(数据量) 变成 O(1)。
 */

import "dotenv/config";

import { eq, inArray } from "drizzle-orm";

import { db } from "@/lib/db";
import { forgetSettings } from "./lib-probe-settings-cache";
import {
  keyringEntries,
  siteSettings,
  type SiteSetting,
} from "@/lib/db/schema";
import { forgetEverything, lockState } from "@/lib/keyring";
import { isWellFormedRecoveryKey } from "@/lib/keyring/keys";
import { looksSealedData } from "@/lib/keyring/seal";
import {
  SECRET_CONTROLS,
  SETTINGS,
  getDescriptor,
} from "@/lib/settings/registry";
import {
  getSettingValue,
  listSettings,
  upsertSetting,
} from "@/lib/services/settings";
import {
  disableAdvancedProtection,
  enableAdvancedProtection,
  ensureUnlockPath,
  getLockState,
  getProtectionState,
  isLocked,
  unlockWithRecoveryKey,
} from "@/lib/services/settings-encryption";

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

/** 断言某段代码会抛。锁定时读加密设置**必须**抛 —— 那是「前台必须 401」的理由。 */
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

const PROBE_SECRET = `probe-secret-${Date.now().toString(36)}`;

/** 被拿来当试验品的那个 `secret` 控件设置项。 */
const target = SETTINGS.find((descriptor) =>
  SECRET_CONTROLS.has(descriptor.control),
);

/** 一个**不是** secret 的对照项 —— 它落库必须原样。 */
const control = SETTINGS.find(
  (descriptor) =>
    descriptor.control === "text" &&
    descriptor.exposure === "public" &&
    !SECRET_CONTROLS.has(descriptor.control),
);

/**
 * 解锁页那一段随机串所在的设置项。
 * ⚠️ 与 `lib/services/settings-encryption.ts` 里的 `UNLOCK_PATH_KEY` **刻意重复**：
 * 探针要能独立地把它纳入快照，而不是去问那个模块借常量（借了就等于用被测对象的一半
 * 去保护另一半）。
 */
const UNLOCK_PATH_KEY = "security.encryption.unlockPath";

/** 直接读原始行 —— 断言「库里到底存了什么」，不看函数返回什么。 */
async function rawRow(key: string) {
  const [row] = await db
    .select()
    .from(siteSettings)
    .where(eq(siteSettings.key, key))
    .limit(1);

  return row ?? null;
}

/* -------------------------------------------------------------------------- */
/* 快照与还原                                                                  */
/* -------------------------------------------------------------------------- */

let savedSettings: SiteSetting[] = [];
let savedKeyring: (typeof keyringEntries.$inferSelect)[] = [];
let fixtureKeys: string[] = [];

/**
 * 快照 = **所有 `secret` 设置行** + **整张密钥环表**。
 *
 * ⚠️ 少了任何一半都会留下一个「密钥被自己的探针删掉」的场景（见文件头那段），
 * 而那种故障不报错：只是某些值从此读不出来。
 */
async function snapshot() {
  const keys = new Set<string>();

  for (const row of await listSettings()) {
    const descriptor = getDescriptor(row.key);
    if (descriptor && SECRET_CONTROLS.has(descriptor.control)) keys.add(row.key);
  }

  /*
    ⚠️ **对照项那一行也要记**，否则它会被探针改掉而且还不回去。

    这一条是 2026-09-12 从一个真实的残留里发现并补上的：B 节为了证明「非 secret
    的值不该被加密」会往**一个真实的公开设置**里写一个探针值（对照项必须带描述符、
    必须不是 secret，才能证明判据是控件类型而不是别的），而**旧版的快照只记
    `secret` 行** —— 于是那一行从来没被还原过。

    症状很隐蔽：那个设置是 `site.title`，所以跑过这个探针之后**站点的名字会变成
    `probe-control-…`**，而探针自己那几条「已还原」的断言**照样全绿**
    （它们只检查快照里的那些键）。发现它是因为去看设置页时页头写着探针值。
  */
  if (control) keys.add(control.key);

  /*
    ⚠️ **那一行解锁地址也要记** —— 它会**被探针改到**。

    C2 节要证明「解锁成功之后地址换了一串」（站主定的「用完就丢」），
    而换地址就是写这一行。不记它的话，开发库上那一段地址会被探针换掉而且还不回去 ——
    与上面 `site.title` 那次一模一样的形状，只是这次没有页面会显示它，
    所以**不会有任何东西提醒你**。
  */
  keys.add(UNLOCK_PATH_KEY);

  fixtureKeys = [...keys];

  if (fixtureKeys.length > 0) {
    savedSettings = await db
      .select()
      .from(siteSettings)
      .where(inArray(siteSettings.key, fixtureKeys));
  }

  savedKeyring = await db.select().from(keyringEntries);
}

async function restore() {
  /*
    ⚠️ 密钥环整表删、整表写回 —— 理由与 `probe-keyring` 逐字相同：
    这个探针会改写 `data` 那几行，而它正是蝴蝶锁真正在用的那一把。
  */
  await db.delete(keyringEntries);

  if (savedKeyring.length > 0) {
    await db.insert(keyringEntries).values(savedKeyring);
  }

  if (fixtureKeys.length > 0) {
    await db.delete(siteSettings).where(inArray(siteSettings.key, fixtureKeys));
    forgetSettings();

    if (savedSettings.length > 0) {
      await db.insert(siteSettings).values(savedSettings);
      forgetSettings();
    }
  }

  // 探针解出来的钥匙不该留给同进程后面的代码。
  forgetEverything();
}

/** `data` 那一代现在有哪几种包法。 */
async function dataWrapKinds(keyId: string): Promise<string[]> {
  const rows = await db
    .select()
    .from(keyringEntries)
    .where(eq(keyringEntries.keyId, keyId));

  return rows.map((row) => row.wrapKind).sort();
}

/** 当前那一代 `data` 钥匙的 keyId。取不到就 `null`。 */
async function currentDataKeyId(): Promise<string | null> {
  const [row] = await db
    .select()
    .from(keyringEntries)
    .where(eq(keyringEntries.name, "data"))
    .limit(1);

  return row?.keyId ?? null;
}

/**
 * 库里所有**密文**行的原始值 —— 「切保护级别时数据动不动」比对的就是它。
 *
 * ⚠️ **只收密文行**，不是「快照里所有行」。`fixtureKeys` 现在也含那个解锁地址，
 * 而它**是会变的**（解锁成功就换一串）—— 把它算进来，这条断言会因为一个
 * 与「数据」无关的值而红，而那种红会让人去查错方向。
 * 这条是加解锁那一节时当场踩出来的。
 */
async function secretCiphertexts(): Promise<Map<string, unknown>> {
  const rows = await db
    .select({ key: siteSettings.key, value: siteSettings.value })
    .from(siteSettings)
    .where(inArray(siteSettings.key, fixtureKeys.length > 0 ? fixtureKeys : [""]));

  return new Map(
    rows
      .filter(
        (row) => typeof row.value === "string" && looksSealedData(row.value),
      )
      .map((row) => [row.key, row.value] as const),
  );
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

  if (!target || !control) {
    console.error("✗ 找不到合适的试验品设置项，探针无法进行。");
    process.exit(1);
  }

  console.log(`--- 试验品：${target.key}（控制：${control.key}）---`);

  await snapshot();

  try {
    /* ==================================================================== */
    /* A. 数据永远加密                                                       */
    /* ==================================================================== */

    section("A. ★ 数据永远加密 —— 没有开关能让它落库成明文");

    await upsertSetting({
      key: target.key,
      value: PROBE_SECRET,
      category: "security",
      exposure: "private",
    });

    const sealedRow = await rawRow(target.key);
    const sealedValue = String(sealedRow?.value ?? "");

    check(
      "★ secret 控件的值落库时是密文",
      looksSealedData(sealedValue),
      sealedValue.slice(0, 24),
    );
    check("★ 库里存的不是明文", sealedValue !== PROBE_SECRET);
    check("明文没有以任何形式出现在密文里", !sealedValue.includes(PROBE_SECRET));
    check(
      "密文自带「是哪一代钥匙」",
      /^enc:v2:data:\d+:/.test(sealedValue),
      sealedValue.slice(0, 24),
    );
    check(
      "★ 读回来是明文（应用代码看不到密文）",
      (await getSettingValue(target.key, "")) === PROBE_SECRET,
    );

    /* ==================================================================== */
    /* B. 不该加密的一律不加密                                                */
    /* ==================================================================== */

    section("B. 不该加密的一律不加密");

    const controlValue = `probe-control-${Date.now().toString(36)}`;

    await upsertSetting({
      key: control.key,
      value: controlValue,
      category: "general",
      exposure: "public",
    });

    check(
      "★ 非 secret 控件的值**原样**落库（加密层没有写宽）",
      (await rawRow(control.key))?.value === controlValue,
      String((await rawRow(control.key))?.value),
    );

    /*
      ⚠️ 这一条是数据丢失的防线：`secret` 控件的「空串 = 不修改」语义在 action 层
      实现，而这一层要是把空串加密成一串非空密文，那条语义当场失效 ——
      表现是「只想改别的字段，一保存密钥被覆盖成了一个空值」。
    */
    await upsertSetting({
      key: target.key,
      value: "",
      category: "security",
      exposure: "private",
    });

    check(
      "★ 空串原样落库，没有被加密成非空密文",
      (await rawRow(target.key))?.value === "",
      String((await rawRow(target.key))?.value),
    );

    const customKey = `probe.enc.custom${Date.now().toString(36)}`;
    const customValue = "看起来像个密钥但不是";

    await upsertSetting({
      key: customKey,
      value: customValue,
      category: "general",
      exposure: "private",
    });

    check(
      "★ 没有描述符的键**不加密**（否则界面上会显示一串 base64，而没人知道为什么）",
      (await rawRow(customKey))?.value === customValue,
      String((await rawRow(customKey))?.value),
    );

    await db.delete(siteSettings).where(eq(siteSettings.key, customKey));
    forgetSettings();

    // 把试验品的值放回去，后面还要用它。
    await upsertSetting({
      key: target.key,
      value: PROBE_SECRET,
      category: "security",
      exposure: "private",
    });

    /* ==================================================================== */
    /* C. ★ 标准 → 高级：数据与钥匙都不动，换的只是外面那层包装              */
    /* ==================================================================== */

    section("C. ★ 转成高级保护 —— 数据一个字节都不动");

    const beforeEach = await getProtectionState();
    const keyIdBefore = await currentDataKeyId();

    /*
      ⚠️ **前提：跑之前本站处于标准保护。** 高级保护下 `data` 那一代没有 `system`
      行，本探针拿不到解锁用的钥匙，也就没法从「转成高级」这个方向测起。
      （真要在高级保护下跑，得先有人解锁一次 —— 那属于第 5 项的锁定/解锁。）
    */
    check(
      "★ 前提：起点是标准保护（不成立时下面整节无从谈起）",
      beforeEach.level === "standard",
      beforeEach.level === "standard"
        ? ""
        : "本站现在是高级保护 —— 先解锁一次再跑，或者把这一节当没测",
    );
    check("此刻密钥环里有 data 那一代", keyIdBefore !== null, String(keyIdBefore));

    const ciphertextsBefore = await secretCiphertexts();

    const raised = await enableAdvancedProtection();

    check("转成高级成功", raised.ok, raised.ok ? "" : raised.message);

    if (!raised.ok || !keyIdBefore) {
      console.error("✗ 转成高级失败，后面的断言无从谈起。");
      return;
    }

    check(
      "★ 返回的恢复密钥形状对（五组）",
      isWellFormedRecoveryKey(raised.data.recoveryKey),
      raised.data.recoveryKey,
    );

    const afterRaise = await getProtectionState();
    check("★ 级别变成高级保护", afterRaise.level === "advanced", afterRaise.level);

    check(
      "★ `data` 那一代现在只剩 recovery 一行（system 行被摘掉了）",
      JSON.stringify(await dataWrapKinds(keyIdBefore)) === JSON.stringify(["recovery"]),
      (await dataWrapKinds(keyIdBefore)).join(" + "),
    );

    check(
      "★ 库里那些密文**逐字节没动**",
      JSON.stringify([...ciphertextsBefore]) ===
        JSON.stringify([...(await secretCiphertexts())]),
    );
    check(
      "★ 仍然读得回来（换包法没有动数据，也没有动钥匙本身）",
      (await getSettingValue(target.key, "")) === PROBE_SECRET,
    );

    /* ==================================================================== */
    /* C2. ★ 锁定 —— 前台该 401 的那个状态                                   */
    /* ==================================================================== */

    section("C2. ★ 锁定 —— 模拟一次重启");

    /*
      `forgetEverything()` 清的正是**进程内存**里那把解开的钥匙与恢复密钥的 KEK ——
      也就是「重启之后」这个状态。这是唯一能可靠模拟它的办法：真去重启进程的话，
      探针自己也就没了。
    */
    const pathBeforeUnlock = await ensureUnlockPath();

    forgetEverything();

    check("★ 清掉内存之后就是锁定状态", await isLocked());

    const lockState = await getLockState();
    check(
      "锁定的细节里，恢复密钥那一份还在（这一把锁有救）",
      lockState.kind === "locked" && lockState.hasRecoveryWrap,
      lockState.kind,
    );

    /*
      ★★ 这一条是**整个「前台必须 401」的理由**：锁定时读一个加密设置会**抛**。
      少了它，前台那些页面会渲染成一堆读不出设置的空壳，而不是明确地停下来。
    */
    check(
      "★★ 锁定时读一个加密设置会抛（所以前台必须停下来，不能硬渲染）",
      await rejects(() => getSettingValue(target.key, "")),
    );

    /* ---- 解锁：错的要拒，而且拒绝之后仍然是锁的 ------------------------ */

    const badShape = await unlockWithRecoveryKey("这不是一枚恢复密钥");
    check(
      "形状不对 → VALIDATION，并说清它该长什么样",
      !badShape.ok && badShape.code === "VALIDATION",
      badShape.ok ? "竟然通过了" : badShape.code,
    );

    const wrongUnlock = await unlockWithRecoveryKey("0000-0000-0000-0000-0000");
    check(
      "★ 形状对但内容错 → FORBIDDEN",
      !wrongUnlock.ok && wrongUnlock.code === "FORBIDDEN",
      wrongUnlock.ok ? "竟然通过了" : wrongUnlock.code,
    );
    check("★ 被拒之后**仍然是锁的**（失败的解锁不能有副作用）", await isLocked());

    /* ---- 用正确的密钥解开 ---------------------------------------------- */

    const unlocked = await unlockWithRecoveryKey(raised.data.recoveryKey);
    check("★ 正确的恢复密钥 → 解锁成功", unlocked.ok, unlocked.ok ? "" : unlocked.message);

    check("★ 解锁之后不再是锁定状态", !(await isLocked()));
    check(
      "★ 解锁之后那个值又读得回来了（这一整条链路才是「解锁」）",
      (await getSettingValue(target.key, "")) === PROBE_SECRET,
    );

    /*
      ★ 「用完就丢」—— 站主 2026-09-12 定：那一段地址是临时的，解锁之后就换掉，
      于是偷看到它的人手上那份当场作废。
    */
    const pathAfterUnlock = await ensureUnlockPath();
    check(
      "★ 解锁成功之后那一段地址换了一串（用完就丢）",
      pathAfterUnlock !== pathBeforeUnlock,
      `${pathBeforeUnlock} → ${pathAfterUnlock}`,
    );

    /* ==================================================================== */
    /* D. ★ 高级 → 标准：验证恢复密钥，然后那枚密钥作废                       */
    /* ==================================================================== */

    section("D. ★ 转回标准保护");

    const wrongShape = await disableAdvancedProtection("这不是一枚恢复密钥");
    check(
      "★ 形状不对 → 拒绝，并说清楚它该长什么样",
      !wrongShape.ok && wrongShape.code === "VALIDATION",
      wrongShape.ok ? "竟然通过了" : wrongShape.code,
    );

    const wrongKey = await disableAdvancedProtection("0000-0000-0000-0000-0000");
    check(
      "★ 形状对但内容错 → 拒绝（FORBIDDEN）",
      !wrongKey.ok && wrongKey.code === "FORBIDDEN",
      wrongKey.ok ? "竟然通过了" : wrongKey.code,
    );
    check(
      "★ 被拒之后**仍然是高级保护**（失败的切换不能有副作用）",
      (await getProtectionState()).level === "advanced",
    );
    check(
      "★ 被拒之后 system 行**没有被误插回去**",
      JSON.stringify(await dataWrapKinds(keyIdBefore)) === JSON.stringify(["recovery"]),
      (await dataWrapKinds(keyIdBefore)).join(" + "),
    );

    const lowered = await disableAdvancedProtection(raised.data.recoveryKey);
    check("正确的恢复密钥 → 转回成功", lowered.ok, lowered.ok ? "" : lowered.message);

    const afterLower = await getProtectionState();
    check("★ 级别变回标准保护", afterLower.level === "standard", afterLower.level);
    check(
      "★ `data` 那一代现在只剩 system 一行（恢复密钥那份被摘掉了）",
      JSON.stringify(await dataWrapKinds(keyIdBefore)) === JSON.stringify(["system"]),
      (await dataWrapKinds(keyIdBefore)).join(" + "),
    );

    /*
      ★ 这一条是「那枚密钥当场失效」的定义：它已经打不开任何东西了。
      少了它，「转回标准」可能只是把 system 行插回去、而把 recovery 行留着 ——
      那样站长手上那枚密钥仍然有效，而界面上已经告诉他「它作废了」。
    */
    /*
      ★「那枚密钥当场失效」的**定义**就是它包的那一行不在了 —— 也就是上面那条
      「只剩 system 一行」。这里补的是另一半：服务层不会在已经是标准保护时
      又空转一次（那会把 `data` 行重写一遍，而它与上面那条断言说的是两件事）。
    */
    const reused = await disableAdvancedProtection(raised.data.recoveryKey);
    check(
      "★ 已经是标准保护时再转一次 → 被拒，不重复动作",
      !reused.ok && reused.code === "VALIDATION",
      reused.ok ? "竟然通过了" : reused.code,
    );

    check(
      "★ 数据仍然一个字节没动，也仍然读得回来",
      JSON.stringify([...ciphertextsBefore]) ===
        JSON.stringify([...(await secretCiphertexts())]),
    );
    check(
      "★ 读回来的还是原值",
      (await getSettingValue(target.key, "")) === PROBE_SECRET,
    );
    check(
      "sealedCount 不是 0（数据永远加密，它不会因为开关回落）",
      afterLower.sealedCount > 0,
      `${afterLower.sealedCount} 个`,
    );
  } finally {
    await restore();
  }

  /* ====================================================================== */

  section("清理");

  /*
    还原的判据是「**逐行与跑之前一模一样**」，不是「行数为 0」。

    ⚠️ 行数为 0 是个太弱的判据：如果站长本来就有一把 `data` 钥匙（那几行**本来就在**），
    还原成 0 行是**把它删了**，而这条断言会因为「预期也是 0」而通过。

    ⚠️ 期望值可以是「**没有这一行**」，而那不是失败 —— 两边都 `JSON.stringify`
    一下就够了：`undefined` 进 `undefined` 出。
  */
  const settingsNow = await db
    .select({ key: siteSettings.key, value: siteSettings.value })
    .from(siteSettings)
    .where(inArray(siteSettings.key, fixtureKeys.length > 0 ? fixtureKeys : [""]));

  const settingsBefore = new Map(
    savedSettings.map((row) => [row.key, row.value] as const),
  );

  for (const key of fixtureKeys) {
    const actual = settingsNow.find((row) => row.key === key);
    const expected = settingsBefore.get(key);

    check(
      `「${key}」已还原成跑之前的样子`,
      JSON.stringify(actual?.value) === JSON.stringify(expected),
      actual === undefined
        ? "现在没有这一行"
        : `现在 ${JSON.stringify(actual.value)?.slice(0, 40)}`,
    );
  }

  const keyringNow = await db.select().from(keyringEntries);

  check(
    "★ 密钥环表已还原成跑之前的样子",
    JSON.stringify(keyringNow.map((row) => [row.keyId, row.wrapKind, row.wrapped, row.status]).sort()) ===
      JSON.stringify(savedKeyring.map((row) => [row.keyId, row.wrapKind, row.wrapped, row.status]).sort()),
    `现在 ${keyringNow.length} 行，跑之前 ${savedKeyring.length} 行`,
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
    console.error("（还原也失败了 —— 请手工检查 keyring_entries 与那些 secret 设置行）");
  }
  process.exit(1);
});
