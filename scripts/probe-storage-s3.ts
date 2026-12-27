/**
 * 对象存储后端对真实桶的验证。
 *
 *   CF_SECRET_ID=<访问密钥 ID> CF_SECRET_KEY=<密钥> CF_S3_DOMAIN=<端点> \
 *     S3_BUCKET=icerya-net S3_PREFIX=lab \
 *     NODE_OPTIONS=--conditions=react-server npx tsx scripts/probe-storage-s3.ts
 *
 * 打的是真实桶，会在里面写入与删除对象。因此有一条硬约束：
 *
 *   写入只发生在 S3_PREFIX 指定的前缀下，且结束时把写过的东西全部删掉。
 *   前缀为空时直接拒绝运行 —— 前缀为空意味着可碰到桶里的任何对象。
 *
 * 验四件事，外加一条失败分类：写入后能查到大小、能整份读回、能按区间读回、
 * 删除后查不到，以及键不安全时抛 malformed 而不是发出去。
 *
 * 区间一项最值得验：视频拖动进度条依赖 206，而 S3 的 Range 是闭区间，
 * 与本层接口的语义要对齐 —— 差一位就是每次找位置都从错的地方开始。
 */

import { objectStorageBackend, StorageError } from "@/lib/services/storage";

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

const endpoint = process.env.CF_S3_DOMAIN ?? "";
const accessKeyId = process.env.CF_SECRET_ID ?? "";
const secretAccessKey = process.env.CF_SECRET_KEY ?? "";
const bucket = process.env.S3_BUCKET ?? "";
const prefix = process.env.S3_PREFIX ?? "";
/**
 * 区域签名值。R2 是 `auto`，腾讯云 COS 要用真实区域（例如 `ap-beijing`）。
 *
 * 传错的表现是 403 —— 签名把区域算进了摘要，而服务端按自身区域重算于是对不上。
 * 与「凭据不对」症状相同，所以默认写成 R2 的值，另一个厂商必须显式传。
 */
const region = process.env.S3_REGION ?? "auto";

/*
  退出码。

  0 = 全部判据通过
  1 = 有判据失败
  2 = 未执行：前置条件不满足（前缀或凭据未给）。与 1 分开，否则「未执行」在台账里
      会长成「判据红了」的样子
*/

/**
 * 前缀必须非空。
 *
 * 判据是「探针能不能碰到不属于该探针的对象」。前缀为空时可扫到桶里任何键，
 * 而删除是真实删除 —— 不是一次实验该有的破坏面。
 */
if (prefix === "") {
  console.error("S3_PREFIX 为空，拒绝运行。本探针只允许在指定前缀下工作。");
  /* 前置条件不满足按「未执行」记 2，与「判据失败」的 1 分开 —— 见文件头的退出码一栏。 */
  process.exit(2);
}

if (endpoint === "" || accessKeyId === "" || secretAccessKey === "" || bucket === "") {
  console.error("缺少 CF_S3_DOMAIN / CF_SECRET_ID / CF_SECRET_KEY / S3_BUCKET。");
  process.exit(2);
}

const store = objectStorageBackend({
  endpoint,
  bucket,
  region,
  accessKeyId,
  secretAccessKey,
  pathPrefix: prefix,
});

/** 本次写入的全部键。结束时逐个删掉，不给桶留东西。 */
const written: string[] = [];

const BODY = Buffer.from("icerya-space 探针载荷 0123456789", "utf8");

async function readAll(stream: ReadableStream<Uint8Array>): Promise<Buffer> {
  return Buffer.from(await new Response(stream).arrayBuffer());
}

async function main(): Promise<void> {
  section(`目标：${bucket}/${prefix}`);

  const key = `${prefix}/probe-${Date.now().toString(36)}.txt`;

  section("写入与查询");

  await store.put(key, BODY);
  written.push(key);
  check("写入成功", true);

  const stat = await store.stat(key);
  check("查得到对象", stat !== null);
  check(
    "大小与写入一致",
    stat?.size === BODY.byteLength,
    `${stat?.size} 对 ${BODY.byteLength}`,
  );

  section("整份读回");

  const whole = await store.open(key);
  check("拿到了流", whole !== null);

  if (whole) {
    const bytes = await readAll(whole);
    check("字节数一致", bytes.byteLength === BODY.byteLength, String(bytes.byteLength));
    check("内容一致", bytes.equals(BODY));
  }

  section("按区间读回");

  /*
    闭区间：bytes=0-4 应当拿到 5 个字节。若某一侧把区间当成半开，读数就会差一。
  */
  const firstFive = await store.open(key, { start: 0, end: 4 });
  check("拿到了区间流", firstFive !== null);

  if (firstFive) {
    const bytes = await readAll(firstFive);
    check("区间长度是 5", bytes.byteLength === 5, String(bytes.byteLength));
    check("区间内容对得上", bytes.equals(BODY.subarray(0, 5)));
  }

  const tail = await store.open(key, {
    start: BODY.byteLength - 3,
    end: BODY.byteLength - 1,
  });

  if (tail) {
    const bytes = await readAll(tail);
    check("尾段长度是 3", bytes.byteLength === 3, String(bytes.byteLength));
    check("尾段内容对得上", bytes.equals(BODY.subarray(BODY.byteLength - 3)));
  } else {
    check("拿到了尾段流", false);
  }

  section("不存在与不安全键");

  const missingKey = `${prefix}/probe-unwritten-${Date.now().toString(36)}.txt`;
  check("查不到未写入的对象", (await store.stat(missingKey)) === null);
  check("读不到未写入的对象", (await store.open(missingKey)) === null);

  let malformed = false;

  try {
    await store.stat(`${prefix}/../escape.txt`);
  } catch (error) {
    malformed = error instanceof StorageError && error.kind === "malformed";
  }

  check("含 .. 的键判为 malformed 且未发出", malformed);

  section("删除");

  await store.remove(key);
  written.length = 0;
  check("删除后查不到", (await store.stat(key)) === null);

  let repeatOk = true;
  try {
    await store.remove(key);
  } catch {
    repeatOk = false;
  }
  check("重复删除不抛错", repeatOk);

  console.log(
    `\n${failed === 0 ? `全部通过（${pass} 项）` : `有 ${failed} 项失败，通过 ${pass} 项`}`,
  );
}

async function cleanup(): Promise<void> {
  for (const key of written) {
    try {
      await store.remove(key);
      console.error(`  已清理 ${key}`);
    } catch {
      console.error(`  清理失败，请手工删除 ${key}`);
    }
  }
}

/**
 * 收尾包一层函数，不用顶层 await —— `tsx` 按 CJS 转译本脚本，
 * 而顶层 await 在 CJS 输出下不被支持。
 */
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
