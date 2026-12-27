/**
 * 受保护字段注册表的探针。会写库，但只写本探针造的行。
 *
 *   NODE_OPTIONS=--conditions=react-server npx tsx scripts/probe-protected-fields.ts
 *
 * 蝴蝶锁页的「已加密 N 个」、轮换的清点、轮换的重写，此前是三处各写一份。
 * 结果：真正在封存的域有四个（设置、身份、存储目标、私密随笔），而清点与重写只
 * 覆盖两个 —— 存储目标与随笔的密文对轮换不可见，旧代钥匙永远删不掉。
 * 2026-10-15 起三处都从 `PROTECTED_FIELDS` 派生，本探针钉住该事实来源。
 *
 * 覆盖：
 *   A. 注册表本身：条数、唯一 id、面向用户的字段非空、图标键在允许集合内；
 *   B. 界面目录从注册表派生：目录逐条等于注册表的投影，两边不可能各写一份；
 *   C. 封存点覆盖：src 里每个真的封存数据的文件都有对应注册项，注册项也都有封存点
 *      （新增一个域却不登记注册表，本节转红）；
 *   D. 计数：五个域的夹具分别被对应清点函数数到，合计与注册表求和一致；
 *      `getProtectionState().sealedCount` 等于注册表求和；
 *   E. 重写：逐域重写把夹具从旧钥搬到当前钥，且不动别的域（域内干净时才执行）；
 *   F. 安全收尾与残留：管理员真实密文行五域逐字节未变，本探针造的行残留 0。
 *
 * 判红方式（逐条照做一次）：
 *   - 删掉任意一条注册项：A / B / D 转红（目录与计数同时少一域，C 也会红）；
 *   - 把目录函数改成返回一份手写清单（与注册表脱钩）：改注册项的 label 之后 B 转红；
 *   - 让合计函数漏掉某一个域（手写清单的老形状）：D 的「合计等于注册表求和」转红；
 *   - 新建一个只封存数据、不在注册表里的域（或把对应表里某条删掉）：C 转红；
 *   - 注册表加一条无封存点的项：C 的「每条注册项都有封存点」转红。
 *
 * 「只改某条注册项的 label」不会红，而且属于预期行为 —— 目录由注册表派生，
 * 两处一起变，不存在漂移。要让 B 红，必须把目录与注册表脱钩。
 *
 * 不碰管理员真实数据：夹具一律用 `probe-pf` 前缀造，收尾按固定名字删；重写只在
 * 「该域除夹具外无别的密文」时才执行，否则跳过并打印原因。
 */

import "dotenv/config";

import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { eq, like } from "drizzle-orm";

import { forgetSettings } from "./lib-probe-settings-cache";
import { db } from "@/lib/db";
import {
  essays,
  identityInterkeys,
  identityTotpCredentials,
  keyringEntries,
  siteSettings,
  storageBackends,
  users,
} from "@/lib/db/schema";
import { ensure, listGenerations, resolve } from "@/lib/keyring";
import { sealData } from "@/lib/keyring/seal";
import {
  PROTECTED_FIELDS,
  countProtectedByKeyId,
  countProtectedValues,
  getProtectionState,
  protectedFieldCatalog,
  reencryptProtectedToCurrent,
} from "@/lib/services/settings-encryption";

/* --- 断言 --- */

let passed = 0;
const failures: string[] = [];

function ok(label: string, condition: boolean, detail = ""): void {
  if (condition) {
    passed += 1;
    console.log(`  ok    ${label}`);
  } else {
    failures.push(label);
    console.log(`  FAIL  ${label}${detail ? `  - ${detail}` : ""}`);
  }
}

function section(name: string): void {
  console.log(`\n== ${name}`);
}

let reported = false;

process.on("exit", () => {
  if (reported) return;

  console.error("\n警告：探针在打印结果之前就退出了，该情况算失败，不算通过。");
  process.exitCode = 1;
});

/* --- 夹具 --- */

const PROBE_KEY_NAME = "probe-pf";
const FIXTURE_SETTING_KEY = "probe.protectedFields.fixture";
const FIXTURE_ESSAY_SLUG = "probe-protected-fields-essay";
const FIXTURE_ESSAY_NULL_SLUG = "probe-protected-fields-essay-null";
const FIXTURE_BAD_KEY = "probe.protectedFields.badCipher";
/** 形如密文、但对应代数不在密钥环里：重写时 openValue 必定抛错。 */
const FIXTURE_BAD_VALUE =
  "enc:v2:data:99:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=";
const FIXTURE_STORAGE_LABEL = "probe-protected-fields-storage";
const FIXTURE_USERNAME = "probe-protected-fields-user";
const SETTINGS_PLAINTEXT = "probe-pf-settings-密封值";
const ESSAY_PLAINTEXT = "probe-pf-essay-密封值";
const STORAGE_PLAINTEXT = "probe-pf-storage-密封值";
const USER_PLAINTEXT = "probe-pf-user-密封值";

/*
  封存点与注册项的对应表。

  该表用于交叉核对，并非第二份事实来源：C 节两边都查 ——
  有文件在封存却未列入，或者列入项指向一个不存在的注册项，都会红。
  新增一个受保护的域时，注册表加一项、本表加一行，缺一边就红。
*/
const SEAL_OWNERS: Record<string, string> = {
  "src/lib/services/settings.ts": "settings.secrets",
  "src/lib/identity/federation.ts": "identity.interkeys",
  "src/lib/identity/self-hosting.ts": "identity.interkeys",
  "src/lib/identity/mfa/credentials.ts": "identity.totp",
  "src/lib/identity/protected-values.ts": "identity.interkeys",
  "src/lib/services/storage-backends.ts": "storage.secretAccessKey",
  "src/lib/services/user-protected-fields.ts": "users.protectedFields",
  "src/lib/services/users.ts": "users.protectedFields",
  "src/lib/security/essay-password.ts": "essays.privatePasswordHash",
  "src/lib/email/verification.ts": "email_verifications.email",
};

/*
   一个文件封存多个域时的补充对应（上面的表保持 1:1 不动）。

  第三批（password_hash）与邮箱两域补注册时，`services/users.ts` 一个文件里同时有
  三个域的清点/重写（成员资料、成员邮箱、登录口令），1:1 的表表达不了 —— 该会表现
  成「注册项无封存点」的假红。所以此处按文件列其额外拥有的注册项 id。
*/
const EXTRA_SEAL_OWNERS: Record<string, readonly string[]> = {
  "src/lib/services/users.ts": ["users.email", "users.passwordHash"],
};

/*
  封存了数据、但不是受保护字段域的地方。

  写在此处而不是放宽扫描：把「哪个封存点不算域」变成一个必须显式加一行的决定，
  而不是让扫描对某个目录全体闭眼。每条都要写清其封的是什么。
*/
const SEAL_NOT_A_DOMAIN: Record<string, string> = {
  "src/lib/security/migration-grant.ts":
    "「刚解锁」凭据，封的是带时间戳的载荷，不是库里的受保护字段",
};

const ICONS = new Set(["shield", "link", "key", "cloud", "lock", "user"]);

/*
  清掉本探针造的一切。按固定前缀删，不按逐个完整名字删。

  前缀与逐个名字的差别在崩溃路径上：上一次执行到一半被中断时，留下的可能是任一夹具名字
  （现有几条，或者将来新增的条目）。按完整名字删时，未列入的行留到下一次启动，
  撞上唯一索引，启动阶段直接崩 —— 崩溃前的清理还会把别的行带走，症状与原因离得很远。

  因此本函数是 `main()` 的第一件事（`await cleanup()`）：上一次留下的行必须先被带走，
  本次的插入才不会有唯一键冲突。
*/
async function cleanup(): Promise<void> {
  await db
    .delete(keyringEntries)
    .where(like(keyringEntries.name, `${PROBE_KEY_NAME}%`));
  await db
    .delete(siteSettings)
    .where(like(siteSettings.key, "probe.protectedFields.%"));
  await db.delete(essays).where(like(essays.slug, "probe-protected-fields-%"));
  await db
    .delete(storageBackends)
    .where(like(storageBackends.label, "probe-protected-fields-%"));
  await db.delete(users).where(like(users.username, "probe-protected-fields-%"));
}

/** 管理员真实密文行的快照，四个域各取一份。夹具行按固定名字排除。 */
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
  const userRows = await db
    .select({
      username: users.username,
      signature: users.signatureEnc,
      gender: users.genderEnc,
      genderCustom: users.genderCustomEnc,
      websiteName: users.websiteNameEnc,
      websiteUrl: users.websiteUrlEnc,
      github: users.githubUsernameEnc,
      discord: users.discordIdEnc,
    })
    .from(users);
  const interkeyRows = await db
    .select({ id: identityInterkeys.id, value: identityInterkeys.secretEncrypted })
    .from(identityInterkeys);
  const totpRows = await db
    .select({ id: identityTotpCredentials.id, value: identityTotpCredentials.secretEncrypted })
    .from(identityTotpCredentials);

  return JSON.stringify({
    settings: settingsRows.filter(
      (row) => row.key !== FIXTURE_SETTING_KEY && row.key !== FIXTURE_BAD_KEY,
    ),
    essays: essayRows.filter(
      (row) =>
        row.slug !== FIXTURE_ESSAY_SLUG && row.slug !== FIXTURE_ESSAY_NULL_SLUG,
    ),
    storage: storageRows.filter((row) => row.label !== FIXTURE_STORAGE_LABEL),
    users: userRows.filter((row) => row.username !== FIXTURE_USERNAME),
    interkeys: interkeyRows,
    totp: totpRows,
  });
}

/** 去掉注释再做文本扫描：注释里写一句 `sealValue("data", …)` 不算封存点。 */
function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^[ \t]*\/\/.*$/gm, "");
}

/** 递归列出 src 下的 .ts / .tsx 相对路径。 */
function sourceFiles(dir: string, base = "src"): string[] {
  const found: string[] = [];

  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    const relative = `${base}/${entry.name}`;

    if (entry.isDirectory()) {
      found.push(...sourceFiles(full, relative));
      continue;
    }

    if (/\.tsx?$/.test(entry.name)) found.push(relative);
  }

  return found;
}

async function main(): Promise<void> {
  await cleanup();

  const realBefore = await realCiphertextRows();

  const first = await ensure(PROBE_KEY_NAME);
  const material = await resolve(first);

  /* --- A. 注册表本身 --- */

  section("A. 注册表本身");

  /*
    数量判据取「不少于本轮的五个」，而不是写死等于五。

    写死等于五的话，正常扩大保护范围（加一条注册项）会把探针染红 —— 而扩大范围
    正是「加一条注册项，界面清单与数字自动跟上」要允许的事。删掉任意一条仍会红。
  */
  ok(
    `注册表不少于 5 个域（实际 ${PROTECTED_FIELDS.length}）`,
    PROTECTED_FIELDS.length >= 5,
  );

  const ids = PROTECTED_FIELDS.map((field) => field.id);
  ok("id 互不重复", new Set(ids).size === ids.length, ids.join(" / "));

  for (const field of PROTECTED_FIELDS) {
    ok(
      `${field.id} 有面向用户的名字与说明`,
      field.label.trim().length > 0 && field.description.trim().length > 0,
    );
    ok(`${field.id} 的图标键在允许集合内`, ICONS.has(field.icon), field.icon);
    ok(
      `${field.id} 有清点函数与重写函数`,
      typeof field.countByKeyId === "function" &&
        typeof field.reencryptToCurrent === "function",
    );
  }

  ok(
    "补上的两个域登记在册（存储目标与私密随笔）",
    ids.includes("storage.secretAccessKey") &&
      ids.includes("essays.privatePasswordHash"),
  );

  /* --- B. 界面目录从注册表派生 --- */

  section("B. 界面目录从注册表派生");

  const catalog = protectedFieldCatalog();

  ok("目录条数等于注册表条数", catalog.length === PROTECTED_FIELDS.length);

  const catalogMatches = PROTECTED_FIELDS.every((field, index) => {
    const entry = catalog[index];

    return (
      entry !== undefined &&
      entry.id === field.id &&
      entry.label === field.label &&
      entry.description === field.description &&
      entry.icon === field.icon
    );
  });

  ok("目录逐条等于注册表的投影", catalogMatches, JSON.stringify(catalog));
  ok(
    "目录不含服务端函数（可序列化）",
    catalog.every((entry) => Object.keys(entry).length === 4),
  );

  /* --- B2. 界面展示受保护范围 --- */

  section("B2. 界面展示受保护范围");

  /*
    2026-10-28 站主改版：蝴蝶锁页不再逐条列出注册表里的域与说明，改为
    产品层面的两列六类。注册表仍负责清点、重写与轮换，设置页也仍把目录
    投影进状态；本组钉住新的展示契约，避免改版时漏掉某一类。
  */
  const componentSource = readFileSync(
    "src/components/dashboard/butterfly-lock.tsx",
    "utf8",
  );
  const componentCode = stripComments(componentSource);
  const pageSource = readFileSync(
    "src/app/dashboard/settings/[group]/[section]/page.tsx",
    "utf8",
  );

  ok(
    "设置页把注册表投影塞进状态",
    pageSource.includes("protectedFields: protectedFieldCatalog()"),
    "设置页里找不到 protectedFields: protectedFieldCatalog()",
  );

  const protectedCategories = [
    "应用与集成密钥",
    "统一身份中心",
    "双重验证",
    "数据加密",
    "私密访问",
    "更多功能……",
  ];

  for (const label of protectedCategories) {
    ok(
      `界面出现受保护类别：${label}`,
      componentSource.includes(label),
      "butterfly-lock.tsx 里找不到该类别",
    );
  }

  ok(
    "界面不再逐条渲染注册表说明",
    !componentCode.includes("field.description"),
    "组件代码里仍在渲染注册表条的说明",
  );

  /* --- C. 封存点覆盖 --- */

  section("C. 封存点覆盖");

  const knownIds = new Set(ids);
  const sealPattern = /sealValue\(\s*("data"|KEYRING_NAME|DATA_NAME)\s*,/;
  const sealingFiles: string[] = [];

  for (const file of sourceFiles("src")) {
    const code = stripComments(readFileSync(file, "utf8"));
    if (sealPattern.test(code)) sealingFiles.push(file);
  }

  ok(`扫到 ${sealingFiles.length} 个封存点文件`, sealingFiles.length > 0);

  for (const file of sealingFiles) {
    /*
      两张表是两件事，皆须保留。

      `SEAL_NOT_A_DOMAIN`：该文件确有封存，但封存的并非库内受保护字段
      （例如「刚解锁」凭据），故不该有注册项。

      `EXTRA_SEAL_OWNERS`：一个文件可同时拥有多个注册项（`users.ts` 现承载成员资料
      七列、邮箱与口令散列三个域），1:1 的 `SEAL_OWNERS` 表达不了。
    */
    if (file in SEAL_NOT_A_DOMAIN) continue;

    const owners = [SEAL_OWNERS[file], ...(EXTRA_SEAL_OWNERS[file] ?? [])].filter(
      (id): id is string => id !== undefined,
    );
    const unknown = owners.filter((id) => !knownIds.has(id));

    ok(
      `${file} 的封存在注册表里有对应项`,
      owners.length > 0 && unknown.length === 0,
      owners.length === 0
        ? "该文件无对应注册项"
        : `指向不存在的注册项 ${unknown.join(" / ")}`,
    );
  }

  for (const [file, reason] of Object.entries(SEAL_NOT_A_DOMAIN)) {
    ok(
      `豁免表里的 ${file} 真的在封存、且理由写着封的是什么`,
      sealingFiles.includes(file) && reason.length > 8,
      sealingFiles.includes(file) ? "理由太短" : "该文件里找不到 sealValue(data, …)",
    );
  }

  const ownersUsed = new Set([
    ...Object.values(SEAL_OWNERS),
    ...Object.values(EXTRA_SEAL_OWNERS).flat(),
  ]);

  for (const id of ids) {
    ok(`注册项 ${id} 有对应的封存点`, ownersUsed.has(id), "无文件在封存该域");
  }

  const declared = [
    ...Object.entries(SEAL_OWNERS).map(
      ([file, owner]) => [file, [owner]] as const,
    ),
    ...Object.entries(EXTRA_SEAL_OWNERS).map(
      ([file, owners]) => [file, [...owners]] as const,
    ),
  ];

  for (const [file, owners] of declared) {
    ok(
      `对应表里的 ${file} 真的在封存数据`,
      sealingFiles.includes(file),
      "该文件里找不到 sealValue(data, …)",
    );

    for (const owner of owners) {
      ok(`对应表里的 ${file} 指向已登记的 ${owner}`, knownIds.has(owner));
    }
  }

  /*
    轮换的两个入口必须走注册表，而不是另行列出各域。

    行为层的覆盖在 E 节（逐域重写）与 probe-key-rotation（退役闸门）；本处钉住接线，
    免得有人把 key-rotation.ts 改回「手写两个域」而两个探针都不报。
  */
  const rotationSource = stripComments(
    readFileSync("src/lib/services/key-rotation.ts", "utf8"),
  );

  ok(
    "轮换的清点走注册表",
    /countProtectedByKeyId\(/.test(rotationSource),
    "key-rotation.ts 里找不到 countProtectedByKeyId(",
  );
  ok(
    "轮换的重写走注册表",
    /reencryptProtectedToCurrent\(/.test(rotationSource),
    "key-rotation.ts 里找不到 reencryptProtectedToCurrent(",
  );

  /* --- D. 计数 --- */

  section("D. 计数");

  const sealedSettings = sealData(SETTINGS_PLAINTEXT, first, material);
  const sealedEssay = sealData(ESSAY_PLAINTEXT, first, material);
  const sealedStorage = sealData(STORAGE_PLAINTEXT, first, material);
  const sealedUser = sealData(USER_PLAINTEXT, first, material);

  await db.insert(siteSettings).values({
    key: FIXTURE_SETTING_KEY,
    value: sealedSettings,
    category: "general",
    exposure: "private",
  });
  forgetSettings();
  await db.insert(essays).values({
    title: "注册表探针夹具",
    slug: FIXTURE_ESSAY_SLUG,
    content: "注册表探针夹具",
    isPrivate: true,
    privatePasswordHash: sealedEssay,
  });
  /*
    未设密码的随笔：该列为 NULL。该行不属于任何一代钥匙，计数与重写都必须跳过。
    站里大多数随笔正是该形状，跳过逻辑错了会让重写往 NULL 行写密文。
  */
  await db.insert(essays).values({
    title: "注册表探针空密码夹具",
    slug: FIXTURE_ESSAY_NULL_SLUG,
    content: "注册表探针空密码夹具",
  });

  await db.insert(storageBackends).values({
    label: FIXTURE_STORAGE_LABEL,
    endpoint: "https://probe.example.invalid",
    bucket: "probe-bucket",
    accessKeyId: "probe-access-key",
    secretAccessKey: sealedStorage,
  });
  await db.insert(users).values({
    username: FIXTURE_USERNAME,
    email: `${FIXTURE_USERNAME}@example.invalid`,
    nickname: "注册表探针夹具",
    signatureEnc: sealedUser,
  });

  const byKey = await countProtectedByKeyId();
  ok(
    "四个域的夹具都在同一代上（合计 4）",
    byKey.get(`${PROBE_KEY_NAME}:1`) === 4,
    `实际 ${byKey.get(`${PROBE_KEY_NAME}:1`) ?? 0}`,
  );

  const fieldById = new Map(PROTECTED_FIELDS.map((field) => [field.id, field]));
  const settingsCount = await fieldById.get("settings.secrets")?.countByKeyId();
  const essayCount =
    await fieldById.get("essays.privatePasswordHash")?.countByKeyId();
  const storageCount =
    await fieldById.get("storage.secretAccessKey")?.countByKeyId();
  const userCount = await fieldById.get("users.protectedFields")?.countByKeyId();

  ok(
    "设置域的清点数到本域夹具",
    settingsCount?.get(`${PROBE_KEY_NAME}:1`) === 1,
    `实际 ${settingsCount?.get(`${PROBE_KEY_NAME}:1`) ?? 0}`,
  );
  ok(
    "随笔域的清点数到本域夹具",
    essayCount?.get(`${PROBE_KEY_NAME}:1`) === 1,
    `实际 ${essayCount?.get(`${PROBE_KEY_NAME}:1`) ?? 0}`,
  );
  ok(
    "用户域的清点数到本域夹具",
    userCount?.get(`${PROBE_KEY_NAME}:1`) === 1,
    `实际 ${userCount?.get(`${PROBE_KEY_NAME}:1`) ?? 0}`,
  );
  ok(
    "随笔域不数 NULL 行",
    essayCount?.get(`${PROBE_KEY_NAME}:1`) === 1,
    `实际 ${essayCount?.get(`${PROBE_KEY_NAME}:1`) ?? 0}（NULL 行被算进来了）`,
  );
  ok(
    "存储域的清点数到本域夹具",
    storageCount?.get(`${PROBE_KEY_NAME}:1`) === 1,
    `实际 ${storageCount?.get(`${PROBE_KEY_NAME}:1`) ?? 0}`,
  );

  const total = await countProtectedValues();
  const summed = [...byKey.values()].reduce((sum, n) => sum + n, 0);

  ok("合计等于按 keyId 的求和", total === summed, `${total} 对 ${summed}`);

  const state = await getProtectionState();
  ok(
    "界面「已加密」数就是注册表求和",
    state.sealedCount === total,
    `${state.sealedCount} 对 ${total}`,
  );

  /* --- E. 重写（域内干净时才执行） --- */

  section("E. 重写");

  /*
    当前代数据钥匙从密钥环读，不写死代数。轮换过一次之后代数就会变，
    写死会让本节在轮换过的站点上无故转红。
  */
  const dataGenerations = await listGenerations("data");
  const currentData = dataGenerations.find((entry) => entry.active) ?? null;
  const currentKeyId = currentData?.keyId ?? "";

  if (currentData === null) {
    console.log("  · 本站尚无数据钥匙，E 节跳过（无当前代可写）");
  }

  /**
   * 该域里除夹具之外，还有别的陈旧密文吗。有就跳过本域重写，不替站主改真实值。
   *
   * 判据是「陈旧」而非「存在」：位于当前代上的真实值，重写会记为 alreadyCurrent，
   * 不写库。真正危险的只有把站主的旧代密文一并搬走，而搬旧代密文属于轮换按钮的
   * 职责，不属于探针。
   */
  async function domainHasStaleForeignSealed(
    domain: "settings" | "essays" | "storage" | "users",
  ): Promise<boolean> {
    const counts =
      domain === "settings"
        ? await fieldById.get("settings.secrets")?.countByKeyId()
        : domain === "essays"
          ? await fieldById.get("essays.privatePasswordHash")?.countByKeyId()
          : domain === "storage"
            ? await fieldById.get("storage.secretAccessKey")?.countByKeyId()
            : await fieldById.get("users.protectedFields")?.countByKeyId();

    for (const [keyId, count] of counts ?? []) {
      if (keyId === `${PROBE_KEY_NAME}:1`) continue;
      if (keyId !== currentKeyId && count > 0) return true;
    }

    return false;
  }

  for (const [domain, fieldId] of currentData === null
    ? []
    : ([
        ["settings", "settings.secrets"],
        ["essays", "essays.privatePasswordHash"],
        ["storage", "storage.secretAccessKey"],
        ["users", "users.protectedFields"],
      ] as const)) {
    if (await domainHasStaleForeignSealed(domain)) {
      console.log(`  · ${domain} 域还有别的密文，本域重写跳过（不替站主改真实值）`);
      continue;
    }

    const field = fieldById.get(fieldId);
    if (field === undefined) {
      ok(`${domain} 域的重写在注册表里找得到`, false, fieldId);
      continue;
    }

    const result = await field.reencryptToCurrent(currentKeyId);

    ok(
      `${domain} 域重写了 1 个夹具`,
      result.rewritten === 1,
      `实际 ${result.rewritten}`,
    );
  }

  const [nullEssay] = await db
    .select({ value: essays.privatePasswordHash })
    .from(essays)
    .where(eq(essays.slug, FIXTURE_ESSAY_NULL_SLUG));

  ok(
    "重写之后 NULL 行仍然为 NULL（未写成密文）",
    nullEssay?.value === null,
    String(nullEssay?.value),
  );

  /*
    解不开的密文：对应代数不在密钥环里（主密钥换过，或者数据坏了）。重写必须抛错，
    而且该行保持原样 —— 先写后读的实现会在此处把一个读得出来的值变成读不出来的。
  */
  if (currentData !== null) {
    console.log("\n  · 解不开的密文");

    await db.insert(siteSettings).values({
      key: FIXTURE_BAD_KEY,
      value: FIXTURE_BAD_VALUE,
      category: "general",
      exposure: "private",
    });
    forgetSettings();

    let badThrew = false;
    try {
      await fieldById.get("settings.secrets")?.reencryptToCurrent(currentKeyId);
    } catch {
      badThrew = true;
    }

    const [badRow] = await db
      .select({ value: siteSettings.value })
      .from(siteSettings)
      .where(eq(siteSettings.key, FIXTURE_BAD_KEY));

    ok("解不开的密文让重写抛错（未静默跳过）", badThrew);
    ok(
      "该行逐字节保持原样",
      badRow?.value === FIXTURE_BAD_VALUE,
      String(badRow?.value).slice(0, 40),
    );

    await db.delete(siteSettings).where(eq(siteSettings.key, FIXTURE_BAD_KEY));
    forgetSettings();
  }

  /*
    轮换按钮走的全局函数必须遍历全部注册域。

    逐域调用只证明每个域自身能被重写；漏掉某个域的写法藏在全局循环里。
    因此先确认「所有域都无陈旧的外来密文」，再真的调用一次全局函数。
  */
  const domains = ["settings", "essays", "storage", "users"] as const;
  const anyStaleForeign = (
    await Promise.all(domains.map((domain) => domainHasStaleForeignSealed(domain)))
  ).some(Boolean);

  if (currentData === null || anyStaleForeign) {
    console.log(
      "  · 全局重写本条跳过：本站无数据钥匙，或某个域还有陈旧的外来密文",
    );
  } else {
    /*
      逐域重写已把所有夹具搬到当前代，因此先把成员域夹具重新封回旧代。
      全局函数必须搬回当前代；某个域未进全局循环时，rewritten 会少一个。
    */
    await db
      .update(users)
      .set({ signatureEnc: sealedUser })
      .where(eq(users.username, FIXTURE_USERNAME));

    const global = await reencryptProtectedToCurrent(currentKeyId);

    ok(
      "全局重写覆盖全部注册域（成员域夹具被搬回当前代）",
      global.rewritten === 1,
      `实际 rewritten=${global.rewritten}（漏掉一个域时会少一个）`,
    );
  }

  const byKeyAfter = await countProtectedByKeyId();

  ok(
    "重写之后夹具都在当前数据钥匙上",
    (byKeyAfter.get(currentKeyId) ?? 0) >= 4,
    `当前代上 ${byKeyAfter.get(currentKeyId) ?? 0} 个`,
  );
  ok(
    "旧代上的夹具已经搬空",
    (byKeyAfter.get(`${PROBE_KEY_NAME}:1`) ?? 0) === 0,
    `实际 ${byKeyAfter.get(`${PROBE_KEY_NAME}:1`) ?? 0}`,
  );

  /* --- F. 安全收尾与残留 --- */

  section("F. 安全收尾与残留");

  await cleanup();

  const realAfter = await realCiphertextRows();

  ok("管理员真实密文行（五域）逐字节未变", realAfter === realBefore);
  console.log(
    `    · 真实密文快照 ${realAfter.length} 字节，与执行前${realAfter === realBefore ? "一致" : "不一致"}`,
  );

  const leftovers = await db
    .select({ id: siteSettings.id })
    .from(siteSettings)
    .where(like(siteSettings.key, "probe.protectedFields.%"));
  const leftoverEssays = await db
    .select({ id: essays.id })
    .from(essays)
    .where(like(essays.slug, "probe-protected-fields-%"));
  const leftoverStorage = await db
    .select({ id: storageBackends.id })
    .from(storageBackends)
    .where(eq(storageBackends.label, FIXTURE_STORAGE_LABEL));
  const leftoverKeys = await db
    .select({ id: keyringEntries.id })
    .from(keyringEntries)
    .where(like(keyringEntries.name, `${PROBE_KEY_NAME}%`));
  const leftoverUsers = await db
    .select({ id: users.id })
    .from(users)
    .where(like(users.username, "probe-protected-fields-%"));

  ok(
    "残留 0 行（设置 / 随笔 / 存储 / 成员 / 密钥环）",
    leftovers.length +
      leftoverEssays.length +
      leftoverStorage.length +
      leftoverUsers.length +
      leftoverKeys.length ===
      0,
    `设置 ${leftovers.length}、随笔 ${leftoverEssays.length}、存储 ${leftoverStorage.length}、成员 ${leftoverUsers.length}、密钥环 ${leftoverKeys.length}`,
  );

  console.log(`\n汇总：通过 ${passed} / 失败 ${failures.length}`);

  if (failures.length > 0) {
    console.log("\n失败清单：");
    for (const failure of failures) console.log(`  FAIL  ${failure}`);
  }

  reported = true;
  process.exit(failures.length === 0 ? 0 : 1);
}

main().catch(async (error) => {
  console.error("\n警告：探针抛错，尽力清理后退出：", error);

  try {
    await cleanup();
  } catch (cleanupError) {
    console.error("警告：清理也失败了：", cleanupError);
  }

  reported = true;
  process.exitCode = 1;
});
