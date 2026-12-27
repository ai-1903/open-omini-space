import { sql } from "drizzle-orm";

// 与 `db/seed.ts` 同一条理由：走 `./client` 而不是桶文件，桶文件在
// React Server Component 之外加载会抛 `server-only`。
import { db } from "./client";
import { linkerDomainRules } from "./schema";
import { LINKER_PRESET_BLOCKED_DOMAINS } from "../linker/model";

/**
 * Linker 的域名规则种子。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  只在**一条规则都没有**的时候写
 * ══════════════════════════════════════════════════════════════════════════
 * 这一点与 `seedGallery()`、`seedDefaults()` 反过来。那两处是**代码拥有的**数据
 * （内置媒体分类、设置的默认值），所以每次都对账、站主改过也拉回来。
 *
 * 预设的这六个域名不是那种东西。它们只是**装站时的一份起点**：站主完全可以
 * 删掉其中几条、或者把某条从黑名单挪到白名单。若按「每次对账」来写，删掉的那几条
 * 会在下一次 `pnpm db:seed` 时**自己回来**，而站主没有任何地方能看到这件事发生。
 *
 * 所以判据是「空表才写」：第一次装上时有一份能用的起点，之后这张表完全属于站主。
 *
 * ⚠️ **`LINKER_PRESET_BLOCKED_DOMAINS` 只在这里被读。** 判定一律走库里的规则
 * （`lib/linker/rules.ts` 的 `decideDomain`）—— 代码里留一份判定用不到的常量是
 * 有意的，见 `lib/linker/model.ts` 那段说明。若哪天在别处看到有人 import 它去做
 * 判断，那是一处要改回来的地方。
 *
 * 可重复执行：第二次跑时表非空，直接返回。
 */
export async function seedLinkerDomainRules(): Promise<void> {
  const [existing] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(linkerDomainRules);

  if ((existing?.count ?? 0) > 0) return;

  await db.insert(linkerDomainRules).values(
    LINKER_PRESET_BLOCKED_DOMAINS.map((pattern) => ({
      list: "block" as const,
      pattern,
      // 系统不给规则附理由 —— 这一列留空是它本来的样子，不是漏填。
      note: "",
    })),
  );
}
