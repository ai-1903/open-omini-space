/**
 * 工程审查 R1 批次的判据：E01、E02、E04。
 *
 * 运行：
 *
 *   NODE_OPTIONS=--conditions=react-server tsx scripts/probe-audit-r1.ts
 *
 * 环境与副作用：
 *
 * - 需要可连的开发数据库（E04 读取 `drizzle.__drizzle_migrations` 的真实记账）；
 *   只读，不写库、不造夹具、不执行迁移。
 * - E01 直接在内存里替换受保护字段注册表的内容，结束后恢复。
 * - E02 用注入依赖替身制造「标记持久化失败」，不接触数据库。
 * - E04 在系统临时目录生成迁移清单夹具，通过 `MIGRATIONS_DIR` 指给核对函数；
 *   临时目录用完删除。
 *
 * 成功条件：全部断言通过且退出码为 0。本文件不写库，但 E04 依赖真实记账表，
 * 因此仍按「需要数据库」登记在 preflight 清单里。
 */
import "dotenv/config";

import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import {
  PROTECTED_FIELDS,
  detectPendingEncryptionOverFields,
  hasPendingEncryption,
  pendingEncryptionFieldIds,
  settleMigrationPendingMarker,
  type MigrationMarkerDeps,
  type PendingDetection,
  type ProtectedField,
} from "@/lib/services/settings-encryption";
import { inspectSchema } from "@/lib/db/schema-guard";

const ROOT = path.join(import.meta.dirname, "..");

let passed = 0;
const failures: string[] = [];

function check(label: string, condition: boolean, detail = "") {
  if (condition) {
    passed += 1;
    console.log(`  ok    ${label}`);
    return;
  }

  failures.push(`${label}${detail === "" ? "" : ` — ${detail}`}`);
  console.log(`  FAIL  ${label}${detail === "" ? "" : ` — ${detail}`}`);
}

function section(title: string) {
  console.log(`\n${title}`);
}

/** 一个只实现判定与最小计数字段的注册项替身。 */
function fakeField(
  id: string,
  hasPending: () => Promise<boolean>,
): ProtectedField {
  return {
    id,
    label: id,
    description: id,
    icon: "shield",
    countByKeyId: async () => new Map<string, number>(),
    reencryptToCurrent: async () => ({ rewritten: 0, alreadyCurrent: 0 }),
    hasPending,
  };
}

function throwingField(id: string): ProtectedField {
  return fakeField(id, async () => {
    throw new Error(`isolated detection failure: ${id}`);
  });
}

function pendingField(id: string): ProtectedField {
  return fakeField(id, async () => true);
}

function falseField(id: string): ProtectedField {
  return fakeField(id, async () => false);
}

/**
 * E01：把注册表临时替换成注入数组，证明判定失败不会被解释为「全部完成」。
 *
 * 用整份替换而不是追加，读数才不受真实库里当前状态影响。
 */
async function assertDetectionFailureIsNotDone() {
  section("E01 判定失败不得解释为无待迁");

  const registry = PROTECTED_FIELDS as ProtectedField[];
  const backup = registry.splice(0, registry.length);
  const quietWarn = console.warn;
  console.warn = () => {};

  try {
    registry.push(throwingField("probe.e01.throws"));

    const alone = await detectPendingEncryptionOverFields(registry);
    check(
      "逐域结果把抛错域记进失败清单",
      alone.failedFieldIds.includes("probe.e01.throws") && alone.pendingFieldIds.length === 0,
      JSON.stringify(alone),
    );
    check(
      "其他域为假时，判定失败不得返回「无待迁」",
      (await hasPendingEncryption()) === true,
      "判定器返回 false，说明失败被当成完成",
    );
    check(
      "失败域出现在待迁域清单里（诊断不丢失败域）",
      (await pendingEncryptionFieldIds()).includes("probe.e01.throws"),
      JSON.stringify(await pendingEncryptionFieldIds()),
    );

    registry.push(pendingField("probe.e01.pending"));

    const mixed = await detectPendingEncryptionOverFields(registry);
    check(
      "其他域为真时，待迁域与失败域分别保留",
      mixed.pendingFieldIds.includes("probe.e01.pending")
        && mixed.failedFieldIds.includes("probe.e01.throws")
        && mixed.pendingFieldIds.length === 1
        && mixed.failedFieldIds.length === 1,
      JSON.stringify(mixed),
    );
    check("其他域为真时判定器仍返回真", (await hasPendingEncryption()) === true);
    check(
      "其他域为真时待迁域清单同时包含真与未知两类",
      (await pendingEncryptionFieldIds()).sort().join(",")
        === ["probe.e01.pending", "probe.e01.throws"].sort().join(","),
      JSON.stringify(await pendingEncryptionFieldIds()),
    );

    registry.splice(0, registry.length, falseField("probe.e01.false"));

    const clean = await detectPendingEncryptionOverFields(registry);
    check(
      "对照：所有域判定成功且无待迁时返回干净结果",
      clean.pendingFieldIds.length === 0 && clean.failedFieldIds.length === 0,
      JSON.stringify(clean),
    );
    check("对照：所有域判定成功且无待迁时判定器返回假", (await hasPendingEncryption()) === false);
    check(
      "对照：干净状态下待迁域清单为空",
      (await pendingEncryptionFieldIds()).length === 0,
    );
  } finally {
    registry.splice(0, registry.length, ...backup);
    console.warn = quietWarn;
  }
}

/** E02：标记写失败之后不得结算进程内缓存，两次连续请求都要按待迁处理。 */
async function assertMarkerWriteFailureKeepsProtection() {
  section("E02 标记写入失败后不得结算缓存");

  const pending: PendingDetection = { pendingFieldIds: ["probe.e02.pending"], failedFieldIds: [] };
  const clean: PendingDetection = { pendingFieldIds: [], failedFieldIds: [] };
  const unknown: PendingDetection = { pendingFieldIds: [], failedFieldIds: ["probe.e02.unknown"] };

  let detectCalls = 0;
  let writeCalls = 0;
  const deps: MigrationMarkerDeps = {
    read: async () => null,
    detect: async () => {
      detectCalls += 1;
      return pending;
    },
    write: async () => {
      writeCalls += 1;
      throw new Error("isolated persistence failure");
    },
  };

  const latch = { settled: false };
  const first = await settleMigrationPendingMarker(deps, latch);
  const second = await settleMigrationPendingMarker(deps, latch);

  check("写失败时第一次请求返回待迁", first === true, `first=${String(first)}`);
  check(
    "写失败后第二次请求仍返回待迁（不得回落到 false）",
    second === true,
    `second=${String(second)}`,
  );
  check(
    "写失败后未结算缓存，第二次请求重新判定",
    detectCalls >= 2 && writeCalls >= 2,
    `detect=${detectCalls} write=${writeCalls}`,
  );

  let restartDetects = 0;
  const restartDeps: MigrationMarkerDeps = {
    read: async () => null,
    detect: async () => {
      restartDetects += 1;
      return pending;
    },
    write: async () => {},
  };
  const restarted = await settleMigrationPendingMarker(restartDeps, { settled: false });
  check("重启后的新进程重新判定并写入结论", restarted === true && restartDetects === 1);

  let cachedDetects = 0;
  let store: boolean | null = null;
  const successDeps: MigrationMarkerDeps = {
    read: async () => store,
    detect: async () => {
      cachedDetects += 1;
      return clean;
    },
    write: async (value) => {
      store = value;
    },
  };
  const successLatch = { settled: false };
  const cleanFirst = await settleMigrationPendingMarker(successDeps, successLatch);
  const cleanSecond = await settleMigrationPendingMarker(successDeps, successLatch);

  check("写成功后读回标记为假", cleanFirst === false && store === false);
  check("写成功后缓存已结算，第二次不再判定", cleanSecond === false && cachedDetects === 1);

  let unknownWriteCalls = 0;
  const unknownDeps: MigrationMarkerDeps = {
    read: async () => null,
    detect: async () => unknown,
    write: async () => {
      unknownWriteCalls += 1;
      throw new Error("isolated persistence failure");
    },
  };
  const unknownLatch = { settled: false };
  const unknownFirst = await settleMigrationPendingMarker(unknownDeps, unknownLatch);
  const unknownSecond = await settleMigrationPendingMarker(unknownDeps, unknownLatch);

  check(
    "状态未知时按待迁方向返回真（不得写成已完成）",
    unknownFirst === true && unknownSecond === true,
  );
  check(
    "状态未知且写失败时不结算缓存",
    unknownWriteCalls >= 2,
    `write=${unknownWriteCalls}`,
  );

  const markerDeps: MigrationMarkerDeps = {
    read: async () => true,
    detect: async () => {
      detectCalls += 100;
      return pending;
    },
    write: async () => {},
  };
  check(
    "标记行已存在时直接读行，不再执行判定器",
    (await settleMigrationPendingMarker(markerDeps, { settled: false })) === true,
  );
}

/* E04                                                                        */

type JournalEntry = { tag: string; when: number };

function readRealJournal(): JournalEntry[] {
  const raw = readFileSync(path.join(ROOT, "drizzle/meta/_journal.json"), "utf8");
  const parsed = JSON.parse(raw) as { entries?: JournalEntry[] };

  return Array.isArray(parsed.entries) ? parsed.entries : [];
}

/** 在临时目录里生成一份只含指定条目数的迁移清单。 */
function fixtureFolder(entries: JournalEntry[]): string {
  const folder = mkdtempSync(path.join(tmpdir(), "probe-r1-migrations-"));

  mkdirSync(path.join(folder, "meta"), { recursive: true });
  writeFileSync(
    path.join(folder, "meta", "_journal.json"),
    JSON.stringify({ entries }, null, 2),
  );

  return folder;
}

async function withFixture<T>(entries: JournalEntry[], run: () => Promise<T>): Promise<T> {
  const folder = fixtureFolder(entries);
  const previous = process.env.MIGRATIONS_DIR;
  process.env.MIGRATIONS_DIR = folder;

  try {
    return await run();
  } finally {
    if (previous === undefined) delete process.env.MIGRATIONS_DIR;
    else process.env.MIGRATIONS_DIR = previous;
    rmSync(folder, { recursive: true, force: true });
  }
}

/** E04：缺项按迁移身份判，历史多余记账不能抵消。 */
async function assertMissingMigrationByIdentity() {
  section("E04 迁移缺项按身份判断，数量不能抵消");

  const journal = readRealJournal();
  check("真实迁移清单可读且非空", journal.length > 0, `entries=${journal.length}`);

  const last = journal[journal.length - 1];
  const missingTag = "9999_probe_missing_migration";
  const missingWhen = last.when + 1_000_000_000;
  const fabricated: JournalEntry = { tag: missingTag, when: missingWhen };

  const behind = await withFixture([last, fabricated], () => inspectSchema());
  check(
    "已应用 1 条且清单多一条时判为落后（记账总数远大于清单数也一样）",
    behind.status === "behind",
    JSON.stringify(behind),
  );

  if (behind.status === "behind") {
    check(
      "落后状态点名缺的是哪一条迁移",
      Array.isArray(behind.missing) && behind.missing.includes(missingTag),
      JSON.stringify(behind.missing),
    );
  } else {
    check("落后状态点名缺的是哪一条迁移", false, "状态不是 behind，无法点名");
  }

  const subset = journal.slice(-3);
  const current = await withFixture(subset, () => inspectSchema());
  check(
    "清单是真实记账的子集时判为一致（库领先不影响）",
    current.status === "current",
    JSON.stringify(current),
  );

  const empty = await withFixture([], () => inspectSchema());
  check("空清单（无法据此证明落后）也判为一致", empty.status === "current", JSON.stringify(empty));

  const real = await inspectSchema();
  check(
    "仓库自带迁移清单对开发库判为一致（身份与真实记账对得上）",
    real.status === "current",
    JSON.stringify(real),
  );

  if (real.status !== "current") {
    check(
      "仓库自带清单缺项可点名",
      real.status === "behind" && Array.isArray(real.missing) && real.missing.length > 0,
      JSON.stringify(real),
    );
  }
}

async function main() {
  await assertDetectionFailureIsNotDone();
  await assertMarkerWriteFailureKeepsProtection();
  await assertMissingMigrationByIdentity();
}

let reported = false;

process.on("exit", () => {
  if (reported) return;
  console.error("探针在打印结果之前就退出了，按失败处理。");
  process.exitCode = 1;
});

main()
  .then(() => {
    reported = true;
    console.log(`\nR1 判据：${passed} 条通过，${failures.length} 条失败。`);
    if (failures.length > 0) {
      for (const failure of failures) console.log(`  FAIL  ${failure}`);
      process.exitCode = 1;
    }
  })
  .catch((error) => {
    reported = true;
    console.error("判据脚本内部出错：", error);
    process.exitCode = 1;
  });
