/*
  页面模板接管：新增副标题、模板声明与表单数据，并按旧 `meta.app` 回填模板 id。

  边界：
  - 只改 pages 表，不新增表、不改枚举。
  - `meta.app` 保留原值不动：回滚到旧代码时前台仍能按它选外壳；新读取方一律看
    `template_id`。服务层写入时按 `templateId` 折算一个兼容值同步写回 `meta.app`。
  - 回填只映射迁移前的三档；认不出的值（手工改过库）落回 `system.default`。
  - 这里不校验模板是否已注册、App 是否启用：模板可用性由注册表在保存时判定，
    迁移只负责把已有数据搬到新列上。
*/
ALTER TABLE "pages" ADD COLUMN "subtitle" text;--> statement-breakpoint
ALTER TABLE "pages" ADD COLUMN "template_id" text DEFAULT 'system.default' NOT NULL;--> statement-breakpoint
ALTER TABLE "pages" ADD COLUMN "form_data" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
UPDATE "pages" SET "template_id" = CASE
  WHEN "meta"->>'app' = 'full-width' THEN 'system.full-width'
  WHEN "meta"->>'app' = 'blank' THEN 'system.blank'
  ELSE 'system.default'
END;
