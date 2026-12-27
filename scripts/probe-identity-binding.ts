/**
 * 统一身份中心 · 绑定缓冲期的探针。
 *
 *   NODE_OPTIONS=--conditions=react-server npx tsx scripts/probe-identity-binding.ts
 *
 * ⚠️ **它只在一种情况下临时装一条假的联邦配置**（outbound interkey），跑完删掉：
 * 本站是**开着的从站、而且没连过任何远端**（`canInstall`，见 `main()`）。
 * 规矩和 `probe-identity-federation.ts` 一样：
 *
 *   - 只有那时才装 —— 其余情况一律不碰 `identity_interkeys`。从站真连着远端时
 *     装一条假的就是在**覆盖站点真实的配置**；主站模式下装了也没用，
 *     绑定判定根本不读它（它读的是 `getBindingTarget()`）。
 *   - 装完删干净（B9 拆，`cleanup()` 兜底）。
 *   - 探针账号带 `probe-` 前缀，跑完按前缀精确删除。
 *   - 探针会临时覆盖的两条设置行**开跑前先备份原样**，清理时按备份恢复、
 *     而不是一律删掉（见 `settingBackup`）。
 *
 * ⚠️ **2026-09-16：这一节的前提变了，断言没变。**
 * 原文写的是「站长要是已经连了主站（`getFederation()` 非空）就整个不做写操作」，
 * 而真正的第一问是 `getBindingTarget()` —— **本站此刻有没有「绑定」这回事、绑到谁**：
 *
 *   · 身份中心关着     → `null`（没有绑定这回事）
 *   · 从站 + 连着远端  → 远端的 issuer
 *   · 从站 + 没连远端  → `null`
 *   · **主站           → 本站自己**（`selfIssuer()`）
 *
 * 开发库现在正是最后一种（`identity.mode.role = "hub"`），于是「没连主站所以不该
 * 要求绑定」那一支不成立，而「绑到当前主站」用的又是个写死的假地址 —— 五条假红
 * 全是这么来的。改法是把前提拆出来、**不成立就跳过并打印原因**，
 * 断言本身一个字不改。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  三条最要紧的断言
 * ══════════════════════════════════════════════════════════════════════════
 *
 * 1. **`getBindingState()` 不写库**。它只读。如果它顺手把截止时间写下来了，
 *    「计时从本人第一次登录起算」这条规则就废了（一个从没登录的人只要被渲染
 *    到就会开始倒计时），而症状要 30 天后才出现。
 *
 * 2. **重复调用不推后截止时间**。每次登录都重算的话，倒计时永远不会到期 ——
 *    「30 天后必须绑定」这条规则实际上不存在，而且**没有任何地方看得出来**。
 *    并发那一节（5 个同时跑）测的是同一件事的另一面。
 *
 * 3. **切回主站之后，所有人的截止时间立刻失效**。要是它们还在生效，
 *    站长会被自己昨天的开关坑到。
 */

import "dotenv/config";

import { eq, inArray, like } from "drizzle-orm";

import { db } from "@/lib/db";
import { forgetSettings } from "./lib-probe-settings-cache";
import { identityInterkeys, identityLinks, users } from "@/lib/db/schema";
import {
  DEFAULT_BINDING_GRACE_DAYS,
  ensureBindingDeadline,
  getBindingState,
  getBindingTarget,
  markBound,
} from "@/lib/identity/binding";
import { BINDING_GRACE_DAYS_KEY } from "@/lib/settings/custom-keys";
import { getDomainSettingValue } from "@/lib/services/settings";
import { siteSettings } from "@/lib/db/schema";
import { connectFederation, getFederation } from "@/lib/identity/federation";
import { committedIdentityMode } from "@/lib/identity/mode";

/* -------------------------------------------------------------------------- */
/* 断言                                                                        */
/* -------------------------------------------------------------------------- */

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

let skipped = 0;

/**
 * 前提不成立 → 跳过受影响的用例，**并把原因打出来**。
 *
 * ⚠️ 一个悄悄少跑一半断言的探针，和一条悄悄通过的红灯一样坏：看输出的人必须
 * 一眼看出「这次没测到那些」，而不是以为它们绿了。所以跳过必须走这里，
 * 不能只是不写那几行 `check()`。
 */
function skip(reason: string) {
  skipped += 1;
  console.log(`  ⊘ 跳过：${reason}`);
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

const GRACE_ENABLED_KEY = "identity.binding.graceEnabled";

const SUFFIX = `probe-bind-${Date.now().toString(36)}`;
const FAKE_ISSUER = "https://hub.binding.probe.invalid";
const OTHER_ISSUER = "https://other.binding.probe.invalid";
const DAY_MS = 24 * 60 * 60 * 1000;

/** 建一个探针账号，返回 id。 */
async function makeUser(tag: string): Promise<string> {
  const [row] = await db
    .insert(users)
    .values({
      username: `${SUFFIX}-${tag}`,
      email: `${SUFFIX}-${tag}@probe.invalid`,
      nickname: `${SUFFIX} ${tag}`,
      passwordHash: null,
    })
    .returning({ id: users.id });

  return row.id;
}

/** 直接读那一列 —— 断言「库里到底写了什么」，不看函数返回什么。 */
async function rawDeadline(userId: string): Promise<Date | null> {
  const [row] = await db
    .select({ deadline: users.bindingDeadline })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);

  return row?.deadline ?? null;
}

async function setDeadline(userId: string, deadline: Date | null): Promise<void> {
  await db
    .update(users)
    .set({ bindingDeadline: deadline })
    .where(eq(users.id, userId));
}

async function bind(userId: string, issuer: string, subject: string) {
  await db.insert(identityLinks).values({
    userId,
    remoteIssuer: issuer,
    remoteSubject: subject,
  });
}

/**
 * 写一条设置行 —— 直接用 upsert，绕过 `saveCustomSettingAction`。
 *
 * ⚠️ 刻意绕过：探针要能造出**校验拒绝得了、但库里真存在**的那种行（比如一个
 * 越界的值、一个错的暴露域），因为读取侧必须自己扛住它们。走 Server Action
 * 的话那些人造状态根本造不出来，而它们恰恰是最该被测的。
 */
async function putSetting(input: {
  key: string;
  domain: string;
  value: unknown;
  exposure: string;
  valueType?: string;
}) {
  await db
    .insert(siteSettings)
    .values({
      key: input.key,
      domain: input.domain,
      value: input.value as never,
      exposure: input.exposure as never,
      valueType: input.valueType ?? "number",
      owner: "custom",
      category: "general",
    })
    .onConflictDoUpdate({
      target: siteSettings.key,
      set: {
        value: input.value as never,
        exposure: input.exposure as never,
        domain: input.domain,
      },
    });
    forgetSettings();
}

/**
 * 探针会临时覆盖的那两条设置行，**开跑前的原样**（没有就是缺省）。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 为什么要备份，而不是像原来那样一律删掉（2026-09-16 加）
 * ══════════════════════════════════════════════════════════════════════════
 * 原来 `cleanup()` 无条件删这两个键。那在开发库是一张白纸时是对的，但同一个
 * 库上还有别人 —— 站长自己配过缓冲天数、或者把那个开关关掉过的话，
 * 这一步会把**站点真实的配置**删掉，而症状是「设置页上那个值凭空不见了」，
 * 没有任何地方会报错。清理只该收拾探针自己造的东西。
 *
 * 这正是 `probe-identity-self-hosting.ts` 里那条「残留只数探针自己造的那一套」
 * 的同一件事：写入与清理必须一一对应。
 */
const settingBackup = new Map<string, typeof siteSettings.$inferSelect>();

/** 开跑第一件事。`cleanup()` 依赖它，所以它必须在任何写入之前跑完。 */
let settingsSnapshotted = false;

async function snapshotSettings(): Promise<void> {
  const rows = await db
    .select()
    .from(siteSettings)
    .where(inArray(siteSettings.key, [BINDING_GRACE_DAYS_KEY, GRACE_ENABLED_KEY]));

  for (const row of rows) settingBackup.set(row.key, row);

  settingsSnapshotted = true;
}

async function cleanup() {
  const probes = await db
    .select({ id: users.id })
    .from(users)
    .where(like(users.username, `${SUFFIX}%`));

  const ids = probes.map((row) => row.id);

  if (ids.length > 0) {
    await db.delete(identityLinks).where(inArray(identityLinks.userId, ids));
    await db.delete(users).where(inArray(users.id, ids));
  }

  // 只删我们装的那一条 —— 别人的 outbound 行一个字都不动。
  await db
    .delete(identityInterkeys)
    .where(eq(identityInterkeys.remoteIssuer, FAKE_ISSUER));

  /*
    ⚠️ 这两条设置行**必须**收拾干净，而且不只是为了好看：

    `system.unifiedId.bindingGraceDays` 一旦留在共享库里，**下一个跑探针的人
    会读到它** —— 他会看到「默认是 5 天」而不是 30，而原因在另一个人的上一次
    运行里。这是最坏的一种残留：它不报错，只是让别人的断言以一种看起来像
    「代码坏了」的方式失败。

    `identity.binding.graceEnabled` 同理 —— 留着 `false` 会让后面所有
    「未绑定的账号应该是宽限期」的断言全部转红。

    ⚠️ 但「收拾干净」有两种：**探针自己造的那条删掉**，**原来就有的那条恢复**。
    一律删掉会把站长真实的配置删掉（见 `settingBackup` 上的注释）。
  */
  if (!settingsSnapshotted) {
    /*
      崩在备份之前 —— 那时也**还没写过任何设置行**（备份是开跑第一件事），
      所以什么都不做才是对的。按一份空备份去删，删掉的只可能是别人的真实配置。
    */
    return;
  }

  for (const key of [BINDING_GRACE_DAYS_KEY, GRACE_ENABLED_KEY]) {
    const original = settingBackup.get(key);

    if (!original) {
      await db.delete(siteSettings).where(eq(siteSettings.key, key));
      forgetSettings();
      continue;
    }

    await db
      .insert(siteSettings)
      .values({
        key: original.key,
        domain: original.domain,
        value: original.value as never,
        category: original.category,
        valueType: original.valueType,
        owner: original.owner,
        description: original.description,
        exposure: original.exposure,
      })
      .onConflictDoUpdate({
        target: siteSettings.key,
        set: {
          domain: original.domain,
          value: original.value as never,
          category: original.category,
          valueType: original.valueType,
          owner: original.owner,
          description: original.description,
          exposure: original.exposure,
        },
      });
      forgetSettings();
  }
}

async function main() {
  console.log(`--- 夹具后缀 ${SUFFIX} ---`);

  /*
    ⚠️ **第一件事：备份会临时覆盖的那两条设置行的原样。**
    必须在任何 `putSetting()` 之前 —— `cleanup()` 要靠它区分「探针自己造的」
    与「站长本来就配了的」（见 `settingBackup`）。
  */
  await snapshotSettings();

  /* ====================================================================== */
  /* 前提：本站此刻有没有「绑定」这回事、绑到谁                                */
  /* ====================================================================== */

  /*
    ⚠️ **这三个值就是这一版要拆出来的「前提」。** 断言一个字都没改，改的是
    「哪几条在哪种库上才有意义」——理由见文件头那段 2026-09-16 的注释。

    `targetAtStart` 是**开跑那一刻**的绑定对象，section A 要的正是「没有它」
    这个状态；B/C 用的可能是后面装出来的那个（`bindingTarget`）。
  */
  const mode = await committedIdentityMode();
  const existingFederation = await getFederation();
  const targetAtStart = await getBindingTarget();

  /* ====================================================================== */
  /* A. 没有绑定对象                                                         */
  /* ====================================================================== */

  section("A. 本站不需要绑定时 —— 什么都不该要求");

  /*
    A 节两种情况下都有意义，所以探针账号**总是**建。

    给的截止时间刻意是**过去**的：这样「判定里到底看不看那一列」这件事才会
    显形。如果只给一个未来的时间，`not_required` 与 `grace` 在两种模式下
    都能"通过"，这一节就等于什么都没测。
  */
  const userA = await makeUser("a");
  await setDeadline(userA, new Date(Date.now() - DAY_MS));

  const stateA = await getBindingState(userA);

  if (targetAtStart === null) {
    /*
      ⚠️ 这一条是本节的核心：如果判定只看 `binding_deadline`，他会是 `expired`。
      正确答案是 `not_required` —— 本站此刻没有绑定对象，没人有资格要求他绑定。
    */
    check(
      "★ 截止时间已过期，但本站不需要绑定（没有绑定对象）→ not_required（不是 expired）",
      stateA.kind === "not_required",
      stateA.kind,
    );
  } else {
    /*
      ⚠️ 前提不成立 → **跳过那一条**，并说明原因。

      开发库现在是主站模式，绑定对象是**本站自己** —— 「不需要绑定」这个状态
      在本库上根本走不到。把断言放宽成「大概是这个意思」的话，它就连
      真问题（比如判定开始只看 `binding_deadline` 而不管有没有绑定对象）都拦不住了。

      但不是白跑：同一份夹具在「有绑定对象」时给出的正确答案是 `expired`，
      那同样是一条要钉住的规则（未绑定 + 过期 → 过期）。
    */
    skip(
      `本站此刻**有绑定对象**（${targetAtStart}，模式 ${mode.role}）——` +
        "「没有绑定对象所以不该要求绑定」那个状态在本库上走不到。",
    );

    check(
      "有绑定对象 + 未绑定 + 已过期 → expired",
      stateA.kind === "expired",
      stateA.kind,
    );
  }

  // 无论哪种模式，这一列都不该被这次读取或 ensure 动过。
  const beforeEnsure = await rawDeadline(userA);
  await ensureBindingDeadline(userA);
  const afterEnsure = await rawDeadline(userA);

  check(
    "ensure 没有改动已经存在的截止时间",
    beforeEnsure?.getTime() === afterEnsure?.getTime(),
    `${beforeEnsure?.toISOString()} → ${afterEnsure?.toISOString()}`,
  );

  await db.delete(users).where(eq(users.id, userA));

  /* ====================================================================== */
  /* B. 有绑定对象时                                                         */
  /* ====================================================================== */

  /*
    ══════════════════════════════════════════════════════════════════════════
    ⚠️ B/C 测的是「**有绑定对象时**」的那套判定，所以它们的前提是一个绑定对象
    ══════════════════════════════════════════════════════════════════════════
    这个对象有两个来源，探针按顺序挑：

      1. **库里已经有的那一个**（`targetAtStart`）。主站模式下它是本站自己；
         从站真连着远端时它是远端。这是开发库现在的常态 ——
         用它当夹具比装假的更有意义：测的就是真实生效的那条路径。
      2. 都没有、而本站又**恰好是开着的从站**时，装一条假联邦把它造出来。

    ⚠️ 第 2 条只有那一种情况是安全的。从站真连着远端时装一条假的 = 覆盖站点
    真实的配置（`connectFederation()` 会把老的 outbound 行作废）；主站模式下
    装了更是毫无作用 —— 判定读的是 `getBindingTarget()`，主站那一支根本不看联邦。
    所以下面四个条件缺一不可，**不满足就宁可不装**。
  */
  const canInstall =
    targetAtStart === null &&
    mode.enabled &&
    mode.role === "spoke" &&
    existingFederation === null;

  let bindingTarget = targetAtStart;
  let installedFake = false;

  if (canInstall) {
    await connectFederation({
      label: "绑定探针",
      issuer: FAKE_ISSUER,
      clientId: `${SUFFIX}-client`,
      clientSecret: `${SUFFIX}-secret`,
    });

    bindingTarget = await getBindingTarget();
    installedFake = true;
  }

  if (bindingTarget === null) {
    section("B/C. 跳过 —— 本站此刻没有绑定对象");

    skip(
      "`getBindingTarget()` 是 null（身份中心没开，或从站模式没连远端）：" +
        "绑定判定第一句就直接 `not_required`，下面每一条都会以「不报错」的方式假过。",
    );
    skip(
      "不在这里改 `identity.mode.*` 去把它造出来 —— 运行模式是站点真实的配置，" +
        "拿它当夹具等于把开发库的运行模式改坏。",
    );
  } else {
    if (!installedFake) {
      console.log(
        `  ℹ️  绑定对象用的是库里**真实生效**的那一个（${bindingTarget}）—— ` +
          "B/C 照跑，不装假配置。",
      );
    }

    section("B. 有绑定对象时 —— 计时从本人第一次登录起算");

    const userB = await makeUser("b");

    /* ---- B1. 只读那一半不写库 ------------------------------------------ */

    const before = await getBindingState(userB);
    check("没登录过 → 宽限期", before.kind === "grace", before.kind);
    check(
      "展示的剩余天数就是 30",
      before.kind === "grace" && before.daysLeft === DEFAULT_BINDING_GRACE_DAYS,
      before.kind === "grace" ? String(before.daysLeft) : before.kind,
    );
    check(
      "★ getBindingState 没有写库（那一列仍然是 null）",
      (await rawDeadline(userB)) === null,
      String(await rawDeadline(userB)),
    );

    /* ---- B2. 登录流程落笔 ---------------------------------------------- */

    await ensureBindingDeadline(userB);

    const written = await rawDeadline(userB);
    check("ensure 之后库里有了截止时间", written instanceof Date);

    if (written) {
      const days = (written.getTime() - Date.now()) / DAY_MS;
      check(
        `写下的时刻约等于 ${DEFAULT_BINDING_GRACE_DAYS} 天后`,
        days > DEFAULT_BINDING_GRACE_DAYS - 0.01 && days <= DEFAULT_BINDING_GRACE_DAYS,
        `${days.toFixed(4)} 天`,
      );
    }

    /* ---- B3. ★ 幂等 ---------------------------------------------------- */

    const firstWrite = written?.getTime() ?? 0;

    /*
      ⚠️ 中间刻意的「等一会儿」：如果实现是「每次登录重算」，两次调用的结果会
      差几毫秒 —— 而断言「完全相等」就会漏掉它。等到差得出毫秒再比，这个断言
      才真的在测「不变」而不是「同一毫秒内的巧合」。
    */
    await new Promise((resolve) => setTimeout(resolve, 25));
    await ensureBindingDeadline(userB);

    check(
      "★ 第二次 ensure 不改动已有的截止时间（幂等）",
      (await rawDeadline(userB))?.getTime() === firstWrite,
      `${(await rawDeadline(userB))?.getTime()} vs ${firstWrite}`,
    );

    /* ---- B4. ★ 并发 ---------------------------------------------------- */

    /*
      5 个同时跑。这不是压力测试 —— 它测的是 `setBindingDeadlineIfUnset` 里的
      `WHERE … IS NULL` 到底有没有起作用。

      换成「先查后写」的写法，这里会有几条同时读到 null 并都写一次，
      最后那一条把时间往后推。断言「距 now 不超过 30 天」能同时抓住
      「推后了」和「叠加了」两种写法。
    */
    const userC = await makeUser("c");

    await Promise.all(
      Array.from({ length: 5 }, () => ensureBindingDeadline(userC)),
    );

    const concurrent = await rawDeadline(userC);
    const concurrentDays = concurrent
      ? (concurrent.getTime() - Date.now()) / DAY_MS
      : Number.NaN;

    check(
      "★ 并发 5 次之后，仍然只往后 30 天（没有叠加、没有推后）",
      concurrent !== null &&
        concurrentDays > DEFAULT_BINDING_GRACE_DAYS - 0.01 &&
        concurrentDays <= DEFAULT_BINDING_GRACE_DAYS,
      `${concurrentDays.toFixed(4)} 天`,
    );

    /* ---- B5. 过期 ------------------------------------------------------ */

    section("B2. 过期与绑定");

    await setDeadline(userB, new Date(Date.now() - DAY_MS));

    const expired = await getBindingState(userB);
    check("过期之后是 expired", expired.kind === "expired", expired.kind);

    // 边界：正好等于现在，算过期（`<=` 不是 `<`）。
    await setDeadline(userB, new Date(Date.now() - 1));
    check(
      "刚过去一毫秒也算过期",
      (await getBindingState(userB)).kind === "expired",
    );

    /* ---- B6. 绑到**别的**主站不算数 ------------------------------------ */

    /*
      ⚠️ 这一条要的就是「一个**不等于**当前绑定对象的 issuer」。
      `OTHER_ISSUER` 是个假地址，而当前目标是本站自己或那条假的联邦配置，
      两者不可能撞上 —— 所以「不算数」这个前提是恒成立的，不必再判一次。
    */
    await bind(userB, OTHER_ISSUER, `${SUFFIX}-other-sub`);

    check(
      "★ 绑到别的主站不算数（仍然是 expired）",
      (await getBindingState(userB)).kind === "expired",
      (await getBindingState(userB)).kind,
    );

    /* ---- B7. 绑到当前主站才算 ------------------------------------------ */

    /*
      ⚠️ 这里填的是**此刻生效的绑定对象**，不再是写死的 `FAKE_ISSUER`。

      写死假地址只在「探针自己装了假联邦」时成立。开发库是主站模式时，
      真实的绑定对象是**本站自己**（`selfIssuer()`），于是绑到那个假地址本来
      就不该算数 —— 2026-09-16 那五条假红里有两条就是这么来的。

      ⚠️ 改的只是**夹具用哪个地址**，断言一个字没改：它测的仍然是
      「`identity_links` 里有一条指向当前目标的记录时，状态必须是 `not_required`」。
      这条规则与目标是谁无关 —— 用真实目标来测反而更硬。
    */
    await bind(userB, bindingTarget, `${SUFFIX}-sub`);

    check(
      "绑到当前主站 → not_required",
      (await getBindingState(userB)).kind === "not_required",
    );

    // 绑定之后不该再重新起算 —— 他已经走完流程了。
    await setDeadline(userB, null);
    await ensureBindingDeadline(userB);
    check(
      "★ 已绑定的账号，ensure 不会再给他写截止时间",
      (await rawDeadline(userB)) === null,
      String(await rawDeadline(userB)),
    );

    /* ---- B8. markBound -------------------------------------------------- */

    await setDeadline(userB, new Date(Date.now() + 3 * DAY_MS));
    await markBound(userB);

    check("markBound 清掉了截止时间", (await rawDeadline(userB)) === null);
    check(
      "清掉之后状态是 not_required",
      (await getBindingState(userB)).kind === "not_required",
    );

    /* ---- C. 缓冲天数那个 Flag ------------------------------------------ */

    section("C. 缓冲天数：像 Flag 一样的自定义配置项");

    /*
      ⚠️ 这一节必须在**绑定对象还在**的时候跑（插在 B9 那个拆除之前）——
      没有绑定对象时 `getBindingState()` 一律返回 `not_required`，
      下面每一条都会「通过」得毫无意义。

      （原文写的是「联邦还连着」，那是把「有绑定对象」与「装着假联邦」当成了
      同一件事 —— 开发库是主站模式时前者成立、后者不成立，这一节照样有意义。）
    */
    const userE = await makeUser("e");

    const unflagged = await getBindingState(userE);
    check(
      "没配那个 Flag 时，用代码里的默认天数",
      unflagged.kind === "grace" &&
        unflagged.daysLeft === DEFAULT_BINDING_GRACE_DAYS,
      unflagged.kind === "grace" ? String(unflagged.daysLeft) : unflagged.kind,
    );

    await putSetting({
      key: BINDING_GRACE_DAYS_KEY,
      domain: "system",
      value: 5,
      exposure: "system",
    });

    const flagged = await getBindingState(userE);
    check(
      "★ 配了 Flag 就按它走（5 天）",
      flagged.kind === "grace" && flagged.daysLeft === 5,
      flagged.kind === "grace" ? String(flagged.daysLeft) : flagged.kind,
    );

    await ensureBindingDeadline(userE);
    const flaggedDeadline = await rawDeadline(userE);
    const flaggedDays = flaggedDeadline
      ? (flaggedDeadline.getTime() - Date.now()) / DAY_MS
      : Number.NaN;

    check(
      "★ 落库的那个时刻也是 5 天，不是 30",
      flaggedDays > 4.99 && flaggedDays <= 5,
      `${flaggedDays.toFixed(4)} 天`,
    );

    /* ---- C2. 不合法的值一律退回默认 ------------------------------------ */

    /*
      ⚠️ 这一组是**读取侧**的牙齿。`saveCustomSettingAction` 已经拦过一道，
      但手工改库、历史数据、以及「暴露域被改成别的」这三种都绕得过写入侧 ——
      而它们在人眼里都长得像「没配」，必须给出同一个结果。
    */
    const badValues: Array<[string, unknown, string]> = [
      ["小数（1.5）", 1.5, "1.5"],
      ["越界（5000）", 5000, "5000"],
      ["负数（-3）", -3, "-3"],
      ["文本（\"7\"）", "7", "\"7\""],
    ];

    for (const [label, value, shown] of badValues) {
      await setDeadline(userE, null);
      await putSetting({
        key: BINDING_GRACE_DAYS_KEY,
        domain: "system",
        value,
        exposure: "system",
      });

      const state = await getBindingState(userE);
      check(
        `★ 不合法的值（${label}）退回默认 ${DEFAULT_BINDING_GRACE_DAYS}`,
        state.kind === "grace" &&
          state.daysLeft === DEFAULT_BINDING_GRACE_DAYS,
        state.kind === "grace" ? String(state.daysLeft) : `${shown} → ${state.kind}`,
      );
    }

    /* ---- C3. ★ 暴露域被改错 → 读不到 ----------------------------------- */

    /*
      这就是站主要的那条「只有验证请求方为对应的暴露域，才能允许传出值」。
      值明明在库里、而且是合法的 `5`，但这一行**不属于 system 域**，
      `getDomainSettingValue("system", …)` 于是返回兜底值。

      ⚠️ 这一条第一次写错了，值得记下来：夹具原本填的是
      `domain: "system"` + `exposure: "private"`，断言「读不到」—— **错了**。
      `private` 的语义是「只有**拥有它的那个域**可读」，而那一行的注册域正是
      `system`，所以 `system` 读得到是**对的**。制造一个读不到的配置，
      必须让**注册域**也是别人 —— 只改暴露域是不够的。

      改错的那一版恰好说明这条规则不是「一律拒绝」：它认的是「域对不对得上」。

      ⚠️ 断言的是**行为**（回退到 30），不是「函数抛了错」：那条路径选的是
      安静降级而不是抛错，理由写在 `getDomainSettingValue` 上。
    */
    await setDeadline(userE, null);
    await putSetting({
      key: BINDING_GRACE_DAYS_KEY,
      domain: "identity",
      value: 5,
      exposure: "private",
    });

    const sealed = await getBindingState(userE);
    check(
      "★ 暴露域不是 system 时读不到，回退默认",
      sealed.kind === "grace" && sealed.daysLeft === DEFAULT_BINDING_GRACE_DAYS,
      sealed.kind === "grace" ? String(sealed.daysLeft) : sealed.kind,
    );

    // 直接问那个受保护的读函数 —— 越权的域拿不到值。
    check(
      "★ 越权的注册域拿到的是兜底值，而不是库里那个 5",
      (await getDomainSettingValue("site", BINDING_GRACE_DAYS_KEY, -1)) === -1,
    );

    await putSetting({
      key: BINDING_GRACE_DAYS_KEY,
      domain: "system",
      value: 5,
      exposure: "system",
    });

    check(
      "同一个键，声明为 system 的调用方拿得到",
      (await getDomainSettingValue("system", BINDING_GRACE_DAYS_KEY, -1)) === 5,
    );

    /* ---- C4. 开关：要不要留缓冲期 -------------------------------------- */

    section("C2. 开关：关掉之后没有知情期");

    const userF = await makeUser("f");
    await setDeadline(userF, null);

    await putSetting({
      key: GRACE_ENABLED_KEY,
      domain: "",
      value: false,
      exposure: "private",
      valueType: "boolean",
    });

    const gated = await getBindingState(userF);
    check(
      "★ 关掉缓冲期之后，未绑定就是已过期（不给知情期）",
      gated.kind === "expired",
      gated.kind,
    );

    /*
      ⚠️ 而且逻辑顺序要对：**开关先于天数**。反过来的话，这个人会因为
      「Flag 是 5 天」而拿到 5 天 —— 也就是关掉开关之后缓冲期还在。
    */
    await ensureBindingDeadline(userF);
    check(
      "★ 关掉缓冲期之后，登录不再写截止时间",
      (await rawDeadline(userF)) === null,
      String(await rawDeadline(userF)),
    );

    // 打开开关 → 同一批数据下，他又回到宽限期。
    await putSetting({
      key: GRACE_ENABLED_KEY,
      domain: "",
      value: true,
      exposure: "private",
      valueType: "boolean",
    });

    const reopened = await getBindingState(userF);
    check(
      "★ 把开关再打开，他又回到宽限期（不写库、也不留痕迹）",
      reopened.kind === "grace" && reopened.daysLeft === 5,
      reopened.kind === "grace" ? String(reopened.daysLeft) : reopened.kind,
    );

    /* ---- B9. ★ 切回主站，所有人的倒计时立刻失效 ------------------------- */

    /*
      ⚠️ 这一节测的是**状态迁移**：绑定对象从「有」变成「没有」的那一刻，
      所有人的截止时间立刻失效。

      要造出那个迁移，探针必须**自己握着那个绑定对象**——也就是 B 节开头
      装的那条假联邦。它拆掉、目标随之变成 null，才是这一节要的那个瞬间。

      开发库是主站模式（或从站真连着远端）时，绑定对象是站点真实的配置：
      要造迁移就得去改 `identity.mode.*` 或撤掉真实的联邦 —— 那是拿真实配置
      做实验，会把开发库的运行模式改坏。**跳过并打印原因，而不是把断言改松**。
    */
    if (!installedFake) {
      skip(
        "「切回主站」要求绑定对象从「有」变成「没有」，而本库的绑定对象来自站点" +
          "真实的配置（不是探针装的假联邦）—— 造这个迁移就得改开发库的运行模式。",
      );
    } else {
      await db
        .delete(identityInterkeys)
        .where(eq(identityInterkeys.remoteIssuer, FAKE_ISSUER));

      check("联邦配置已撤掉", (await getFederation()) === null);

      const userD = await makeUser("d");
      await setDeadline(userD, new Date(Date.now() - 5 * DAY_MS));

      check(
        "★ 切回主站之后，已经过期的账号不再是 expired",
        (await getBindingState(userD)).kind === "not_required",
        (await getBindingState(userD)).kind,
      );

      await db.delete(users).where(eq(users.id, userD));
    }
  }

  /* ====================================================================== */
  /* 清理                                                                    */
  /* ====================================================================== */

  section("清理");

  await cleanup();

  const leftoverUsers = await db
    .select({ id: users.id })
    .from(users)
    .where(like(users.username, `${SUFFIX}%`));

  const leftoverLinks = await db
    .select({ id: identityLinks.id })
    .from(identityLinks)
    .where(inArray(identityLinks.remoteIssuer, [FAKE_ISSUER, OTHER_ISSUER]));

  check("探针账号残留为 0", leftoverUsers.length === 0, String(leftoverUsers.length));
  check("探针链接残留为 0", leftoverLinks.length === 0, String(leftoverLinks.length));

  /* ---------------------------------------------------------------------- */

  reported = true;
  console.log(
    failures.length === 0
      ? `\n全部通过（${passed} 条）${skipped > 0 ? `；另有 ${skipped} 处因前提不成立而跳过（原因见上面每一行的 ⊘）` : ""}\n`
      : `\n${passed} 条通过，${failures.length} 条失败：\n${failures.map((f) => `  ✗ ${f}`).join("\n")}\n`,
  );

  process.exit(failures.length === 0 ? 0 : 1);
}

main().catch(async (error: unknown) => {
  console.error("\n✗ 探针自己崩了：", error);
  // 崩了也要把夹具收掉，否则下一次跑会撞上残留。
  try {
    await cleanup();
  } catch {
    console.error("（清理也失败了，请手工检查 probe-bind- 开头的账号）");
  }
  process.exit(1);
});
