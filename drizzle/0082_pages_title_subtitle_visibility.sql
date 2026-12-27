/*
  页面标题与副标题的前台显示开关（page-shell）。

  边界：
  - 只给 pages 加两列布尔值，不新增表、不改枚举、不动既有数据。
  - 两列都是 NOT NULL DEFAULT true：既有页面迁移后保持「标题与副标题都显示」，
    与迁移前的前台行为一致，因此不需要回填语句。
  - 隐藏只影响前台渲染，标题与副标题的文字仍保存在库里；关掉再打开即可恢复。
  - 回滚：删除这两列即可。旧代码不读它们，删除不会留下认不出的状态。
*/
ALTER TABLE "pages" ADD COLUMN "show_title" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "pages" ADD COLUMN "show_subtitle" boolean DEFAULT true NOT NULL;
