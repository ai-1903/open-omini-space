/**
 * 本地存储的回归探针：多级回退与目标表上线之后，本机实现仍与原样一致。
 *
 *   NODE_OPTIONS=--conditions=react-server npx tsx scripts/probe-storage-local.ts
 *
 * 为什么需要本探针：现有站点用的全是本地存储，而 2026-09-23 的一轮改动动了读写两条路
 * —— 读从「当前后端」变成「遍历全部启用目标再加本地」，写从「无条件本地」变成
 * 「按目标表挑」。一处挑错，受影响的是每一张图，而且症状与 `public/` 快照故障
 * 一模一样：静默 404、日志干净。因此本机实现要有一条常驻判据。
 *
 * 会在开发库的 storage/uploads 下写入与删除文件，因此运行前先确认目标表里**并无
 * 启用的对象存储目标** —— 有的话，`putObject` 会写到远端去，本地实现就测不到了。
 * 探针会先做检查并拒绝运行。
 */

import { eq } from "drizzle-orm";

/*
  要连开发库读目标表，所以读 .env —— 与 probe-storage-targets.ts 同一做法。
*/
import "dotenv/config";

import { invalidateTag } from "@/lib/cache/store";
import { STORAGE_TARGETS_TAG } from "@/lib/cache/tags";
import { db } from "@/lib/db";
import { storageBackends } from "@/lib/db/schema";
import {
  keyFromUrl,
  openObject,
  putObject,
  removeObject,
  statObject,
  urlForKey,
} from "@/lib/services/storage";

let pass = 0;
let failed = 0;

function check(label: string, condition: boolean, detail = ""): void {
  if (condition) {
    pass++;
    console.log(`  ok    ${label}`);
    return;
  }

  failed++;
  console.error(`  FAIL  ${label}${detail === "" ? "" : `  (${detail})`}`);
}

function section(name: string): void {
  console.log(`\n${name}`);
}

/** 本次写出的地址。结束时删掉。 */
const written: string[] = [];

const BODY = Buffer.from("icerya-space 本地探针载荷", "utf8");

async function readAll(stream: ReadableStream<Uint8Array>): Promise<Buffer> {
  return Buffer.from(await new Response(stream).arrayBuffer());
}

async function main(): Promise<void> {
  section("前置：目标表里无启用的对象存储目标");

  invalidateTag(STORAGE_TARGETS_TAG);

  const enabled = await db
    .select({ id: storageBackends.id })
    .from(storageBackends)
    .where(eq(storageBackends.enabled, true));

  if (enabled.length > 0) {
    console.error(
      `目标表里有 ${enabled.length} 个启用的目标，本探针会写到远端去。\n` +
        "先停用，或者改用 probe-storage-targets.ts。",
    );
    process.exit(1);
  }

  check("无启用的目标，写入落本地", true);

  section("写入与回读");

  const saved = await putObject({
    directory: "probe-local",
    extension: "txt",
    body: BODY,
  });

  written.push(saved.url);
  check("写入成功", true);
  check("落的是本地（backendId 为空）", saved.backendId === null, String(saved.backendId));

  const stat = await statObject(saved.key);
  check("查得到对象", stat !== null);
  check("大小与写入一致", stat?.size === BODY.byteLength, String(stat?.size));
  check("类型由扩展名推出", stat?.contentType === "text/plain; charset=utf-8", stat?.contentType);

  const stream = await openObject(saved.key);
  check("拿到了流", stream !== null);

  if (stream) {
    const bytes = await readAll(stream);
    check("内容一致", bytes.equals(BODY));
  }

  section("区间读回");

  const partial = await openObject(saved.key, { start: 0, end: 4 });
  check("拿到了区间流", partial !== null);

  if (partial) {
    const bytes = await readAll(partial);
    check("闭区间长度是 5", bytes.byteLength === 5, String(bytes.byteLength));
    check("区间内容对得上", bytes.equals(BODY.subarray(0, 5)));
  }

  section("地址与键的互转");

  check("URL 能反解出键", keyFromUrl(saved.url) === saved.key);
  check("非本模块的地址反解为空", keyFromUrl("/images/whatever.png") === null);
  check("键能拼回地址", urlForKey(saved.key) === saved.url);

  section("不存在与不安全键");

  check(
    "查不到未写入的对象（调用方据此结束，不再开流）",
    (await statObject("probe-local/nonexistent.txt")) === null,
  );
  check("含 .. 的键被拒", (await statObject("probe-local/../escape.txt")) === null);

  /*
    不测 `openObject` 对缺失对象的行为。本地实现用 `createReadStream`，文件不在时
    报错是异步来的，函数照旧返回一个流 —— `openObject` 的注释据此要求调用方先
    `statObject`。两条读端点都是先 stat 再开流，真实路径上不存在该缺口；
    拿该行为当判据，测到的只是合约不允许的用法。
  */

  section("删除");

  await removeObject(saved.url);
  written.length = 0;
  check("删除后查不到", (await statObject(saved.key)) === null);

  let repeatOk = true;
  try {
    await removeObject(saved.url);
  } catch {
    repeatOk = false;
  }
  check("重复删除不抛错", repeatOk);

  check("不认识的地址安静忽略", await removeObject("https://example.com/a.png").then(() => true, () => false));

  console.log(
    `\n${failed === 0 ? `全部通过（${pass} 项）` : `有 ${failed} 项失败，通过 ${pass} 项`}`,
  );
}

async function cleanup(): Promise<void> {
  for (const url of written) {
    try {
      await removeObject(url);
      console.error(`  已清理 ${url}`);
    } catch {
      console.error(`  清理失败，请手工处理 ${url}`);
    }
  }
}

async function run(): Promise<void> {
  try {
    await main();
  } catch (error) {
    const detail =
      error instanceof Error ? `${error.name}: ${error.message}` : String(error);
    console.error(`\n探针中断：${detail}`);
    failed += 1;
  } finally {
    await cleanup();
  }

  process.exit(failed === 0 ? 0 : 1);
}

void run();
