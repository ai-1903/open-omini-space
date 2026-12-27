/**
 * 存储目标表的集成验证：从表到读写路径的整条链。
 *
 *   NODE_OPTIONS=--conditions=react-server \
 *     S3_BUCKET=icerya-net S3_PREFIX=lab S3_DOMAIN=<R2 端点> \
 *     S3_KEY_ID=... S3_SECRET=... \
 *     npx tsx scripts/probe-storage-targets.ts
 *
 * 与 probe-storage-s3.ts 的分工：前者直接驱动后端，验的是请求形态；本探针往表里插
 * 一行，再走 putObject / statObject / openObject / removeObject，验的是从配置读到
 * 落盘取回的整条链。两件事互不替代。
 *
 * 硬约束与前一个相同：只碰 S3_PREFIX 指定的前缀，结束后把插进去的行与写出去的对象
 * 全部清掉。前缀为空时直接拒绝运行。
 *
 * 要证的三件事：
 *
 *   一、表里的目标真的会被用上（而不是悄悄退回本地）。
 *   二、putObject 回传的 backendId 与插入的行对得上。
 *   三、拿 URL 能把对象读回来、也能删掉。
 *   四、停用一个目标之后，落在该目标里的对象仍然读得到、删得掉。
 *
 * 退出码：0 = 全部判据通过；1 = 有判据失败；2 = 未执行（前缀或凭据未给）。
 * 2 与 1 分开，否则「未执行」在台账里会长成「判据红了」的样子。
 */

/*
  本探针要连开发库，所以要读 .env。与 probe-settings-encryption-db.ts 同一做法；
  纯打远端桶的 probe-storage-s3.ts 不需要。
*/
import "dotenv/config";

import { eq } from "drizzle-orm";

import { invalidateTag } from "@/lib/cache/store";
import { STORAGE_TARGETS_TAG } from "@/lib/cache/tags";
import { db } from "@/lib/db";
import { storageBackends } from "@/lib/db/schema";
import { sealValue } from "@/lib/keyring";
import { saveSiteImage } from "@/lib/services/site-assets";
import {
  keyFromUrl,
  openObject,
  putObject,
  removeObject,
  statObject,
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

const endpoint = process.env.S3_DOMAIN ?? "";
const bucket = process.env.S3_BUCKET ?? "";
const prefix = process.env.S3_PREFIX ?? "";
const accessKeyId = process.env.S3_KEY_ID ?? "";
const secretAccessKey = process.env.S3_SECRET ?? "";

if (prefix === "") {
  console.error("S3_PREFIX 为空，拒绝运行。本探针只允许在指定前缀下工作。");
  /* 前置条件不满足按「未执行」记 2，与「判据失败」的 1 分开 —— 见文件头的退出码一栏。 */
  process.exit(2);
}

if (endpoint === "" || bucket === "" || accessKeyId === "" || secretAccessKey === "") {
  console.error("缺少 S3_DOMAIN / S3_BUCKET / S3_KEY_ID / S3_SECRET。");
  process.exit(2);
}

/** 本次插入的行 id。结束时删掉。 */
let insertedId: string | null = null;

/**
 * 第二行：公有读、排在最前。
 *
 * 本行用于证明一件界面看不见的事：相册档的上传绕开了排在前面的公有读目标。
 * 只插一行私有目标的话，「落对了」与「只有一个目标所以只能落该行」分不开。
 */
let publicTargetId: string | null = null;

/** 本次写出的对象地址。结束时删掉。 */
const writtenUrls: string[] = [];

async function readAll(stream: ReadableStream<Uint8Array>): Promise<Buffer> {
  return Buffer.from(await new Response(stream).arrayBuffer());
}

async function main(): Promise<void> {
  section(`目标表：插入一行指向 ${bucket}/${prefix}`);

  /*
    密钥按生产路径封存 —— 用密钥环的 data 钥匙，与后台保存动作走同一处。
    直接写明文的话，本探针就绕过了被测部分。
  */
  const [row] = await db
    .insert(storageBackends)
    .values({
      label: "探针临时目标",
      endpoint,
      bucket,
      region: "auto",
      accessKeyId,
      secretAccessKey: await sealValue("data", secretAccessKey),
      pathPrefix: prefix,
      access: "private",
      enabled: true,
      sortOrder: 0,
    })
    .returning({ id: storageBackends.id });

  insertedId = row.id;
  check("插入成功", true);

  /*
    必须清缓存。缓存的一致性靠写入侧失效，而本探针绕过了服务层直接写表 ——
    2026-09-22 的探针假失败就是漏了该步。
  */
  invalidateTag(STORAGE_TARGETS_TAG);

  section("写入与回读");

  const saved = await putObject({
    directory: `${prefix}/probe-targets`,
    extension: "txt",
    body: Buffer.from("icerya-space 目标表探针", "utf8"),
    requirePrivate: true,
  });

  writtenUrls.push(saved.url);
  check("写入成功", true);
  check("回传的 backendId 与插入的行一致", saved.backendId === insertedId, String(saved.backendId));

  const stat = await statObject(saved.key);
  check("查得到对象", stat !== null);
  check("类型由扩展名推出", stat?.contentType === "text/plain; charset=utf-8", stat?.contentType);

  const stream = await openObject(saved.key);
  check("拿到了流", stream !== null);

  if (stream) {
    const bytes = await readAll(stream);
    check("内容一致", bytes.toString("utf8") === "icerya-space 目标表探针");
  }

  section("按 URL 删除");

  const key = keyFromUrl(saved.url);
  check("URL 能反解出键", key !== null, String(key));

  await removeObject(saved.url);
  writtenUrls.length = 0;
  check("删除后查不到", (await statObject(saved.key)) === null);

  section("相册档绕开排在前面的公有读目标");

  const [publicRow] = await db
    .insert(storageBackends)
    .values({
      label: "探针临时目标（公有读）",
      endpoint,
      bucket,
      region: "auto",
      accessKeyId,
      secretAccessKey: await sealValue("data", secretAccessKey),
      pathPrefix: prefix,
      access: "public-read",
      enabled: true,
      // 负值使其排在最前 —— 不带私有要求的上传会选中本行。
      sortOrder: -1,
    })
    .returning({ id: storageBackends.id });

  publicTargetId = publicRow.id;
  invalidateTag(STORAGE_TARGETS_TAG);

  const toFirst = await putObject({
    directory: `${prefix}/probe-targets`,
    extension: "txt",
    body: Buffer.from("不带私有要求", "utf8"),
  });
  writtenUrls.push(toFirst.url);
  check(
    "不带私有要求时落在排在最前的公有读目标",
    toFirst.backendId === publicTargetId,
    String(toFirst.backendId),
  );

  const toPrivate = await putObject({
    directory: `${prefix}/probe-targets`,
    extension: "txt",
    body: Buffer.from("带私有要求", "utf8"),
    requirePrivate: true,
  });
  writtenUrls.push(toPrivate.url);
  check(
    "带私有要求时跳过公有读目标",
    toPrivate.backendId === insertedId,
    String(toPrivate.backendId),
  );

  /*
    下面两条走真实入口：saveSiteImage 的通道参数。相册档由 channel 为 album 判定，
    判定放在落盘层 —— 本段验的正是该接线，而不是 putObject 本身。
  */
  const png = Buffer.from(
    "89504e470d0a1a0a" +
      "0000000d4948445200000001000000010806000000" +
      "1f15c489" +
      "0000000a49444154" +
      "789c6300010000050001" +
      "0d0a2db4" +
      "0000000049454e44ae426082",
    "hex",
  );

  const albumUpload = await saveSiteImage(
    new File([png], "probe.png", { type: "image/png" }),
    "album",
    { privileged: true },
  );

  if (albumUpload.ok) {
    writtenUrls.push(albumUpload.url);
    check(
      "相册档上传落在私有读写目标",
      albumUpload.backendId === insertedId,
      String(albumUpload.backendId),
    );
  } else {
    check("相册档上传成功", false, albumUpload.message);
  }

  const systemUpload = await saveSiteImage(
    new File([png], "probe.png", { type: "image/png" }),
    "system",
    { privileged: true },
  );

  if (systemUpload.ok) {
    writtenUrls.push(systemUpload.url);
    check(
      "非相册档不强制私有，落在排在最前的目标",
      systemUpload.backendId === publicTargetId,
      String(systemUpload.backendId),
    );
  } else {
    check("非相册档上传成功", false, systemUpload.message);
  }

  await db.delete(storageBackends).where(eq(storageBackends.id, publicTargetId));
  publicTargetId = null;
  invalidateTag(STORAGE_TARGETS_TAG);

  section("停用之后不再被选中");

  /*
    停用之前先往该目标里留一个对象。停用后无法再写入，要验「旧对象仍在」就必须预先
    埋下。
  */
  const preDisable = await putObject({
    directory: `${prefix}/probe-targets`,
    extension: "txt",
    body: Buffer.from("停用之前写入", "utf8"),
    requirePrivate: true,
  });
  writtenUrls.push(preDisable.url);
  check("停用前写入私有目标", preDisable.backendId === insertedId, String(preDisable.backendId));

  await db
    .update(storageBackends)
    .set({ enabled: false })
    .where(eq(storageBackends.id, insertedId));
  invalidateTag(STORAGE_TARGETS_TAG);

  const afterDisable = await putObject({
    directory: `${prefix}/probe-targets`,
    extension: "txt",
    body: Buffer.from("停用后应当落本地", "utf8"),
    requirePrivate: true,
  });

  writtenUrls.push(afterDisable.url);
  check(
    "停用后落到本地（backendId 为空）",
    afterDisable.backendId === null,
    String(afterDisable.backendId),
  );
  check("落本地的对象读得回来", (await statObject(afterDisable.key)) !== null);

  /*
    2026-09-25 修的一条：读取与删除路径若只问启用目标，停用一个目标就会让其中对象既
    读不到也删不掉 —— 而「换一个桶，旧桶里的对象仍要能取到」正是把配置做成一张表的
    原因。下面三条把该行为钉住：停用不改变已落对象的可读性与可删性。
  */
  check("停用后该对象仍然查得到", (await statObject(preDisable.key)) !== null);

  const stillStream = await openObject(preDisable.key);

  if (stillStream) {
    const bytes = await readAll(stillStream);
    check("停用后内容仍然读得回来", bytes.toString("utf8") === "停用之前写入");
  } else {
    check("停用后内容仍然读得回来", false, "流为空");
  }

  await removeObject(preDisable.url);

  const index = writtenUrls.indexOf(preDisable.url);
  if (index >= 0) writtenUrls.splice(index, 1);

  check("停用后仍然删得掉", (await statObject(preDisable.key)) === null);

  console.log(
    `\n${failed === 0 ? `全部通过（${pass} 项）` : `有 ${failed} 项失败，通过 ${pass} 项`}`,
  );
}

async function cleanup(): Promise<void> {
  for (const url of writtenUrls) {
    try {
      await removeObject(url);
      console.error(`  已清理 ${url}`);
    } catch {
      console.error(`  清理失败，请手工处理 ${url}`);
    }
  }

  for (const id of [insertedId, publicTargetId]) {
    if (id === null) continue;
    try {
      await db.delete(storageBackends).where(eq(storageBackends.id, id));
      invalidateTag(STORAGE_TARGETS_TAG);
      console.error(`  已清理目标表插入的行 ${id}`);
    } catch {
      console.error(`  目标表插入的行没删掉，请手工处理 ${id}`);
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
