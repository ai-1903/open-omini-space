ALTER TABLE "media_collections" ADD COLUMN "allow_upload" boolean DEFAULT true NOT NULL;--> statement-breakpoint
-- 手写的一段，drizzle-kit 生成不出来。
--
-- 新列默认 true（新分类默认允许上传），但两个内置分类不该允许：它们装的是别处落下来的
-- 东西。全新安装会由 seed 按 `MEDIA_COLLECTIONS` 里的声明写入正确的值，而**已有的库**
-- 走不到那一步（seed 是 insert-only），所以在这里补一次。
UPDATE "media_collections" SET "allow_upload" = false WHERE "slug" IN ('system', 'avatar');