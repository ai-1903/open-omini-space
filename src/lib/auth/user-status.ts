/*
 * 账号状态。
 *
 * 数据库里的枚举在 `lib/db/schema.ts` 的 `userStatusEnum`；此处是语义、文案与
 * 判定的唯一登记处。登录判定、会话读取、后台界面都从此张表取，不各自写
 * `if (status === "suspended")`。
 *
 * 加一档时三处一起改：schema 枚举、本文件的登记表、以及登录/会话判定里
 * 对「能不能进、进来之后能做什么」的处理。少一处不会报错，只会让某个状态
 * 落回默认行为 —— 而默认行为是「放行」。
 *
 * 本文件是纯数据 + 纯函数：可以被服务端、客户端组件与探针同时加载，
 * 不 import zod / server-only / React。
 */

import type { UserStatus as DatabaseUserStatus } from "@/lib/db/schema";

export const USER_STATUSES = [
  "active",
  "pending",
  "suspended",
  "banned",
  "deleted",
] as const satisfies readonly DatabaseUserStatus[];

/**
 * 类型直接取自数据库枚举。
 *
 * 如此 `USER_STATUS_META` 的 `Record<UserStatus, …>` 会在枚举加值而登记表没跟时
 * 当场编译失败 —— 而不是等到某个新状态在登录判定里静默落回「放行」。
 */
export type UserStatus = DatabaseUserStatus;

export type UserStatusMeta = {
  id: UserStatus;
  /** 后台列表与详情里显示的名字。 */
  label: string;
 /** 一句话解释该状态意味着什么，供后台选择器使用。 */
  description: string;
 /** 能不能完成登录（不含「邮箱验证强制」该关，该由邮件策略单独判）。 */
  canSignIn: boolean;
  /** 界面上用哪一种色调表达。 */
  tone: "normal" | "pending" | "warning" | "danger" | "muted";
};

export const USER_STATUS_META: Record<UserStatus, UserStatusMeta> = {
  active: {
    id: "active",
    label: "正常",
    description: "账号可正常登录与使用。",
    canSignIn: true,
    tone: "normal",
  },
  pending: {
    id: "pending",
    label: "待激活",
    description:
      "注册后尚未完成邮箱验证。可以登录，但会被引导到邮箱验证页，验证前不能使用账号功能。",
    canSignIn: true,
    tone: "pending",
  },
  suspended: {
    id: "suspended",
    label: "已停用",
    description: "临时停用：不能登录，管理员恢复为「正常」后可以继续使用。",
    canSignIn: false,
    tone: "warning",
  },
  banned: {
    id: "banned",
    label: "已封禁",
    description: "封禁：不能登录，保留账号数据，由管理员决定是否恢复。",
    canSignIn: false,
    tone: "danger",
  },
  deleted: {
    id: "deleted",
    label: "已注销",
    description: "账号已注销或处于不可恢复的注销状态，不能登录。",
    canSignIn: false,
    tone: "muted",
  },
};

export function isUserStatus(value: unknown): value is UserStatus {
  return (
    typeof value === "string" &&
    (USER_STATUSES as readonly string[]).includes(value)
  );
}

/** 该状态能不能走完登录。 */
export function statusCanSignIn(status: string): boolean {
  return isUserStatus(status) && USER_STATUS_META[status].canSignIn;
}

/** 该状态是不是「已锁定、连登录都不行」。 */
export function statusBlocksSignIn(status: string): boolean {
  return isUserStatus(status) && !USER_STATUS_META[status].canSignIn;
}

/**
 * 登录被拒时给用户的该句话。
 *
 * 按状态分开说，因为处理方式不同：停用要找管理员恢复，封禁通常意味着违规，
 * 注销则本就不该再来。合成一句「账号不可用」会让三种人做同一件事。
 */
export function blockedStatusMessage(status: UserStatus): string {
  switch (status) {
    case "suspended":
      return "该账号已被停用，请联系管理员。";
    case "banned":
      return "该账号已被封禁。";
    case "deleted":
      return "该账号已注销。";
    default:
      return "该账号当前不可用。";
  }
}
