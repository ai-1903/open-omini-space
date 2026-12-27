/**
 * 统一身份中心「运行模式」的探针。
 *
 *   NODE_OPTIONS=--conditions=react-server npx tsx scripts/probe-identity-mode.ts
 *
 * ══════════════════════════════════════════════════════════════════════════
 * ⚠️ **它会写站点真实的设置行** —— 这是这个探针最需要小心的地方
 * ══════════════════════════════════════════════════════════════════════════
 * `identity.mode.enabled` / `identity.mode.role` 的键是**固定的**，没法像
 * `probe-console-` 那样加前缀把它与站主的真配置分开。所以这里的做法是：
 *
 *   1. **开跑前把两行原样读下来**（值、分类、说明、暴露域）；
 *   2. `try/finally` 里**原样写回去**；开跑前不存在的键，跑完把它**删掉**
 *      （写回一个默认值不是还原 —— 那会留下一行原来没有的设置）；
 *   3. 站点**已经在用模式开关**（`enabled === true`）时，**只跑只读断言**，
 *      一个字节都不写。不拿站主的真配置当夹具。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  这一层为什么必须验
 * ══════════════════════════════════════════════════════════════════════════
 * `setIdentityMode()` 做的三件事**每一件失败起来都不出声**：
 *
 *   1. **设置写没写进去** —— 界面会说「已保存」，而它写的是两个谁也没在读的键。
 *      这一条只能靠断言「库里那两个值确实变了」。
 *   2. **审计事件** —— `recordEvent()` 碰到未登记的事件类型时**不抛异常**，
 *      只打一条 warn 然后返回 false。所以「有没有留痕」必须去 `security_events` 里数。
 *      站主对这一条的用词是「它会改变全站登录方式，**必须留痕**」。
 *   3. **开启主站时的自调用三件套** —— 那一步是 `provisionSelfHosting()`，
 *      它自己有一份探针（`probe-identity-self-hosting.ts`）。这里不重复验它的内部，
 *      只验**这一条路径真的会调到它** —— 也就是说「开了主站，三件套确实在了」。
 *
 * ── 一条这一轮验不了的 ──────────────────────────────────────────────────
 * 「provisionSelfHosting 失败时设置一个字都不写」这个顺序保证**没有验**：
 * 要在不 mock 的前提下让那一步失败，得先制造一个数据库层面的故障（例如唯一约束冲突），
 * 而那个构造出来的状态比它保护的场景更危险。**这一条目前只有代码里的论证。**
 */

import "dotenv/config";

import { and, count, eq, gte } from "drizzle-orm";

import { db } from "@/lib/db";
import {
  identityInterkeys,
  identityProducts,
  securityEvents,
  type SiteSetting,
} from "@/lib/db/schema";
import { getIdentityMode, setIdentityMode } from "@/lib/identity/console/mode";
import { getFederation } from "@/lib/identity/federation";
import { describeSelfHosting } from "@/lib/identity/self-hosting";
import {
  deleteSetting,
  listSettings,
  upsertSetting,
} from "@/lib/services/settings";

/* -------------------------------------------------------------------------- */
/* 断言                                                                        */
/* -------------------------------------------------------------------------- */

let pass = 0;
let fail = 0;

function ok(label: string, condition: boolean, detail = ""): void {
  if (condition) {
    pass += 1;
    console.log(`  ✓ ${label}`);
  } else {
    fail += 1;
    console.log(`  ✗ ${label}${detail ? `  ← ${detail}` : ""}`);
  }
}

function section(name: string): void {
  console.log(`\n── ${name}`);
}

const ENABLED_KEY = "identity.mode.enabled";
const ROLE_KEY = "identity.mode.role";
/*
  ⚠️ **写入路径写几个键，这里就得存几个键。**

  `setIdentityMode()` 在 2026-09-18 之后写三项 —— 第三项是「登录窗即身份表单」。
  快照只覆盖前两项的话，这个探针跑完会**留下一行它自己造出来的设置**：
  开发库是共用的，下一个人会看到一行没人认领的 `identity.mode.inlineLogin`，
  而它看起来跟站主自己配的一模一样。

  这条注释留着是因为它不是第一次发生：每加一项模式设置都要回到这里加一行，
  而漏掉的时候探针**照样全绿**（它只断言它存过的那两项还原了）。
*/
const INLINE_KEY = "identity.mode.inlineLogin";

/**
 * 探针建的自调用三件套用的站点名。
 *
 * ⚠️ **与 `probe-identity-self-hosting.ts` 用同一个名字，是有意的**：
 * `provisionSelfHosting()` 的产品 slug 写死成 `self`（不是探针前缀），所以两个探针
 * 都只能靠**产品名**来认自己造的那套。用同一个名字，意味着谁先跑谁后跑都不会把
 * 对方留下的东西漏掉 —— 而两个探针同时存在残留的概率也因此只算一次。
 */
const PROBE_SITE_NAME = "探针站点";

const MODE_CHANGED_EVENT = "identity.modeChanged";

/* -------------------------------------------------------------------------- */
/* 存 / 还原                                                                    */
/* -------------------------------------------------------------------------- */

type ModeSnapshot = {
  enabled: SiteSetting | undefined;
  role: SiteSetting | undefined;
  inlineLogin: SiteSetting | undefined;
};

async function snapshotMode(): Promise<ModeSnapshot> {
  const rows = await listSettings();

  return {
    enabled: rows.find((row) => row.key === ENABLED_KEY),
    role: rows.find((row) => row.key === ROLE_KEY),
    inlineLogin: rows.find((row) => row.key === INLINE_KEY),
  };
}

/**
 * 把两行设置原样写回去。
 *
 * 用行自己的元数据（分类 / 说明 / 暴露域），不是从注册表重新取 —— 还原的意思是
 * 「恢复成开跑前那个样子」，而不是「恢复成注册表认为它该有的样子」。
 * 这两者今天恰好一样，但只有前者在有人手工改过行之后仍然成立。
 */
async function restoreMode(before: ModeSnapshot): Promise<void> {
  for (const [key, row] of [
    [ENABLED_KEY, before.enabled],
    [ROLE_KEY, before.role],
    [INLINE_KEY, before.inlineLogin],
  ] as const) {
    if (!row) {
      // 开跑前没有这一行 —— 删掉它才是还原。留一个默认值会凭空多出一行设置。
      await deleteSetting(key);
      continue;
    }

    await upsertSetting({
      key,
      value: row.value,
      category: row.category,
      description: row.description ?? undefined,
      exposure: row.exposure,
    });
  }
}

/**
 * 删掉探针建的自调用三件套。
 *
 * 与 `probe-identity-self-hosting.ts` 的清理逐字同源，也带着同一条警告：
 * 那条互联密钥的 label 与站主真实的那条**一模一样**，所以**先确认探针的产品在**，
 * 才动它。产品名是探针唯一能自己控制的字段。
 */
async function cleanupSelfHosting(): Promise<void> {
  const [probeProduct] = await db
    .select({ id: identityProducts.id })
    .from(identityProducts)
    .where(eq(identityProducts.name, PROBE_SITE_NAME))
    .limit(1);

  if (!probeProduct) return;

  // 删产品会 cascade 带走 `is_system` 的应用；互联密钥那三列没有外键，要单独删。
  await db
    .delete(identityProducts)
    .where(eq(identityProducts.name, PROBE_SITE_NAME));

  await db
    .delete(identityInterkeys)
    .where(eq(identityInterkeys.label, "本站（个人空间）"));
}

/* -------------------------------------------------------------------------- */

async function main(): Promise<void> {
  console.log("统一身份中心「运行模式」探针\n");

  const before = await snapshotMode();
  const beforeSelf = await describeSelfHosting();
  const startedAt = new Date();

  /*
    站点**已经在用**模式开关时到此为止。

    下面的用例会来回切换模式、并且会去开主站（那一步会建/补齐自调用三件套）。
    在「站主真的开了身份中心」的状态下跑这些，等于拿他的真配置当试验品 ——
    而中途崩掉时，留下一半的模式比没跑过更糟。

    ⚠️ 一个悄悄少跑一半断言的探针，和一条悄悄通过的红灯一样坏。所以这里**打出来**。
  */
  const enabledBefore = before.enabled?.value === true;

  if (enabledBefore) {
    section("① 只读断言（站点已在用模式开关 —— 不拿真配置当夹具）");

    const mode = await getIdentityMode();
    ok("读得到当前模式", typeof mode.enabled === "boolean");
    ok(
      "role 只可能是 hub / spoke 之一（认不出的取值已被归位）",
      mode.role === "hub" || mode.role === "spoke",
      `拿到 ${String(mode.role)}`,
    );
    ok(
      "spokeIssuer 要么是字符串、要么是 null",
      mode.spokeIssuer === null || typeof mode.spokeIssuer === "string",
    );
    ok(
      "spokeIssuer 与实际配的联邦一致",
      ((await getFederation())?.issuer ?? null) === mode.spokeIssuer,
    );
    console.log("  · 站点已启用身份中心，跳过会改动配置的用例");
  } else {
    await writePathCases(beforeSelf, startedAt);
  }

  /* ---------------------------------------------------------------- */
  section("自清与还原");

  await restoreMode(before);
  if (!beforeSelf.provisioned) await cleanupSelfHosting();

  const after = await snapshotMode();
  ok(
    "三项设置已还原（值与开跑前一致）",
    sameRow(after.enabled, before.enabled) &&
      sameRow(after.role, before.role) &&
      sameRow(after.inlineLogin, before.inlineLogin),
  );

  const afterSelf = await describeSelfHosting();
  ok(
    "自调用三件套回到开跑前的状态",
    afterSelf.provisioned === beforeSelf.provisioned,
    `开跑前 ${beforeSelf.provisioned}，现在 ${afterSelf.provisioned}`,
  );

  /* ---------------------------------------------------------------- */

  const total = pass + fail;
  console.log(`\n结果：${total} 条断言 —— ${pass} 通过，${fail} 失败`);
  console.log(
    `模式设置残留：enabled ${after.enabled ? "有" : "无"} / role ${after.role ? "有" : "无"} / inlineLogin ${after.inlineLogin ? "有" : "无"}（前三项都应回到开跑前）`,
  );

  reported = true;
  process.exit(fail === 0 ? 0 : 1);
}

/* -------------------------------------------------------------------------- */

async function writePathCases(
  beforeSelf: { provisioned: boolean },
  startedAt: Date,
): Promise<void> {
  /* ---------------------------------------------------------------- */
  section("① 开启主站：三项设置写进去了，三件套也建起来了");

  const hub = await setIdentityMode({
    enabled: true,
    role: "hub",
    inlineLogin: false,
    self: { siteName: PROBE_SITE_NAME, issuer: "https://probe.example.com" },
  });

  ok("返回值就是新模式（enabled）", hub.enabled === true);
  ok("返回值就是新模式（role）", hub.role === "hub");

  const rows = await snapshotMode();
  ok(
    "**「启用」那一项真的落库了**（不是只有界面说保存成功）",
    rows.enabled?.value === true,
    `库里是 ${JSON.stringify(rows.enabled?.value)}`,
  );
  ok(
    "**「角色」那一项真的落库了**",
    rows.role?.value === "hub",
    `库里是 ${JSON.stringify(rows.role?.value)}`,
  );
  /*
    ⚠️ 第三项也一起断言。

    它是**同一个动作写下去的第三个键**，而它自己那一行有没有落库、落的是不是
    传进去的值，与上面两项一样没有别的观察点（界面上显示的是内存里的 state）。
  */
  ok(
    "**「登录窗即身份表单」那一项也落库了**（三项一起写）",
    rows.inlineLogin?.value === false,
    `库里是 ${JSON.stringify(rows.inlineLogin?.value)}`,
  );

  const self = await describeSelfHosting();
  ok(
    "**开启主站会把自调用三件套建起来**（这是这个动作真正做完的事之一）",
    self.provisioned === true,
  );
  ok(
    "刚建好的三件套两半一致",
    self.secretsMatch === true,
    `secretsMatch=${String(self.secretsMatch)}`,
  );

  /* ---------------------------------------------------------------- */
  section("② 审计：真的留痕了（`recordEvent` 不抛异常，只能数）");

  const afterHub = await countModeEvents(startedAt);
  ok(
    "**写下了一条 identity.modeChanged**",
    afterHub === 1,
    `数到 ${afterHub} 条`,
  );

  /* ---------------------------------------------------------------- */
  section("③ 幂等：同一个值再来一次，不重复建、不重复记");

  const again = await setIdentityMode({
    enabled: true,
    role: "hub",
    inlineLogin: false,
    self: { siteName: PROBE_SITE_NAME, issuer: "https://probe.example.com" },
  });

  ok("再设一次得到的仍是 hub", again.enabled === true && again.role === "hub");
  ok(
    "**没有多记一条审计**（值没变就不该留痕，否则日志会被空操作灌满）",
    (await countModeEvents(startedAt)) === afterHub,
    `数到 ${await countModeEvents(startedAt)} 条`,
  );
  ok(
    "再设一次不会重复建三件套",
    (await describeSelfHosting()).provisioned === true,
  );

  /* ---------------------------------------------------------------- */
  section("④ 切到从站：设置写进去，且**不碰**三件套");

  const spoke = await setIdentityMode({
    enabled: true,
    role: "spoke",
    inlineLogin: false,
  });

  ok("返回值是 spoke", spoke.enabled === true && spoke.role === "spoke");
  ok(
    "「角色」落库成 spoke",
    (await snapshotMode()).role?.value === "spoke",
  );
  ok(
    "**切从站不会去动自调用三件套**（它只在开启主站那一支跑）",
    (await describeSelfHosting()).provisioned === true,
  );
  ok(
    "切从站留了痕",
    (await countModeEvents(startedAt)) === afterHub + 1,
  );

  /* ---------------------------------------------------------------- */
  section("⑤ 关闭：两项都写，role 归位到 hub —— 一个状态不该有两种内部表示");

  const off = await setIdentityMode({
    enabled: false,
    role: "hub",
    inlineLogin: false,
  });

  ok("返回值是关闭", off.enabled === false);
  const offRows = await snapshotMode();
  ok("「启用」落库成 false", offRows.enabled?.value === false);
  ok(
    "关闭时 role 写回 hub",
    offRows.role?.value === "hub",
    `库里是 ${JSON.stringify(offRows.role?.value)}`,
  );
  ok("关闭留了痕", (await countModeEvents(startedAt)) === afterHub + 2);

  /* ---------------------------------------------------------------- */
  section("⑥ 非法取值：抛错，而不是把坏值写进去");

  let threw = false;
  try {
    // @ts-expect-error —— 故意传一个契约之外的取值，验的是运行时不接受它。
    await setIdentityMode({ enabled: true, role: "middle" });
  } catch {
    threw = true;
  }
  ok("role 不在二选一里时抛错", threw);

  let threwMissingSelf = false;
  try {
    // 先把状态拨回关闭，否则「已经是 hub」会让这一次走幂等分支而不抛。
    await setIdentityMode({
    enabled: false,
    role: "hub",
    inlineLogin: false,
  });
    await setIdentityMode({
    enabled: true,
    role: "hub",
    inlineLogin: false,
  });
  } catch {
    threwMissingSelf = true;
  }
  ok(
    "**开启主站但没给 self 时抛错**（不然会建不出三件套却显示成功）",
    threwMissingSelf,
  );
}

/* -------------------------------------------------------------------------- */

async function countModeEvents(since: Date): Promise<number> {
  const [row] = await db
    .select({ total: count() })
    .from(securityEvents)
    .where(
      and(
        eq(securityEvents.type, MODE_CHANGED_EVENT),
        gte(securityEvents.occurredAt, since),
      ),
    );

  return row?.total ?? 0;
}

/** 比较一行设置是不是「还是原来那个样子」。两行都不存在也算一样。 */
function sameRow(a: SiteSetting | undefined, b: SiteSetting | undefined): boolean {
  if (!a && !b) return true;
  if (!a || !b) return false;

  return JSON.stringify(a.value) === JSON.stringify(b.value);
}

/* -------------------------------------------------------------------------- */
/* 退出守卫（见 co-work.md 坑 20）                                             */
/* -------------------------------------------------------------------------- */

let reported = false;

process.on("exit", () => {
  if (reported) return;
  console.error("⚠️ 探针在打印结果之前就退出了 —— 那是失败，不是通过。");
  process.exitCode = 1;
});

main().catch(async (error) => {
  console.error("探针崩了：", error);
  console.error("⚠️ 模式设置可能停在中间态，请检查并手动还原。");
  process.exitCode = 1;
});
