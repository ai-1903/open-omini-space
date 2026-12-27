/**
 * 媒体来源维度（media.source）与外链登记的探针。
 *
 *   NODE_OPTIONS=--conditions=react-server npx tsx scripts/probe-media-external.ts
 *
 * 必须带条件旗标：lib/services 下的模块都 import 了 server-only。
 *
 * 本探针写开发库（若干条 media 行，URL 带固定前缀），执行完按 URL 精确删除并打印残留。
 * 现有行一行不碰。
 *
 * 覆盖：
 *   - 合法外链能登记，来源标记为 external 且 backendId 为空；
 *   - 同一 URL 重复登记幂等，且不抹掉已有 alt；
 *   - 站内路径登记为本机（source='upload'）—— 「补登记遗留 /uploads」的用途；
 *   - 非法 URL 与非法类型被拒，错误码与消息可辨认；分类不存在回 NOT_FOUND；
 *   - 外链不参与「私密访问」过滤，而本机行照常参与；
 *   - 迁移回填：/uploads/ 行不得出现非 upload 的来源，external 行必须指向 http(s)。
 *
 * 判红方式（每条都要照做一次）：
 *   - 来源标记：把 registerExternalMedia 里的 source 写死成 'upload'；
 *   - 私密判据：把 privateAccessCondition 里的 eq(media.source, 'upload') 去掉；
 *   - URL 校验：把 externalMediaSchema 换成 z.string()；
 *   - 类型推断：让 imageMimeFromUrl 对未知扩展名兜底成 image/png；
 *   - 回填断言：手工把一条 /uploads/ 行的 source 改成 external。
 */

import "dotenv/config";

import { eq, like, or, sql } from "drizzle-orm";

import { db } from "@/lib/db";
import { media, type Media } from "@/lib/db/schema";
import {
  getCollectionBySlug,
  listMedia,
  registerExternalMedia,
} from "@/lib/services/media";
import { ALBUM_COLLECTION } from "@/lib/settings/content";
import { imageMimeFromUrl } from "@/lib/validation/media";

/* --- 断言 --- */

let passed = 0;
const failures: string[] = [];

function ok(label: string, condition: boolean, detail = ""): void {
  if (condition) {
    passed += 1;
    console.log(`  ok    ${label}`);
  } else {
    failures.push(`${label}${detail ? ` - ${detail}` : ""}`);
    console.log(`  FAIL  ${label}${detail ? ` - ${detail}` : ""}`);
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

const STAMP = Date.now().toString(36);
const PREFIX = `probe-media-ext-${STAMP}`;

const REMOTE_URL = `https://probe.example.invalid/${PREFIX}.png`;
const REMOTE_JPG = `https://probe.example.invalid/${PREFIX}-photo.jpg`;
const LOCAL_URL = `/uploads/album/${PREFIX}.png`;

/*
  清理与残留都按固定的地址片段认，不按本次带时间戳的完整 URL。

  依据是「本探针能改到什么」，而本探针能写进库的地址只有两种形状：

    1. 含 `probe.example.invalid/` 的串 —— 该域名是保留的（永远不解析），
        而不带协议的写法也要算：URL 形状校验被变异掉时，`probe.example.invalid/x.png`
       会以原样入库。
    2. 含 `/probe-media-ext-` 的串 —— 本地夹具与「mime 推断被改成恒回 png」之后
       被误登记的 `.txt` / `page.html` 都落在该 filename 前缀下。

  夹具名里仍带时间戳（每次运行互不干扰），但清理不用时间戳 —— 否则上一次崩溃
  留下的行，下一次既清不掉也数不到。上传通道生成的文件名是 16 字节随机串，
  不会撞上两个片段。
*/
const REMOTE_FRAGMENT = "probe.example.invalid/";
const FILENAME_FRAGMENT = "/probe-media-ext-";

function ownRows() {
  return or(
    like(media.url, `%${REMOTE_FRAGMENT}%`),
    like(media.url, `%${FILENAME_FRAGMENT}%`),
  );
}

async function cleanup(): Promise<void> {
  await db.delete(media).where(ownRows());
}

async function residual(): Promise<number> {
  const rows = await db.select({ id: media.id }).from(media).where(ownRows());

  return rows.length;
}

function rowOf(result: { ok: true; media: Media } | { ok: false; message: string }): Media | null {
  return result.ok ? result.media : null;
}

/* --- 主体 --- */

async function main(): Promise<void> {
  await cleanup();

  /* --- A. 合法外链 --- */
  section("A. 合法外链登记");

  const created = await registerExternalMedia({
    url: REMOTE_URL,
    alt: "探针外链",
    width: 640,
    height: 480,
  });

  ok("合法外链登记成功", created.ok === true, created.ok ? "" : created.message);

  const first = rowOf(created);

  ok("来源标记是 external", first?.source === "external", String(first?.source));
  ok("外链的 backendId 为空", first?.backendId === null, String(first?.backendId));
  ok("按扩展名推断出 image/png", first?.mimeType === "image/png", String(first?.mimeType));
  ok(
    "文件名取自地址末段",
    first?.filename === `${PREFIX}.png`,
    String(first?.filename),
  );
  ok("宽度原样存下", first?.width === 640, String(first?.width));
  ok("alt 原样存下", first?.alt === "探针外链", String(first?.alt));

  const again = await registerExternalMedia({ url: REMOTE_URL });

  ok("同一 URL 重复登记返回同一行", rowOf(again)?.id === first?.id);

  const dupes = await db
    .select({ id: media.id })
    .from(media)
    .where(eq(media.url, REMOTE_URL));

  ok("同一 URL 只留一行", dupes.length === 1, `实际 ${dupes.length} 行`);
  ok(
    "重登记不抹掉已有 alt",
    rowOf(again)?.alt === "探针外链",
    String(rowOf(again)?.alt),
  );

  const local = await registerExternalMedia({ url: LOCAL_URL });
  const localRow = rowOf(local);

  ok("站内路径登记成功", local.ok === true, local.ok ? "" : local.message);
  ok(
    "站内路径的来源是 upload（补登记遗留文件的用途）",
    localRow?.source === "upload",
    String(localRow?.source),
  );
  ok("站内路径的 backendId 为空", localRow?.backendId === null, String(localRow?.backendId));

  /* --- B. 非法 URL 与类型 --- */
  section("B. 非法输入被拒");

  const rejectedCases: Array<[string, string, string]> = [
    ["", "VALIDATION", "请填写图片地址"],
    ["javascript:alert(1)", "VALIDATION", "站内路径"],
    ["data:image/png;base64,AAAA", "VALIDATION", "站内路径"],
    ["probe.example.invalid/pic.png", "VALIDATION", "站内路径"],
    ["https://probe.example.invalid/page.html", "VALIDATION", "只能登记图片"],
    [`https://probe.example.invalid/${PREFIX}.txt`, "VALIDATION", "只能登记图片"],
  ];

  for (const [url, code, fragment] of rejectedCases) {
    const result = await registerExternalMedia({ url });

    ok(
      `拒绝「${url === "" ? "空串" : url}」且码为 ${code}`,
      result.ok === false && result.code === code,
      result.ok ? "未拒绝" : result.code,
    );
    ok(
      `拒绝理由可辨认（含「${fragment}」）`,
      result.ok === false && result.message.includes(fragment),
      result.ok ? "未拒绝" : result.message,
    );
  }

  const wrongMime = await registerExternalMedia({
    url: REMOTE_JPG,
    mimeType: "text/html",
  });

  ok(
    "自述类型不是图片时被拒",
    wrongMime.ok === false && wrongMime.code === "VALIDATION",
    wrongMime.ok ? "未拒绝" : wrongMime.code,
  );

  const missingCollection = await registerExternalMedia({
    url: REMOTE_JPG,
    collectionSlug: `${PREFIX}-no-such-collection`,
  });

  ok(
    "分类不存在时回 NOT_FOUND",
    missingCollection.ok === false && missingCollection.code === "NOT_FOUND",
    missingCollection.ok ? "未拒绝" : (missingCollection.code ?? ""),
  );

  ok(
    "被拒的输入未落库",
    (await db.select({ id: media.id }).from(media).where(eq(media.url, REMOTE_JPG))).length === 0,
  );

  ok(
    "jpg 扩展名推断为 image/jpeg",
    imageMimeFromUrl("https://a.example/x.JPG?w=1") === "image/jpeg",
  );
  ok("无扩展名的地址推断为 null", imageMimeFromUrl("https://a.example/x") === null);

  /* --- C. 私密过滤 --- */
  section("C. 私密访问过滤");

  const privateOnly = await listMedia({
    collectionSlug: ALBUM_COLLECTION,
    privateOnly: true,
    limit: 200,
  });
  const privateUrls = new Set(privateOnly.map((row) => row.url));

  ok("本机行参与私密过滤", privateUrls.has(LOCAL_URL));
  ok("外链不参与私密过滤", !privateUrls.has(REMOTE_URL));

  const openList = await listMedia({ collectionSlug: ALBUM_COLLECTION, limit: 200 });
  const openUrls = new Set(openList.map((row) => row.url));

  ok("不过滤私密时外链照常出现", openUrls.has(REMOTE_URL));

  /* --- D. 迁移回填 --- */
  section("D. 存量行的来源");

  const wrongBackfill = (await db.execute(
    sql`select count(*)::int as n from media where url like '/uploads/%' and source <> 'upload'`,
  )) as unknown as Array<{ n: number }>;

  ok(
    "所有 /uploads/ 行的来源都是 upload",
    (wrongBackfill[0]?.n ?? -1) === 0,
    `实际 ${wrongBackfill[0]?.n} 行`,
  );

  const wrongExternal = (await db.execute(
    sql`select count(*)::int as n from media where source = 'external' and url not like 'http%'`,
  )) as unknown as Array<{ n: number }>;

  ok(
    "external 行都指向 http(s) 地址",
    (wrongExternal[0]?.n ?? -1) === 0,
    `实际 ${wrongExternal[0]?.n} 行`,
  );

  /* --- E. 清理与残留 --- */
  section("E. 清理与残留");

  /*
     固定前缀的意义即在此处：先造一行「上一次运行留下的、带旧时间戳的」夹具，
     再执行清理。清理若按本次 URL 或时间戳认，该行会留下来而探针照样打印残留 0 ——
    独立验收用一个 stale-stamp 行证明过该形状。
  */
  const album = await getCollectionBySlug(ALBUM_COLLECTION);
  const staleUrl = `${REMOTE_FRAGMENT}${PREFIX}-stale-run.png`;

  ok("相册分类存在（夹具前置条件）", album !== null);

  if (album) {
    await db.insert(media).values({
      collectionId: album.id,
      filename: `${PREFIX}-stale.png`,
      url: staleUrl,
      mimeType: "image/png",
      sizeBytes: 0,
    });
  }

  await cleanup();

  const staleLeft = await db
    .select({ id: media.id })
    .from(media)
    .where(eq(media.url, staleUrl));

  ok("带旧时间戳的同类行也被清掉", staleLeft.length === 0, `实际 ${staleLeft.length} 行`);

  const after = await residual();
  ok("残留行数为 0", after === 0, `实际 ${after} 行`);
}

main()
  .then(() => {
    console.log(`\n汇总：通过 ${passed} / 失败 ${failures.length}`);

    if (failures.length > 0) {
      console.log("\n失败清单：");
      for (const failure of failures) console.log(`  FAIL  ${failure}`);
    }

    reported = true;
    process.exit(failures.length === 0 ? 0 : 1);
  })
  .catch(async (error) => {
    console.error("\n警告：探针抛错，尽力清理后退出：", error);

    try {
      await cleanup();
    } catch (cleanupError) {
      console.error("警告：清理也失败了：", cleanupError);
    }

    reported = true;
    process.exitCode = 1;
  });
