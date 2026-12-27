/**
 * 数据钥匙轮换的探针。**它会写库。**
 *
 *   NODE_OPTIONS=--conditions=react-server npx tsx scripts/probe-key-rotation.ts
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它用**自己的一把钥匙名**（`probe-rot`），不碰 `data` / `signing`
 * ══════════════════════════════════════════════════════════════════════════
 *
 * 轮换这件事在真站点上是**动全站那把钥匙**的。照直测的话，这个探针每跑一次
 * 就会把开发库的数据钥匙推一代 —— 那是 co-work 坑 29 的形状：
 * **备份范围要按「这个动作能改到什么」定。**
 *
 * `rotateKey(name)` 的第一个参数本来就是钥匙名，所以这个探针**可以**用一把
 * 只有它知道的名称，把那套动作完整跑一遍：
 *
 *   `probe-rot:1` →（轮换）→ `probe-rot:2`
 *
 * ⚠️ **唯一必须碰到 `data` 的一步是 `reencryptAllToCurrent()`** —— 它是给
 * 蝴蝶锁那一页用的函数，写死了要写到「当前那一代数据钥匙」上。所以这一节跑之前
 * 探针会**先验库里没有别的密文**（见 B 节）：那一刻的「影响面」恰好只有探针自己
 * 那个夹具。有真实密文在库里时它会**拒绝跑**，而不是悄悄把站主的值重写一遍。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它要证明的那句话
 * ══════════════════════════════════════════════════════════════════════════
 *
 * 设计文档 §5.1 的判据是：
 *
 *   > **不删就退役 = 没退役。** 老钥匙还躺在库里，那就还是一把能开的钥匙。
 *   > **旧钥还能解开任何东西，这把锁就没换。**
 *
 * 所以这个探针的重点**不是**「换成功了」，而是两件更难成立的事：
 *
 *  1. **换的过程中数据一个字节都没动** —— 断言的是库里那串密文**逐字节相等**，
 *     而不是「读出来还对」。后者在「先解密再重加密」的实现下也成立，而那种实现
 *     在几百万行上跑不动，也不是这个设计。
 *  2. **删掉那一代之后，旧钥匙真的再也解不开任何东西** —— 这一条只能靠
 *     「删完之后再拿旧 `keyId` 去解一次、必须失败」来证。
 */

import "dotenv/config";

import { eq, like } from "drizzle-orm";

import { db } from "@/lib/db";
import { forgetSettings } from "./lib-probe-settings-cache";
import {
  essays,
  identityInterkeys,
  identityTotpCredentials,
  keyringEntries,
  siteSettings,
  storageBackends,
} from "@/lib/db/schema";
import {
  ensure,
  listGenerations,
  lockState,
  openValue,
  resolve,
  rotateKey,
} from "@/lib/keyring";
import { sealData } from "@/lib/keyring/seal";
import {
  getRotationStatus,
  reencryptAllToCurrent,
  removeGenerationIfEmpty,
} from "@/lib/services/key-rotation";
import {
  PROTECTED_FIELDS,
  countProtectedByKeyId,
} from "@/lib/services/settings-encryption";
import { countSealedByKeyId } from "@/lib/services/settings";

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

let reported = false;
process.on("exit", () => {
  if (reported) return;
  console.error("⚠️ 探针在打印结果之前就退出了 —— 那是失败，不是通过。");
  process.exitCode = 1;
});

/* -------------------------------------------------------------------------- */

/*
  ⚠️ 夹具的名字**由探针自己定、而且是固定的前缀**（co-work 坑 19-b）。

  两个形状都别踩：前缀每次换 → 上次崩溃留下的行**既清不掉也数不到**；
  名字不由探针定（调别人的函数、它内部写死了别的名字）→ 清理按自己的前缀删，
  **删不到**。

  这里两个名字都是固定的，所以**开头那次 `cleanup()` 会把上一次崩溃留下的
  一并清掉**，于是最后的残留数才是真正的「库里有几行」。
*/
const PROBE_KEY_NAME = "probe-rot";
const GATE_KEY_NAME = "probe-rot-gate";
const FIXTURE_SETTING_KEY = "probe.keyRotation.fixture";
const FIXTURE_ESSAY_SLUG = "probe-key-rotation-essay";
const GATE_ESSAY_SLUG = "probe-key-rotation-essay-gate";
const FIXTURE_STORAGE_LABEL = "probe-key-rotation-storage";
const FIXTURE_PLAINTEXT = "probe-rotation-secret-值（含中文与非 ASCII 也一样）";
const FIXTURE_ESSAY_PLAINTEXT = "probe-rotation-essay-密封值";
const FIXTURE_STORAGE_PLAINTEXT = "probe-rotation-storage-密封值";

/**
 * 清掉本探针造的一切。只按下面列出的固定名字删。
 *
 * 两把钥匙名（`probe-rot` 与 `probe-rot-gate`）都用前缀删，所以上一次崩溃留下的
 * 上一次崩溃遗留的行，开头执行 cleanup 时也会一并清掉。
 */
async function cleanup() {
  await db
    .delete(keyringEntries)
    .where(like(keyringEntries.name, `${PROBE_KEY_NAME}%`));
  await db
    .delete(keyringEntries)
    .where(like(keyringEntries.name, `${GATE_KEY_NAME}%`));

  await db.delete(siteSettings).where(like(siteSettings.key, "probe.keyRotation.%"));
  await db.delete(essays).where(like(essays.slug, "probe-key-rotation-%"));
  await db
    .delete(storageBackends)
    .where(like(storageBackends.label, "probe-key-rotation-%"));
  forgetSettings();
}

/** 在 essays 一域造一条夹具行，值用给定的钥匙封。 */
async function insertEssayFixture(sealed: string, slug: string): Promise<void> {
  await db.insert(essays).values({
    title: "轮换探针夹具",
    slug,
    content: "轮换探针夹具",
    isPrivate: true,
    privatePasswordHash: sealed,
  });
}

/** 在 storage_backends 一域造一条夹具行，值用给定的钥匙封。 */
async function insertStorageFixture(sealed: string): Promise<void> {
  await db.insert(storageBackends).values({
    label: FIXTURE_STORAGE_LABEL,
    endpoint: "https://probe.example.invalid",
    bucket: "probe-bucket",
    accessKeyId: "probe-access-key",
    secretAccessKey: sealed,
  });
}

/**
 * 管理员真实密文行的快照 —— 四个注册域各取一份。
 *
 * 本探针会调用全局重写函数（E 节），而该函数的作用面正是下列各行。
 * 因此执行完毕必须逐字节对得上：探针只许改本探针造的行。
 */
async function realCiphertextRows(): Promise<string> {
  const settingsRows = await db
    .select({ key: siteSettings.key, value: siteSettings.value })
    .from(siteSettings);
  const essayRows = await db
    .select({ slug: essays.slug, value: essays.privatePasswordHash })
    .from(essays);
  const storageRows = await db
    .select({ label: storageBackends.label, value: storageBackends.secretAccessKey })
    .from(storageBackends);
  const interkeyRows = await db
    .select({ id: identityInterkeys.id, value: identityInterkeys.secretEncrypted })
    .from(identityInterkeys);
  const totpRows = await db
    .select({ id: identityTotpCredentials.id, value: identityTotpCredentials.secretEncrypted })
    .from(identityTotpCredentials);

  return JSON.stringify({
    settings: settingsRows.filter(
      (row) => row.key !== FIXTURE_SETTING_KEY,
    ),
    essays: essayRows.filter((row) => row.slug !== FIXTURE_ESSAY_SLUG),
    storage: storageRows.filter((row) => row.label !== FIXTURE_STORAGE_LABEL),
    interkeys: interkeyRows,
    totp: totpRows,
  });
}

/** 读夹具那一行现在的**原始**值 —— 断言「密文逐字节没动」要看它。 */
async function fixtureStoredValue(): Promise<string | null> {
  const [row] = await db
    .select({ value: siteSettings.value })
    .from(siteSettings)
    .where(eq(siteSettings.key, FIXTURE_SETTING_KEY))
    .limit(1);

  return typeof row?.value === "string" ? row.value : null;
}

/**
 * `data` 与 `signing` 那几行的快照。
 *
 * ⚠️ **这个探针不该动它们**，所以跑完要对得上。它同时是一条安全网：
 * 万一哪天有人把 `rotateKey` 改成了「顺手也把 data 轮换一下」，
 * 这一条会当场红。
 */
async function realKeyRows() {
  return db
    .select()
    .from(keyringEntries)
    .where(eq(keyringEntries.name, "data"))
    .union(
      db.select().from(keyringEntries).where(eq(keyringEntries.name, "signing")),
    );
}

/* -------------------------------------------------------------------------- */

async function main() {
  /* ---- 前提：本站不能是「高级保护 + 未解锁」---------------------------- */

  if ((await lockState()).kind === "locked") {
    console.error(
      "✗ 本站当前是「高级保护 + 未解锁」—— 这个探针需要能读到钥匙的进程。\n" +
        "  切回标准保护，或在服务端进程里解锁（⚠️ 解锁对本探针没有帮助：\n" +
        "  解开的钥匙只在服务端那个进程的内存里，探针是另一个进程）。",
    );
    process.exit(1);
  }

  await cleanup();

  const realBefore = JSON.stringify(await realKeyRows());
  const realCipherBefore = await realCiphertextRows();

  /* ====================================================================== */
  section("A. 建立隔离夹具 —— 一把只有这个探针知道的钥匙");
  /* ====================================================================== */

  const first = await ensure(PROBE_KEY_NAME);
  check(`建出第一代：${first}`, first === `${PROBE_KEY_NAME}:1`);

  /*
    夹具密文用手工 `sealData` 造，**不走 `sealValue`** —— 后者总是用 `data`。
    这里要的正是「一个挂在 probe-rot:1 上的值」。
  */
  const sealedUnder1 = sealData(
    FIXTURE_PLAINTEXT,
    first,
    await resolve(first),
  );

  await db.insert(siteSettings).values({
    key: FIXTURE_SETTING_KEY,
    value: sealedUnder1,
    category: "general",
    exposure: "private",
  });
  forgetSettings();

  check(
    "夹具那一行是一个 enc:v2:probe-rot:1: 密文",
    sealedUnder1.startsWith("enc:v2:probe-rot:1:"),
  );

  const countsBefore = await countSealedByKeyId();
  check(
    "设置域的计数按密文里的 keyId 数到了该行",
    countsBefore.get(`${PROBE_KEY_NAME}:1`) === 1,
    `实际 ${countsBefore.get(`${PROBE_KEY_NAME}:1`) ?? 0}`,
  );

  /*
    另外两个域各造一条夹具，值同样封在 `probe-rot:1` 上。

    两条夹具是本次修复的核心判据：在补上存储域与随笔域之前，两个域的密文
    对轮换不可见 —— 计数看不见、重写碰不到、退役闸门也不拦。把夹具放进两个域，
    「是否被看见」才有可观察的后果。
  */
  const sealedEssayUnder1 = sealData(
    FIXTURE_ESSAY_PLAINTEXT,
    first,
    await resolve(first),
  );
  const sealedStorageUnder1 = sealData(
    FIXTURE_STORAGE_PLAINTEXT,
    first,
    await resolve(first),
  );

  await insertEssayFixture(sealedEssayUnder1, FIXTURE_ESSAY_SLUG);
  await insertStorageFixture(sealedStorageUnder1);

  const registryCountsBefore = await countProtectedByKeyId();
  check(
    "注册表口径数到了三个域的夹具（设置 + 随笔 + 存储）",
    registryCountsBefore.get(`${PROBE_KEY_NAME}:1`) === 3,
    `实际 ${registryCountsBefore.get(`${PROBE_KEY_NAME}:1`) ?? 0}`,
  );
  check(
    `注册表共 ${PROTECTED_FIELDS.length} 个域`,
    PROTECTED_FIELDS.length >= 5,
    `实际 ${PROTECTED_FIELDS.length}`,
  );

  /* ====================================================================== */
  section("B. 前置：库里没有别人的密文 —— 否则 E 节拒绝跑");
  /* ====================================================================== */

  /*
    ⚠️ **这一节是 E 节的闸。**

    `reencryptAllToCurrent()` 是给蝴蝶锁那一页用的函数，它写死往「当前那一代
    数据钥匙」上写。而它扫的是**整张 `site_settings`**，所以库里只要有别人的密文，
    它就会把那些也一起重写。

    那不是一个错误 —— 那正是这个功能的用途 —— 但**一个探针不该替站主做这件事**。
    所以：只有在「库里的密文恰好只有本探针那个夹具」时才往下跑。
  */
  const others = [...countsBefore.entries()].filter(
    ([keyId]) => keyId !== `${PROBE_KEY_NAME}:1`,
  );

  /*
    本处是前提而非断言，与下面 foreign 闸同性质，写法亦当一致。

    原先写成 check()，于是库里只要出现别人的密文（真实站点迟早会有），探针就报
    一条与实现无关的红，而实际发生的只是 E 节不该执行。前提不成立时跳过 E 并
    打印原因，不该染红。
  */
  if (others.length > 0) {
    console.log(
      `  · 库里还有别的密文：${others.map(([k, n]) => `${k}×${n}`).join("、")}` +
        " —— E 节会被跳过，不替站主重写真实值",
    );
  }

  /*
    上面一条只数了 `site_settings` 一路，而 E 节动的是全部注册域。

    `reencryptAllToCurrent()` 走 `reencryptProtectedToCurrent()`（见 `key-rotation.ts`），
    遍历 `PROTECTED_FIELDS` 里的每一个域：设置、身份、存储目标、私密随笔。
    所以只看着设置表就放行，等于让探针替站主重写真实凭据与真实密钥
    （TOTP 密钥、应用密钥、对象存储访问密钥、随笔密码）—— 越出了探针的职责，
    而且写入的是真数据。

    📌 2026-09-15 补上。此前这个闸是漏的：开发库里那两个身份中心的密文
    一直在被 E 节重写，只是重写成同一个当前代、看不出后果。

    这一条**不当断言**（那会再把探针染红）：它是前提，不成立就跳过 E 并说清原因。
  */
  /*
    2026-10-15 扩到全部注册域。

    此前该段只看身份中心两列。补上存储域与随笔域之后，`reencryptAllToCurrent()`
    的作用面变成四个域；仍按旧判据放行，等于让探针替站主重写真实的对象存储访问密钥
    与私密随笔密码。因此前提按注册表逐域问一遍：任一域里有别人的密文，E 节即不执行。
  */
  const foreign: string[] = [];

  for (const field of PROTECTED_FIELDS) {
    for (const [keyId, count] of await field.countByKeyId()) {
      if (keyId !== `${PROBE_KEY_NAME}:1`) {
        foreign.push(`${field.id} ${keyId}×${count}`);
      }
    }
  }

  if (foreign.length > 0) {
    console.log(
      `  · 库里还有别人的密文：${foreign.join("、")} —— E 节会被跳过，不替站主重写真实值`,
    );
  }

  const mayReencrypt = others.length === 0 && foreign.length === 0;

  /* ====================================================================== */
  section("C. 轮换 —— 换一代，而数据一个字节都不动");
  /* ====================================================================== */

  const rotated = await rotateKey(PROBE_KEY_NAME);
  check(
    `轮换结果 ${rotated.from} → ${rotated.to}`,
    rotated.from === `${PROBE_KEY_NAME}:1` &&
      rotated.to === `${PROBE_KEY_NAME}:2`,
  );

  const generations = await listGenerations(PROBE_KEY_NAME);
  check(
    "库里有且只有两代",
    generations.length === 2,
    `实际 ${generations.map((g) => g.keyId).join("、")}`,
  );
  check(
    "旧那一代已退役、新那一代是 active",
    generations.find((g) => g.generation === 1)?.active === false &&
      generations.find((g) => g.generation === 2)?.active === true,
  );

  /*
    ⚠️ **这一条是整个探针里最要紧的。**

    断言的是库里那串密文**逐字节相等**，不是「读出来还对」。
    「读出来还对」在「先全量解密、再全量加密」的实现下同样成立 —— 而那种实现
    正是这个设计要避免的（今天十来个值无所谓，管文件时是几百万行）。
    */
  const afterRotate = await fixtureStoredValue();
  check(
    "★ 夹具那串密文**逐字节没变**（轮换确实没碰数据）",
    afterRotate === sealedUnder1,
  );

  check(
    "★ 而且它仍然读得出来（老值由老钥匙解）",
    (await openValue(sealedUnder1)) === FIXTURE_PLAINTEXT,
  );

  /* ====================================================================== */
  section("D. 清点 —— 还有几个值挂在旧钥匙上");
  /* ====================================================================== */

  const status = await getRotationStatus(PROBE_KEY_NAME);

  check(`当前那一代是 ${PROBE_KEY_NAME}:2`, status.current === `${PROBE_KEY_NAME}:2`);

  const gen1 = status.generations.find((g) => g.generation === 1);
  check(
    `旧代上仍有 3 个值（设置 + 随笔 + 存储，实际 ${gen1?.valueCount ?? 0}）`,
    gen1?.valueCount === 3,
  );
  /*
    ⚠️ **这一条此前断言的是 `status.staleCount === 1`，而那是全库口径。**

    `staleCount` 数的是**两个域里所有挂在非当前代上的值**
    （`key-rotation.ts` 的 `countAllSealedByKeyId`），不只是本探针那把钥匙。
    于是开发库里站点的身份中心密文一进来，它就恒大于 1 ——
    而本探针那把钥匙其实只留了一个陈旧值，断言却报红。

    改成问**本探针那把钥匙自己**：`status.generations` 已经按名字筛过，
    所以下面这个和只覆盖它的各代。这才是这条用例想验的事
    —— 「轮换之后，旧那一代上挂着的那 1 个值没被丢下」——
    而且在「库是白纸」和「库里有真实配置」两种状态下都成立。

    📌 顺带把全库那个数打出来：它不参与断言，但看日志的人会想知道。
  */
  const probeStale = status.generations
    .filter((generation) => generation.keyId !== status.current)
    .reduce((sum, generation) => sum + generation.valueCount, 0);

  check(
    `本探针使用的钥匙上仍有 3 个陈旧值（实际 ${probeStale}）`,
    probeStale === 3,
  );
  console.log(
    `    （全库口径的 staleCount 是 ${status.staleCount}，含身份中心那一路，不参与断言）`,
  );

  /* ====================================================================== */
  section("E. 退役闸门 —— 还有值挂着时**不许删**");
  /* ====================================================================== */

  /*
    ⚠️ 这是整个功能里**唯一会丢东西**的一步。判据（设计文档）：
    **旧钥还能解开任何东西，这把锁就没换。**

    所以这一节要证明的是「它**拒绝**」—— 一个只会成功的闸门不算闸门。
  */
  const refused = await removeGenerationIfEmpty(1, PROBE_KEY_NAME);

  check(
    "★ 还有值挂着时删那一代 —— **被拒绝**",
    !refused.ok,
    refused.ok ? "它居然删成功了" : "",
  );
  check(
    "而且把那几个值数给站长看了",
    !refused.ok && refused.message.includes("3 个值"),
    !refused.ok ? refused.message : "",
  );

  /* ====================================================================== */
  section("E2. 退役闸门覆盖补上的域 —— 第二把钥匙单独验一次");
  /* ====================================================================== */

  /*
    E 节的三条夹具共用 `probe-rot` 一把钥匙，因此「闸门看见新域」与「闸门看见设置域」
    混在同一次读数里。本条用第二把只有本探针知道的钥匙，只放一条随笔域夹具：
    若注册表漏了随笔域，闸门会数到 0 个值而放行 —— 正是补上之前的行为。

    判红方式：把随笔域从 `PROTECTED_FIELDS` 里去掉，本节第一条必红。
  */
  const gateFirst = await ensure(GATE_KEY_NAME);
  check(
    `闸门夹具建出第一代：${gateFirst}`,
    gateFirst === `${GATE_KEY_NAME}:1`,
  );

  const gateSealed = sealData(
    FIXTURE_ESSAY_PLAINTEXT,
    gateFirst,
    await resolve(gateFirst),
  );
  await insertEssayFixture(gateSealed, GATE_ESSAY_SLUG);

  const gateRotated = await rotateKey(GATE_KEY_NAME);
  check(
    `闸门夹具轮换 ${gateRotated.from} 到 ${gateRotated.to}`,
    gateRotated.to === `${GATE_KEY_NAME}:2`,
  );

  const gateRefused = await removeGenerationIfEmpty(1, GATE_KEY_NAME);

  check(
    "随笔域上还有陈旧值时删该代 —— 被拒绝",
    !gateRefused.ok,
    gateRefused.ok
      ? "删成功了：随笔域的密文对轮换不可见"
      : "",
  );
  check(
    "而且把 1 个值数给站长看了",
    !gateRefused.ok && gateRefused.message.includes("1 个值"),
    !gateRefused.ok ? gateRefused.message : "",
  );

  await db.delete(essays).where(eq(essays.slug, GATE_ESSAY_SLUG));

  const gateRemoved = await removeGenerationIfEmpty(1, GATE_KEY_NAME);

  check(
    "值删空之后删该代 —— 允许",
    gateRemoved.ok,
    gateRemoved.ok ? "" : gateRemoved.message,
  );

  /* ====================================================================== */
  section("F. 重写 —— 把剩下的值搬到当前那一代");
  /* ====================================================================== */

  if (!mayReencrypt) {
    console.log(
      "  ⏭ 跳过：库里有别人的密文（B 节报过），而这个函数是全局的。\n" +
        "     它本身的正确性由 D / E / G 三节与「幂等」那一条覆盖。",
    );
  } else {
    const result = await reencryptAllToCurrent();

    check("重写成功", result.ok, result.ok ? "" : result.message);
    check(
      "重写了正好 1 个（就是那个夹具）",
      result.ok && result.data.rewritten === 1,
      result.ok ? `实际 ${result.data.rewritten}` : "",
    );

    const resealed = await fixtureStoredValue();
    check(
      "★ 它现在挂在当前那一代数据钥匙上",
      typeof resealed === "string" && resealed.startsWith("enc:v2:data:"),
      resealed?.slice(0, 24),
    );
    check(
      "★ 明文没变（重写只换了锁，没换内容）",
      typeof resealed === "string" &&
        (await openValue(resealed)) === FIXTURE_PLAINTEXT,
    );

    /*
      ⚠️ **幂等** —— 再跑一次必须「一个都不用改」。

      这一条是那个按钮能被反复点的全部依据：判据是「这个值的 keyId 是不是当前
      那一代」，不是「我处理过没有」。
    */
    const again = await reencryptAllToCurrent();
    check(
      "★ 再跑一次：0 个重写（幂等，按钮可以放心多按）",
      again.ok && again.data.rewritten === 0,
      again.ok ? `实际 ${again.data.rewritten}` : "",
    );

    /* ==================================================================== */
    section("G. 闸门放开 —— 值搬空之后才删得掉");
    /* ==================================================================== */

    const removed = await removeGenerationIfEmpty(1, PROBE_KEY_NAME);

    check("值搬空之后删那一代 —— 成功", removed.ok, removed.ok ? "" : removed.message);
    check(
      "删掉了那一代的行",
      removed.ok && removed.data.deleted >= 1,
      removed.ok ? `实际 ${removed.data.deleted}` : "",
    );

    /*
      ⚠️ **这一条才是「换完了」的证明。**

      「删成功了」只说明数据库少了几行。真正要证的是那件事的**后果**：
      **旧钥匙再也解不开任何东西** —— 那正是设计文档那句判据。

      所以拿旧 `keyId` 再解一次，**必须失败**。
    */
    let stillResolvable = true;
    try {
      await resolve(`${PROBE_KEY_NAME}:1`);
    } catch {
      stillResolvable = false;
    }

    check(
      "★ 旧那一代**再也取不到材料**了（旧钥解不开任何东西）",
      !stillResolvable,
    );

    check(
      "★ 于是老密文确实解不开了 —— 这就是「删早了会丢数据」的形状",
      await (async () => {
        try {
          await openValue(sealedUnder1);
          return false;
        } catch {
          return true;
        }
      })(),
    );
  }

  /* ====================================================================== */
  section("H. 清理与残留");
  /* ====================================================================== */

  await cleanup();

  const leftoverKeys = await db
    .select({ keyId: keyringEntries.keyId })
    .from(keyringEntries)
    .where(like(keyringEntries.name, `${PROBE_KEY_NAME}%`));

  check(`密钥环残留 ${leftoverKeys.length} 行（应为 0）`, leftoverKeys.length === 0);

  const leftoverSettings = await db
    .select({ key: siteSettings.key })
    .from(siteSettings)
    .where(like(siteSettings.key, "probe.keyRotation.%"));

  check(
    `设置残留 ${leftoverSettings.length} 行（应为 0）`,
    leftoverSettings.length === 0,
  );

  const leftoverEssays = await db
    .select({ id: essays.id })
    .from(essays)
    .where(like(essays.slug, "probe-key-rotation-%"));

  check(`随笔残留 ${leftoverEssays.length} 行（应为 0）`, leftoverEssays.length === 0);

  const leftoverStorage = await db
    .select({ id: storageBackends.id })
    .from(storageBackends)
    .where(like(storageBackends.label, "probe-key-rotation-%"));

  check(
    `存储目标残留 ${leftoverStorage.length} 行（应为 0）`,
    leftoverStorage.length === 0,
  );

  /*
    ⚠️ 最后一条：**真实的 `data` / `signing` 一个字节都没被碰过。**
    这个探针的全部意义就是「测轮换而不轮换真站点」，所以这条不过的话
    前面全白测。
  */
  const realAfter = JSON.stringify(await realKeyRows());
  check(
    "★ `data` 与 `signing` 那几行与跑之前逐字节相同",
    realAfter === realBefore,
  );

  /*
    最后一条安全断言，按收尾要求打印出来：管理员真实的密文行一个字节都没被碰过。
    覆盖面是四个注册域 —— 设置、随笔、存储、身份中心。本探针只许改本探针造的行。
  */
  const realCipherAfter = await realCiphertextRows();
  check(
    "管理员真实密文行（设置 / 随笔 / 存储 / 身份四域）逐字节未变",
    realCipherAfter === realCipherBefore,
  );
  console.log(
    "    · 真实密文快照长度 " +
      `${realCipherAfter.length} 字节，与执行前${realCipherAfter === realCipherBefore ? "一致" : "不一致"}`,
  );

  /* ====================================================================== */

  reported = true;
  console.log(
    `\n${failures.length === 0 ? "全部通过" : "有失败"}（${passed} 条）`,
  );

  if (failures.length > 0) {
    console.log("\n失败清单：");
    for (const failure of failures) console.log(`  · ${failure}`);
  }

  // ⚠️ 探针会写库 —— 断言失败时**也要**退出码非 0，别让它混进绿色里。
  process.exit(failures.length === 0 ? 0 : 1);
}

main().catch(async (error) => {
  console.error("\n✗ 探针抛了：", error);

  try {
    await cleanup();
  } catch {
    // 尽力而为 —— 抛错路径上再抛一个只会把真正的原因盖掉。
  }

  reported = true;
  process.exit(1);
});
