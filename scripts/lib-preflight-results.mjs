/**
 * preflight 的结果汇总与失败分类。
 *
 * 单独成模块的理由与清单相同：分类逻辑要能被判据直接验，而不是只能靠读源码字符串。
 *
 * 总则：执行前的依赖缺失是跳过，执行后的错误一律是失败。探针输出里出现
 * ECONNREFUSED、ENOTFOUND 之类的字样说明执行已经开始，属于失败，不得按
 * 「缺环境」改判成跳过。跳过只来自执行前按登记依赖做的判断。
 */

/**
 * 探针输出里出现失败记号时，即便退出码是 0 也算失败。
 *
 * 退出码不等于真实结果：SQL 类探针在 Postgres 侧要 ON_ERROR_STOP，在 MariaDB 侧要
 * 同时看退出码与 stderr 里的 ERROR；另有探针用行首 FAIL 打印失败。此处统一扫输出，
 * 与退出码取并集。
 */
export function looksFailed(output) {
  return (
    /(^|\n)\s*✗/.test(output)
    || /(^|\n)\s*ERROR[: ]/.test(output)
    || /(^|\n)\s*FAIL\b/.test(output)
  );
}

/**
 * 汇总。`blocked` 是「发布必需但未执行」，与普通跳过分开计数：
 * 后者在有凭据时本来就该跳过，前者意味着发布批次缺了必需验证。
 */
export function tally(items) {
  return {
    passed: items.filter((item) => item.status === "passed").length,
    failed: items.filter((item) => item.status === "failed").length,
    skipped: items.filter((item) => item.status === "skipped").length,
    blocked: items.filter((item) => item.status === "skipped" && item.required === true).length,
  };
}

/** 退出码与汇总同源：同一个 counts 既喂汇总行，也喂退出码。 */
export function exitCodeFor(counts) {
  return counts.failed === 0 && counts.blocked === 0 ? 0 : 1;
}

export function summaryLine(counts) {
  const blocked = counts.blocked > 0 ? ` / 发布必需未执行 ${counts.blocked}` : "";

  return `通过 ${counts.passed} / 失败 ${counts.failed} / 跳过 ${counts.skipped}${blocked}`;
}

/** 发布批次必须执行的测试（缺凭据时才允许跳过者除外）。 */
export function requiredFor(spec, releaseMode) {
  return releaseMode && spec.level === "release";
}

/**
 * 执行前的跳过原因。空字符串表示应当执行。
 *
 * 依赖判断只能看登记信息与已探测到的环境，不能看探针输出。
 */
export function skipReason({ requirement, environment, withProduction }) {
  if (requirement === "production" && !withProduction) {
    return "需要生产凭据，默认不执行（--with-production 才纳入）";
  }

  if (requirement === "database" && !environment.database) {
    return `缺可连的数据库（${environment.databaseWhere}）`;
  }

  return "";
}

/**
 * 执行后的分类。只按真实结果判，不做任何「看起来像缺环境」的二次改判。
 */
export function classifyProbeResult({ exitCode, output, timedOut }) {
  const failed = exitCode !== 0 || looksFailed(output);

  return {
    status: failed ? "failed" : "passed",
    reason: timedOut ? "超时" : "",
  };
}
