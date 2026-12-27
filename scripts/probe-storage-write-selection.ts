/**
 * 存储写入选取：enabled 过滤与 requirePrivate 回退。
 *
 *   NODE_OPTIONS=--conditions=react-server npx tsx scripts/probe-storage-write-selection.ts
 *
 * 覆盖 `writeBackend()`（services/storage.ts）此前零判据的一段：写入选取只认
 * 已启用的目标，`requirePrivate` 只在私有目标里挑，挑不到就落本地。
 *
 * 全程不需要 S3 连通：两个目标都用 RFC 2606 的 `.invalid` 域名，只测选取。
 *
 * 判据靠错误种类分开两种情况，只断言「抛错」是分不出来的：
 *   malformed    目标没被选中（停用、或不满足 requirePrivate）
 *   unreachable  目标被选中了，随后连不上
 *
 * 判红方式（逐条给出把哪一处放宽会转红）：
 *   - 去掉 `writeBackend()` 里的 `filter((target) => target.enabled)`：
 *     「停用目标回 malformed」转红（会变成 unreachable，甚至写成功）。
 *   - 去掉 `requirePrivate` 的 private 过滤：「无私有目标时落本地」转红
 *     （会去连 public-read 的目标）。
 *   - 把「指定目标落空」改成静默回退到本机：5 条转红（停用目标组三条，加上选取组
 *     的两条）。改成静默回退到第一个可用目标同样转红，实测 4 条；两种读法都成立，
 *     差别只在条数 —— 照本文件头做变异时，两条路径都不算做错。
 *   - 把 `writeBackend()` 里的 `if (options.targetId === null)` 改成 `if (false)`：
 *     「targetId 为 null 时回到本机」转红。
 *
 * 会写库与写盘：只碰本探针自造的两条存储目标行（label 前缀 `probe-write-select-`）
 * 与第四、五节落下的本地上传文件。结尾两处残留都查：数据库行与本机文件。
 *
 * 收尾不经 `removeObject()`：`readBackends()` 会把全部目标（含停用的）列进删除链
 * —— 该函数服务的是「停用的目标里已有的对象仍要删得掉」，因此远端不可达时
 * `removeObject()` 必然抛。本探针按路径直接删自造的一个文件。
 */

import "dotenv/config";

import { readdir, rm, stat } from "node:fs/promises";
import path from "node:path";

import { like } from "drizzle-orm";

import { db } from "../src/lib/db";
import { storageBackends } from "../src/lib/db/schema";
import {
  StorageError,
  keyFromUrl,
  putObject,
} from "../src/lib/services/storage";
import {
  createStorageBackend,
  setStorageBackendEnabled,
  updateStorageBackend,
} from "../src/lib/services/storage-backends";
import { listStorageTargets } from "../src/lib/services/storage-targets";
import type { StorageBackendInput } from "../src/lib/validation/storage-backends";

let pass = 0;
let failed = 0;

function check(label: string, condition: boolean, detail = ""): void {
  if (condition) {
    pass += 1;
    console.log(`  ok    ${label}`);
    return;
  }

  failed += 1;
  console.error(`  FAIL  ${label}${detail === "" ? "" : `  (${detail})`}`);
}

function section(name: string): void {
  console.log(`\n${name}`);
}

const PROBE_PREFIX = "probe-write-select-";
const SECRET = "secret-abcdefghijklmnop-0123456789";
const DIRECTORY = "probe-write-select";

/** 一份假 endpoint 的目标输入。两个目标只差 label 与 access。 */
function inputOf(
  label: string,
  access: StorageBackendInput["access"],
): StorageBackendInput {
  return {
    label: `${PROBE_PREFIX}${label}`,
    endpoint: `https://${PROBE_PREFIX}${label}.invalid`,
    bucket: "probe-bucket",
    region: "auto",
    accessKeyId: "probe-access-key-id",
    secretAccessKey: SECRET,
    pathPrefix: "",
    access,
    enabled: true,
  };
}

type Caught = {
  name: string;
  kind: string | null;
  message: string;
};

/** 执行一次动作，把抛出来的东西收成可断言的三元组；没抛就是 null。 */
async function caught(run: () => Promise<unknown>): Promise<Caught | null> {
  try {
    await run();
    return null;
  } catch (error) {
    if (error instanceof StorageError) {
      return { name: error.name, kind: error.kind, message: error.message };
    }

    return {
      name: error instanceof Error ? error.name : "unknown",
      kind: null,
      message: error instanceof Error ? error.message : String(error),
    };
  }
}

/** 本探针写下的本地上传目录。与 services/storage.ts 的 ROOT 同一口径。 */
function probeUploadDir(): string {
  return path.join(process.cwd(), "storage", "uploads", DIRECTORY);
}

/** 该目录是否还在。文件为 0 而目录仍在，也算残留。 */
async function probeUploadDirExists(): Promise<boolean> {
  try {
    return (await stat(probeUploadDir())).isDirectory();
  } catch {
    return false;
  }
}

/** 该目录下还剩几个文件；目录不在就是 0。 */
async function probeUploadResidue(): Promise<number> {
  try {
    const names = await readdir(probeUploadDir());
    return names.length;
  } catch {
    return 0;
  }
}

async function cleanupTargets(): Promise<void> {
  await db
    .delete(storageBackends)
    .where(like(storageBackends.label, `${PROBE_PREFIX}%`));
}

async function main(): Promise<void> {
  await cleanupTargets();

  /** 本探针造的两条目标；收尾要先把两条让开。 */
  const createdIds: string[] = [];
  /** 第四节的离线判据要求「无别的启用目标」；临时让开的在结尾恢复。 */
  const suspended: string[] = [];

  try {
    section("一、夹具：一个启用、一个停用的私有假 endpoint 目标");

    const createdA = await createStorageBackend(
      inputOf("enabled", "private"),
    );
    const createdB = await createStorageBackend(
      inputOf("disabled", "private"),
    );

    check("目标 A 建好", createdA.ok, createdA.ok ? "" : createdA.message);
    check("目标 B 建好", createdB.ok, createdB.ok ? "" : createdB.message);

    if (!createdA.ok || !createdB.ok) {
      console.log("\n夹具没建起来，后面几节无意义。");
      return;
    }

    const idA = createdA.id;
    const idB = createdB.id;

    createdIds.push(idA, idB);

    const disabledB = await setStorageBackendEnabled(idB, false);

    check("目标 B 已停用", disabledB.ok, disabledB.ok ? "" : disabledB.message);

    section("二、停用的目标不能被写入选取");

    const putToDisabled = await caught(() =>
      putObject({
        directory: DIRECTORY,
        extension: "txt",
        body: Buffer.from("probe"),
        targetId: idB,
      }),
    );

    check("指定停用目标会抛", putToDisabled !== null, JSON.stringify(putToDisabled));

    /*
      判据是错误种类：malformed 表示「没被选中」，也就是停用过滤在起作用。
      若过滤被去掉，本断言会变成 unreachable（被选中、随后连不上）。
    */
    check(
      "错误种类是 malformed（没被选中），不是 unreachable",
      putToDisabled?.kind === "malformed",
      JSON.stringify(putToDisabled),
    );
    check(
      "错误名是 StorageError，且提示语点名目标不可用",
      putToDisabled?.name === "StorageError" &&
        (putToDisabled?.message ?? "").includes("指定的存储目标不可用"),
      JSON.stringify(putToDisabled),
    );

    section("三、启用的目标会被选中（失败出现在连通一步）");

    const putToEnabled = await caught(() =>
      putObject({
        directory: DIRECTORY,
        extension: "txt",
        body: Buffer.from("probe"),
        targetId: idA,
      }),
    );

    check("指定启用目标会抛", putToEnabled !== null, JSON.stringify(putToEnabled));
    check(
      "错误种类是 unreachable（被选中但连不上）",
      putToEnabled?.kind === "unreachable",
      JSON.stringify(putToEnabled),
    );
    check(
      "malformed 与 unreachable 分得开（两种错不是同一种）",
      putToEnabled?.kind !== putToDisabled?.kind,
      `${putToDisabled?.kind} / ${putToEnabled?.kind}`,
    );

    section("四、requirePrivate 挑不到私有目标时落本地");

    /*
      先让开别的启用目标：共享开发库里可能有别的探针留下的目标，而本节断言的是
      「私有目标一个都无时落本地」。收尾同样依赖该条件：启用目标为 0 时，
      删除本地文件才只会打本地盘。
    */
    for (const target of await listStorageTargets()) {
      if (target.enabled && target.id !== idA && target.id !== idB) {
        const suspendedOne = await setStorageBackendEnabled(target.id, false);

        if (suspendedOne.ok) suspended.push(target.id);
      }
    }

    const toPublic = await updateStorageBackend(
      idA,
      {
        ...inputOf("enabled", "public-read"),
        secretAccessKey: "",
      },
      { confirmPublicRead: true },
    );

    check(
      "把目标 A 改成公有读",
      toPublic.ok,
      toPublic.ok ? "" : toPublic.message,
    );

    /*
      此时唯一启用的目标是公有读的，私有目标只剩停用的 B。同样以 caught() 包住：
      private 过滤被改坏时此处会抛 unreachable，包住才能归因成可读断言，而不是
      在异常上中断（中断会连带跳过结尾的残留检查）。
    */
    const localWriteHolder: {
      value: { url: string; key: string; backendId: string | null } | null;
    } = { value: null };

    const localWriteFailure = await caught(async () => {
      localWriteHolder.value = await putObject({
        directory: DIRECTORY,
        extension: "txt",
        body: Buffer.from("probe-local"),
        requirePrivate: true,
      });
    });

    const localWrite = localWriteHolder.value;

    check(
      "requirePrivate 挑不到私有目标时不抛",
      localWriteFailure === null,
      JSON.stringify(localWriteFailure),
    );
    check(
      "回了本地（backendId 为 null）",
      localWrite !== null && localWrite.backendId === null,
      JSON.stringify(localWrite),
    );
    check(
      "地址是本地前缀",
      localWrite !== null && localWrite.url.startsWith("/uploads/"),
      JSON.stringify(localWrite),
    );
    check(
      "本地地址能反解出存储键",
      localWrite !== null && keyFromUrl(localWrite.url) !== null,
      JSON.stringify(localWrite),
    );
    check(
      "本机确实落盘（文件残留检查的前提）",
      (await probeUploadResidue()) === 1,
      String(await probeUploadResidue()),
    );

    section("五、显式本机：targetId 为 null 时回到本机");

    /*
      防空值调用点此前缺断言：文件头写着「当成 undefined 会转红」，而探针
      从未以 null 调用过。显式本机不受目标启用状态与 requirePrivate 影响，
      因此此处直接调用，断言落本机。
    */
    /*
      用 caught() 包起来：显式本机被改坏时抛的是 StorageError，包住才能把失败
      归因成两条可读的断言，而不是让探针在异常上中断（中断会连带跳过残留检查）。
    */
    const explicitLocalHolder: {
      value: { url: string; key: string; backendId: string | null } | null;
    } = { value: null };

    const explicitLocalFailure = await caught(async () => {
      explicitLocalHolder.value = await putObject({
        directory: DIRECTORY,
        extension: "txt",
        body: Buffer.from("probe-explicit-local"),
        targetId: null,
      });
    });

    const explicitLocal = explicitLocalHolder.value;

    check(
      "targetId 为 null 时不抛",
      explicitLocalFailure === null,
      JSON.stringify(explicitLocalFailure),
    );
    check(
      "targetId 为 null 时回到本机（backendId 为 null）",
      explicitLocal !== null && explicitLocal.backendId === null,
      JSON.stringify(explicitLocal),
    );
    check(
      "显式本机的地址是本地前缀",
      explicitLocal !== null && explicitLocal.url.startsWith("/uploads/"),
      JSON.stringify(explicitLocal),
    );

    section("六、翻转启用状态之后，选取跟着翻");

    const enabledB = await setStorageBackendEnabled(idB, true);
    const disabledA = await setStorageBackendEnabled(idA, false);

    check("目标 B 已启用", enabledB.ok, enabledB.ok ? "" : enabledB.message);
    check("目标 A 已停用", disabledA.ok, disabledA.ok ? "" : disabledA.message);

    const putToNowDisabled = await caught(() =>
      putObject({
        directory: DIRECTORY,
        extension: "txt",
        body: Buffer.from("probe"),
        targetId: idA,
      }),
    );
    const putToNowEnabled = await caught(() =>
      putObject({
        directory: DIRECTORY,
        extension: "txt",
        body: Buffer.from("probe"),
        targetId: idB,
      }),
    );

    check(
      "刚被停用的目标回 malformed",
      putToNowDisabled?.kind === "malformed",
      JSON.stringify(putToNowDisabled),
    );
    check(
      "刚被启用的目标回 unreachable",
      putToNowEnabled?.kind === "unreachable",
      JSON.stringify(putToNowEnabled),
    );
  } finally {
    for (const id of createdIds) {
      await setStorageBackendEnabled(id, false);
    }

    for (const id of suspended) {
      await setStorageBackendEnabled(id, true);
    }

    await cleanupTargets();

    /*
      本机文件按路径直接删，不经过 removeObject()：后者会把全部目标（含停用的）
      都列进删除链，远端不可达时必然抛，而收尾抛异常会让残留检查一起失效。
      删除范围只到本探针自造的目录。
    */
    await rm(probeUploadDir(), { recursive: true, force: true });

    const rowResidue = await db
      .select({ id: storageBackends.id })
      .from(storageBackends)
      .where(like(storageBackends.label, `${PROBE_PREFIX}%`));
    const fileResidue = await probeUploadResidue();

    const dirResidue = await probeUploadDirExists();

    check("数据库残留为 0", rowResidue.length === 0, String(rowResidue.length));
    check("本机文件残留为 0", fileResidue === 0, String(fileResidue));
    /*
      目录面单独查：只查文件时，「文件删了、目录留着」一类残留查不出来，而该形态
      同样会一代代堆在共享开发盘上。判据用固定目录名：随机名的目录正是清不掉的根因。
    */
    check("本机目录残留为 0", dirResidue === false, String(dirResidue));
  }

  console.log(`\n${pass} 通过 / ${failed} 失败`);
  process.exit(failed === 0 ? 0 : 1);
}

void main();
