/**
 * 可索引地址清单的只读探针。
 *
 *   npx tsx scripts/probe-indexable-urls.ts
 *
 * 覆盖两件事：纯判据（哪些路径不许提交）与真实清单（每个地址都通过判据、无重复、
 * 固定公开页至少包含首页）。不写库、不联网。
 */
import { closeDb } from "../src/lib/db/client";
import { getCommittedSettingValue } from "../src/lib/services/settings";
import { PATH_SLOTS } from "../src/lib/site-paths";
import {
  collectIndexableUrls,
  isIndexablePath,
  listIndexablePaths,
} from "../src/lib/services/indexable-urls";

let pass = 0;
let fail = 0;

function ok(label: string, condition: boolean, detail = ""): void {
  if (condition) {
    pass += 1;
    console.log(`  PASS  ${label}`);
  } else {
    fail += 1;
    console.log(`  FAIL  ${label}${detail ? `  ← ${detail}` : ""}`);
  }
}

function section(name: string): void {
  console.log(`\n── ${name}`);
}

async function main(): Promise<void> {
  section("纯判据");
  ok("首页可索引", isIndexablePath("/") === true);
  ok("文章可索引", isIndexablePath("/posts/hello") === true);
  ok("前缀按整段匹配：/dashboardfoo 可索引", isIndexablePath("/dashboardfoo") === true);
  for (const path of [
    "/dashboard",
    "/dashboard/pages",
    "/api/traffic",
    "/login",
    "/oobe",
    "/setup",
    "/identity/security",
    "/uploads/x.png",
    "/verify-email",
    "/forgot-password",
    "/reset-password",
  ]) {
    ok(`${path} 不可索引`, isIndexablePath(path) === false);
  }
  ok("动态模式不可索引", isIndexablePath("/posts/[slug]") === false);
  ok("查询串被剥掉后仍判据一致", isIndexablePath("/posts/hello?x=1") === true);

  section("真实清单（只读）");
  const paths = await listIndexablePaths();
  ok("清单非空", paths.length > 0, `长度 ${paths.length}`);
  ok("包含首页", paths.includes("/"));
  ok(
    "每一项都通过判据",
    paths.every((path) => isIndexablePath(path)),
    paths.filter((path) => !isIndexablePath(path)).slice(0, 3).join(", "),
  );
  ok("无重复", new Set(paths).size === paths.length, `${paths.length} vs ${new Set(paths).size}`);

  /*
    自定义路径槽位（一言首页、Linker 首页与应用页）也承接公开页面。取已发布设置的
    当前值，逐条核对清单是否包含该地址。
  */
  const slotPaths = await Promise.all(
    PATH_SLOTS.map(async (slot) => {
      const stored = await getCommittedSettingValue<string>(
        slot.settingKey,
        slot.defaultPath,
      );
      const trimmed = stored.trim();

      return trimmed === "" ? slot.defaultPath : trimmed;
    }),
  );

  for (const path of slotPaths) {
    if (!isIndexablePath(path)) continue;
    ok(`槽位 ${path} 在清单里`, paths.includes(path));
  }

  const urls = await collectIndexableUrls("https://example.com");
  ok("绝对地址数量与路径一致", urls.length === paths.length);
  ok(
    "绝对地址都在同一来源下",
    urls.every((url) => url.startsWith("https://example.com/")),
  );

  console.log(`\n${pass} 通过，${fail} 失败。`);
  await closeDb();
  process.exitCode = fail === 0 ? 0 : 1;
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
