-- 全新安装必须存在的六个内置媒体分类。
--
-- 归入迁移的理由：六行只由种子脚本写出，其它位置无创建途径。缺少后的症状是确定的 ——
-- 任何一次上传都会失败，报「媒体分类「…」不存在。」（见 lib/services/media.ts 的
-- registerMedia），而 /dashboard/files 与 /dashboard/photos/{collection} 返回 404。
--
-- 种子脚本在从源码部署的路径上可以执行（pnpm db:seed），在安装完成的站点上执行不到：
-- 该环境无 Node、无源码、无 pnpm。六行因此随版本走，由迁移写入。
--
-- 采用 DO UPDATE 而非 DO NOTHING，与 seed.ts 中那段 upsert 同一口径：六行由代码拥有
-- （is_system 为 true），slug / label / description 写在 MEDIA_COLLECTIONS 中；只改代码
-- 而不动数据库，界面会一直显示旧值，且无任何位置提示两侧已经不一致。
--
-- 站主自建的分类不在本表范围内，不会被触及。
--
-- 迁移按 when 只执行一次，因此 UPDATE 至多发生一次，不会在每次启动时把站主改过的名称
-- 刷回。反过来说：已经手工重命名过内置分类的库，执行过一次迁移之后名称会改回源码中的
-- 取值，与执行一次 pnpm db:seed 的结果相同。
--
-- 六行的取值是对 MEDIA_COLLECTIONS（src/lib/settings/content.ts）的第二份拷贝。
-- scripts/check-install-migration.ts 比对两处，不一致即报错退出 —— 两处各写一份而不设
-- 判据，迟早分叉。
INSERT INTO "media_collections" ("slug", "label", "description", "sort_order", "is_system", "allow_upload")
VALUES
  ('system',  '系统资源', '由后台设置页上传的站点图标与背景。本分类不接受上传。', 0, true, false),
  ('avatar',  '头像',     '由用户在其个人主页上传的头像。本分类不接受上传。',     1, true, false),
  ('album',   '相册',     '经由照片页或文章编辑器主动上传的图片与视频。',           2, true, true),
  ('comment', '评论',     '登录用户在评论框里上传的图片。',                         3, true, false),
  ('moment',  '瞬息',     '瞬息里以附件形式挂载的图片与视频。',                     4, true, false),
  ('files',   '文件',     '文章里以附件或下载卡片挂载的压缩包、文档与其他非图片资源。', 5, true, true)
ON CONFLICT ("slug") DO UPDATE SET
  "label"        = excluded."label",
  "description"  = excluded."description",
  "sort_order"   = excluded."sort_order",
  "is_system"    = excluded."is_system",
  "allow_upload" = excluded."allow_upload";
