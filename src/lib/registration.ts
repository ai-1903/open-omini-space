import "server-only";

import { cache } from "react";

import type { UserRole } from "@/lib/db/schema";
import { getCommittedSettingValue } from "@/lib/services/settings";

/**
 * Who may sign up, and what they become.
 *
 * 读的是 `getCommittedSettingValue` 而不是 `getSettingValue`：这是一道**对外**的判定，
 * 而它的两个调用方（注册页与 `registerAction`）面对的都不是管理员。开发模式期间改了
 * 「允许注册」，在应用之前不该影响访客 —— 那正是开发模式的定义。
 *
 * 也不是 `getPublicSettings`：`users.defaultRole` 是一条内部策略，以 `system` 暴露域
 * 存放，绝不能发布到浏览器。这里要的是「能读到非公开项」加上「读已发布版本」，两个
 * 条件的交集只有 `getCommittedSettingValue`。
 *
 * The gate itself is enforced in `registerAction` — hiding the register tab is a
 * courtesy to the reader, not a security boundary, and any client can post the
 * form regardless.
 */

const ROLES: readonly UserRole[] = ["admin", "editor", "user"];

export type RegistrationPolicy = {
  allowed: boolean;
  defaultRole: UserRole;
};

/**
 * Fails **closed** when the settings cannot be read: a database outage should
 * not silently reopen registration on a site that had closed it.
 *
 * This is the opposite of the choice made for `getSiteConfig` and
 * `getAppearance`, and deliberately so. Those feed chrome, where a default is
 * harmless. This one guards a permission, where the safe default is "no".
 */
export const getRegistrationPolicy = cache(
  async (): Promise<RegistrationPolicy> => {
    try {
      const [allowed, role] = await Promise.all([
        getCommittedSettingValue("users.allowRegistration", true),
        getCommittedSettingValue("users.defaultRole", "user"),
      ]);

      return {
        allowed,
        // Re-checked against the enum even though the registry validates on the
        // way in: a row edited directly in the database must not be able to
        // hand out a role that does not exist, or one above what was intended.
        defaultRole: ROLES.includes(role as UserRole)
          ? (role as UserRole)
          : "user",
      };
    } catch {
      return { allowed: false, defaultRole: "user" };
    }
  },
);
