import { z } from "zod";

import type { ChallengeDirective } from "@/lib/security/challenge";

/**
 * Structured results shared by the service and action layers.
 *
 * Expected failures — validation, a duplicate slug, a missing row, no
 * permission — are returned as values, not thrown. Only genuinely unexpected
 * problems (the database is down) propagate as exceptions, where an error
 * boundary can catch them. This matches the Next.js guidance that forms should
 * model expected errors as return values.
 */

export type FieldErrors = Record<string, string[]>;

export type ActionResult<T = undefined> =
  | { ok: true; data: T }
  | {
      ok: false;
      /** Message safe to show the user. */
      message: string;
      /** Per-field messages, keyed by form field name. */
      fieldErrors?: FieldErrors;
      /** Machine-readable discriminant for the UI to branch on. */
      code: ActionErrorCode;
      /**
       * 上游或依赖给回的机器可读错误码与说明。
       *
       * 默认不参与显示：动作层已经把 `kind` 翻成一句用户话术。需要更具体提示的界面
       * （例如内容审核区分截断、空输出与格式不合契约）按错误码另取服务端说明，
       * 避免再往协议里加字段。
       */
      upstream?: { code: string; message: string };
      /**
       * 仅安全校验失败时出现。前端据此决定「重试 / 换一家 / 显示占位」。
       *
       * ── 为什么是一个可选字段而不是新的失败分支 ────────────────────────────
       * 加一个第三分支会让现有的每一个 `!result.ok` 判断都要重新审一遍。前端本来就只
       * 按 `fieldErrors` 有没有分支（不看 `code`），所以**不加这个字段的旧代码行为
       * 完全不变**，而新代码可以多读一个字段。
       */
      challenge?: ChallengeDirective;
    };

export type ActionErrorCode =
  | "VALIDATION"
  | "DUPLICATE_SLUG"
  | "DUPLICATE_KEY"
  | "CONFLICT"
  | "NOT_FOUND"
  | "FORBIDDEN"
  | "UNKNOWN"
  /** 需要验证，而且服务端指定了要用哪一家（通常是降级后的新一家）。 */
  | "CHALLENGE_REQUIRED"
  /** 验证没过。**换一家重来的那种「没过」不在这里** —— 那属于上一档。 */
  | "CHALLENGE_FAILED"
  /** 所有提供方都不可用，且站主没有选择「放行」。 */
  | "CHALLENGE_UNAVAILABLE"
  /** 预留：同一特征的提交次数超过窗口允许。 */
  | "RATE_LIMITED";

/**
 * 四种安全校验失败的出厂文案。
 *
 * 写在类型旁边而不是散在调用点，是因为这几句话**会在四个入口上出现**（评论、注册、
 * 登录、后台登录），四处各写一遍必然会有一处措辞不同 —— 而那种不一致读起来像两个
 * 不同的功能。
 *
 * 文案都只说「现在该做什么」，不解释原因（不说「你被扣分了」「这个提供方挂了」）：
 * 前者属于内部评分细节，后者对用户没有可操作性。
 */
export const CHALLENGE_MESSAGES = {
  CHALLENGE_REQUIRED: "请先完成验证。",
  CHALLENGE_FAILED: "验证未通过，请重新完成一次。",
  CHALLENGE_UNAVAILABLE: "验证服务暂时不可用，请稍后再试。",
  RATE_LIMITED: "提交得太频繁了，请稍后再试。",
} as const;

export function ok(): ActionResult<undefined>;
export function ok<T>(data: T): ActionResult<T>;
export function ok<T>(data?: T): ActionResult<T | undefined> {
  return { ok: true, data };
}

export function fail(
  code: ActionErrorCode,
  message: string,
  fieldErrors?: FieldErrors,
): Extract<ActionResult<never>, { ok: false }> {
  return { ok: false, code, message, fieldErrors };
}

/** Turns a Zod error into the flat, per-field shape the forms render. */
export function validationFailure(error: z.ZodError): ActionResult<never> {
  const flattened = z.flattenError(error);
  return {
    ok: false,
    code: "VALIDATION",
    message: "Please fix the highlighted fields.",
    fieldErrors: flattened.fieldErrors as FieldErrors,
  };
}

/**
 * 安全校验的失败。
 *
 * ── 为什么单独一个工厂，而不是给 `fail` 加第四个参数 ────────────────────────
 * `fail(code, message, fieldErrors?)` 的后两个参数已经有点挤，再加一个「指令」会让
 * 调用点变成 `fail(code, msg, undefined, directive)` —— 中间那个 `undefined` 是纯粹
 * 的噪音，而且很容易传错位置。安全校验**从来不带 fieldErrors**（它不是一个字段的问题），
 * 所以它的形状与 `fail` 的其余用法并不重合，值得一个自己的工厂。
 */
export function challengeFailure(
  code:
    | "CHALLENGE_REQUIRED"
    | "CHALLENGE_FAILED"
    | "CHALLENGE_UNAVAILABLE"
    | "RATE_LIMITED",
  challenge?: ChallengeDirective,
): Extract<ActionResult<never>, { ok: false }> {
  return {
    ok: false,
    code,
    message: CHALLENGE_MESSAGES[code],
    challenge,
  };
}

/**
 * Postgres unique-violation code (SQLSTATE 23505).
 *
 * Used to turn a database-level constraint breach into a friendly message.
 * The pre-flight check in the service is not race-safe on its own — two
 * concurrent writes can both pass it — so this catch is what actually
 * guarantees the user sees a clean error instead of a 500.
 */
export const PG_UNIQUE_VIOLATION = "23505";

/**
 * Postgres foreign-key-violation code (SQLSTATE 23503).
 *
 * 它必须与上面那个一起被认出来。`violatedConstraint` 原先只认 23505，于是所有
 * 「写进去的外键指向一行已经被删掉的记录」的分支都成了**死代码** —— 它们写得像
 * 处理过了，下一个读代码的人不会再去看，而实际那次违反会一路 rethrow 成 500。
 *
 * 已知受影响的：`services/essays.ts` 里三处 `essays_topic_id_essay_topics_id_fk`，
 * 以及 `services/articles.ts` 里那句 `violatedConstraint(error)?.includes("category_id")`。
 */
export const PG_FOREIGN_KEY_VIOLATION = "23503";

/**
 * Postgres check-violation code (SQLSTATE 23514).
 *
 * ⚠️ 它与上面两个同一条理由，而且是同一个坑的第三遍：`violatedConstraint` 不认这个
 * code 的话，任何「某个 CHECK 被违反时给字段级错误」的分支都成了死代码 —— 它写得像
 * 处理过了，而下一个人不会再去看，实际那次违反会一路 rethrow 成 500。
 *
 * CHECK 与唯一约束的分别在于**它拦的常常是应用层已经校验过一遍的形状**（性别与那
 * 段自定义文本同进同出、网站的名称与地址同进同出）。正常路径走不到它；能走到它的
 * 是并发、迁移、后台脚本，以及应用层校验漏掉的那一种形状。正因为少见，它落进 500
 * 时最难归因 —— 而这条判据的全部意义就是把那种情况变成一句人话。
 *
 * 已知会用到它的：`services/users.ts` 里那几条 `users_*` 档案约束。
 */
export const PG_CHECK_VIOLATION = "23514";

/**
 * 顺着 `cause` 链找到真正携带 Postgres 错误字段的那一层。
 *
 * ── 为什么必须往下找 ────────────────────────────────────────────────────
 * Drizzle 会把驱动抛出的错误包一层再往外抛，字段（`code`、`constraint_name`、`detail`）
 * 全留在 `cause` 上。只看最外层的话，这些判定会一律认为「这不是数据库错误」—— 于是本该
 * 被转成「键名重复，换一个」的那种失败会一路冒到界面上，变成一个 500。
 *
 * 这不是理论上的担心：改名撞到已有键时就是这么炸的，而且 `upsertSetting` 里同一套判定
 * 也一样失效，只是它的正常路径走的是 `onConflictDoUpdate`，很少真的撞到唯一约束。
 *
 * 次数设上限而不是 `while (true)`：一个自引用的 `cause` 会把这里变成死循环，而那种错误
 * 恰恰是最难从堆栈上看出来的。
 */
function pgErrorOf(error: unknown): Record<string, unknown> | null {
  let current: unknown = error;

  for (let depth = 0; depth < 5; depth += 1) {
    if (typeof current !== "object" || current === null) return null;

    const candidate = current as Record<string, unknown> & { cause?: unknown };

    // `code` 是一个字符串是 postgres.js 错误的最小特征，别的错误对象很少长这样。
    if (typeof candidate.code === "string") return candidate;

    current = candidate.cause;
  }

  return null;
}

export function isForeignKeyViolation(error: unknown): boolean {
  const code = pgErrorOf(error)?.code;
  // PostgreSQL 18 对被 RESTRICT 阻止的父行删除返回 restrict_violation。
  return code === PG_FOREIGN_KEY_VIOLATION || code === "23001";
}

/**
 * Reads the violated constraint name from a postgres.js error.
 *
 * `constraint_name` is populated by Postgres for unique violations; the
 * fallback parses the message so this still works if the driver changes.
 */
export function violatedConstraint(error: unknown): string | null {
  const candidate = pgErrorOf(error);

  /*
    ⚠️ 两个 code 都要认。只认唯一约束的话，「被引用的那一行已经没了」这一类
    违反（23503）会落进 else、被 rethrow 成 500 —— 而调用方那儿明明写着一段
    看起来像处理过它的代码。这不是假想的：见 `PG_FOREIGN_KEY_VIOLATION` 的注释。
  */
  if (
    !candidate ||
    (candidate.code !== PG_UNIQUE_VIOLATION &&
      candidate.code !== PG_FOREIGN_KEY_VIOLATION &&
      candidate.code !== PG_CHECK_VIOLATION)
  ) {
    return null;
  }

  if (typeof candidate.constraint_name === "string") {
    return candidate.constraint_name;
  }
  if (typeof candidate.constraint === "string") return candidate.constraint;

  const message = typeof candidate.message === "string" ? candidate.message : "";
  const match = message.match(/constraint "([^"]+)"/);
  return match?.[1] ?? null;
}

export function isPgError(error: unknown): boolean {
  return pgErrorOf(error) !== null;
}
