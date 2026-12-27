-- 开发模式的快照表。
--
-- 只做一件事：在开发模式打开的那一刻，把整张 `site_settings` 复制一份存进来。
-- 此后前台读这份快照，后台读 `site_settings` 本身；「应用开发项」就是删掉这里那一行，
-- 让所有人重新读 `site_settings`。
--
-- 「整表快照」而不是「逐行暂存改动」的理由见 `schema.ts` 里这段的说明 —— 简单说，
-- 逐行暂存要求每一条写入与读取路径都知道自己该用哪一层，而快照让写入路径一行都不用改。
--
-- 不建索引：这张表在任何时刻最多只有一行。
CREATE TABLE "dev_snapshot" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"rows" jsonb NOT NULL,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
