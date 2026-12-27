import "server-only";

import { redirect } from "next/navigation";

import {
  ensureMigrationPendingMarker,
  ensureUnlockPath,
  isLocked,
  migrationRequiresUnlock,
} from "@/lib/services/settings-encryption";

export const DASHBOARD_UNLOCK_PREFIX = "/dashboard/butterflyLock/";
export const MIGRATION_PATH = "/butterlock/security-plus";

/** 登录和后台共用的站点状态检查。解锁页在后台布局中先行放行。 */
export async function requireDashboardEntry(_pathname: string) {
  if (await isLocked()) {
    redirect(`${DASHBOARD_UNLOCK_PREFIX}${await ensureUnlockPath()}`);
  }

  // 高级保护下由刚解锁凭据授权，标准保护下在管理员登录后检查。
  const pendingMigration = await ensureMigrationPendingMarker();
  if (pendingMigration && (await migrationRequiresUnlock())) {
    redirect(MIGRATION_PATH);
  }

  return { pendingMigration };
}
