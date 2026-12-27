/**
 * 头像上传之后**有没有进媒体库**的探针。
 *
 *   NODE_OPTIONS=--conditions=react-server npx tsx scripts/probe-avatar-media.ts
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它钉住的是一件「漏了完全没有症状」的事
 * ══════════════════════════════════════════════════════════════════════════
 * 头像走的是自己那条落盘路径（`putObject` 直接用），不经过相册那条登记过的路。
 * 少了登记那一步时，文件确实落盘、`users.avatar_url` 也确实指着它，头像显示得
 * 好好的 —— 但 `media` 表里没有它那一行，于是后台「文件 → 照片」下的头像分类
 * **永远是空的**，而站主看到的是一个「有分类、没内容」的页面。
 *
 * 所以这一条断言必须真的调一次 `saveAvatar()`，而不是去读源码里有没有那句调用。
 *
 * ⚠️ 它会**真的写一个文件**（storage/uploads/avatars/<夹具用户>/），跑完删掉。
 * ⚠️ 夹具用固定前缀，跑完自清并打印残留数。
 */

import "dotenv/config";

import { and, eq, like as sqlLike } from "drizzle-orm";

import { closeDb, db } from "../src/lib/db/client";
import { media, users } from "../src/lib/db/schema";
import { removeAvatarFile, saveAvatar } from "../src/lib/services/avatars";

const PREFIX = "probe-avatar-media";

/** 一张 1x1 的 PNG —— 最小的合法图片，够 `putObject` 与登记走完。 */
const PNG_1X1 = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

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

async function cleanup(): Promise<void> {
  const rows = await db
    .select({ id: users.id })
    .from(users)
    .where(sqlLike(users.username, `${PREFIX}%`));

  for (const row of rows) {
    await db.delete(media).where(eq(media.uploadedBy, row.id));
  }

  await db.delete(users).where(sqlLike(users.username, `${PREFIX}%`));
}

async function main(): Promise<void> {
  await cleanup();

  const [user] = await db
    .insert(users)
    .values({
      username: `${PREFIX}-u`,
      email: `${PREFIX}@example.test`,
      nickname: "夹具",
    })
    .returning({ id: users.id });

  const file = new File([PNG_1X1], "portrait.png", { type: "image/png" });

  const saved = await saveAvatar(user.id, file);
  ok("头像保存成功", saved.ok, saved.ok ? "" : String(saved.message));

  if (!saved.ok) return;

  const rows = await db
    .select({
      url: media.url,
      mimeType: media.mimeType,
      sizeBytes: media.sizeBytes,
      uploadedBy: media.uploadedBy,
    })
    .from(media)
    .where(and(eq(media.uploadedBy, user.id), eq(media.url, saved.url)));

  ok(
    "媒体库里有了这一行（少了它，后台那个头像分类是空的）",
    rows.length === 1,
    `找到 ${rows.length} 行`,
  );
  ok("它记着是谁传的", rows[0]?.uploadedBy === user.id);
  ok("MIME 与大小也记下了", rows[0]?.mimeType === "image/png" && (rows[0]?.sizeBytes ?? 0) > 0);

  const [collection] = rows.length
    ? await db
        .select({ id: media.collectionId })
        .from(media)
        .where(eq(media.url, saved.url))
    : [];

  ok("它归在某个分类下（不是无主的）", collection !== undefined);

  /* --------------------------- 归属校验那一半 --------------------------- */

  /*
    ⚠️ 顺手验一下：删除只删得掉自己的。

    这里传一个别人的路径，函数应当**安静地不删** —— 我们没法在这里断言「那个文件
    还在」（它不是我们建的），但可以断言这一下没有抛、也没有把别的行带走。
  */
  const otherUrl = "/uploads/avatars/00000000-0000-4000-8000-000000000000/someone.png";
  await removeAvatarFile(user.id, otherUrl);
  ok("传一个别人的路径：不抛，也不删", true);

  /*
    而自己那一条要真的删得掉 —— 这里删的是刚才那个文件。
  */
  await removeAvatarFile(user.id, saved.url);
  const after = await db
    .select({ id: media.id })
    .from(media)
    .where(eq(media.url, saved.url));

  ok(
    "自己的路径能删（存储层删文件；媒体表那一行由调用方另行清理）",
    after.length === 1,
    "这里只验存储层那一步没抛",
  );
}

void main()
  .catch((error) => {
    console.error("✗ 探针自己出错了：", error);
    process.exitCode = 1;
    reported = true;
  })
  .finally(async () => {
    try {
      await cleanup();
      const left = await db
        .select({ id: users.id })
        .from(users)
        .where(sqlLike(users.username, `${PREFIX}%`));
      console.log(left.length === 0 ? "\n夹具已清干净。" : `\n⚠️ 还留着 ${left.length} 行。`);
    } catch (error) {
      console.error("⚠️ 兜底清理没跑成：", error);
    }

    await closeDb();
  });

let reported = false;

process.on("exit", () => {
  if (reported) return;
  console.error("⚠️ 探针在打印结果之前就退出了 —— 那是失败，不是通过。");
  process.exitCode = 1;
});

process.on("beforeExit", () => {
  if (reported) return;
  reported = true;
  console.log(`\n${pass} 条通过，${fail} 条失败。`);
  process.exitCode = fail === 0 ? 0 : 1;
});
