/**
 * preflight 的测试清单与发现规则。
 *
 * 单独成模块的理由：清单完整性要能被独立检查（判据脚本直接 import 本模块），
 * 而不是只能靠读 preflight 的源码字符串。
 *
 * 每条测试登记四个字段：
 *
 * - runner      运行器：`tsx`（含 TSX；server-only 的探针运行时自动带反应器条件重试）
 *               或 `sql`（pg 驱动执行整份脚本，脚本自带 BEGIN/ROLLBACK）。
 * - environment 环境依赖：`none`、`database`、`production`。
 * - writes      写入范围（保守登记）：`none`、`database`、`unregistered`。
 *               `database` 表示会接触数据库并可能写探针夹具（各探针按固定前缀自清）。
 * - level       必需级别：`release` = 发布批次必须执行；`optional` = 缺凭据时允许跳过。
 *
 * 未单列的测试走 `DEFAULT_TEST`；依赖数据库的测试必须单列，否则环境缺失时无法在执行前
 * 明确跳过（见 `validateManifest` 的依赖检查）。
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

/** 被当作测试发现的扩展名。 */
export const TEST_EXTENSIONS = [".ts", ".tsx", ".sql"];

/** 运行器登记。新增运行器时必须在此登记，发现阶段会检查覆盖率。 */
export const RUNNERS = {
  tsx: {
    label: "tsx（server-only 探针自动带 react-server 条件重试）",
    command: "tsx",
  },
  sql: {
    label: "sql（pg 驱动执行，脚本自带事务回滚）",
    command: "sql",
  },
};

export const ENVIRONMENTS = ["none", "database", "production"];
export const WRITE_SCOPES = ["none", "database", "unregistered"];
export const LEVELS = ["release", "optional"];

/** 未单列的测试：tsx、无需外部环境、只读、发布必需。 */
export const DEFAULT_TEST = Object.freeze({
  runner: "tsx",
  environment: "none",
  writes: "none",
  level: "release",
});

/** 生成一条登记项；`file` 可以不带扩展名（补 `.ts`）。 */
function test(file, fields) {
  return { file, ...fields };
}

function tests(files, fields) {
  return files.map((file) => test(file, fields));
}

/**
 * 需要数据库的测试。
 *
 * 依赖判据：源码 import 了 `lib/db`、`lib/services`、`lib/identity` 或 `dotenv/config`。
 * 其中多数会写探针夹具并按固定前缀自清；少数只读，也按 `database` 保守登记。
 */
const DATABASE_TESTS = [
  "probe-account-deletion",
  "probe-api",
  "probe-avatar-media",
  "probe-avatar-safety",
  "probe-butterfly-confirm",
  "probe-comment-hiding",
  "probe-comments",
  "probe-content-theme",
  "probe-data-contract",
  "probe-email-encryption",
  "probe-email-verification",
  "probe-env-masked",
  "probe-essay-comments",
  "probe-essays",
  "probe-feedback-session",
  "probe-gallery",
  "probe-identity-beta",
  "probe-identity-binding",
  "probe-identity-console",
  "probe-identity-console-overview",
  "probe-identity-console-security",
  "probe-identity-crypto",
  "probe-identity-federation",
  "probe-identity-hub-spoke",
  "probe-identity-jwt",
  "probe-identity-mfa",
  "probe-identity-mfa-db",
  "probe-identity-mode",
  "probe-identity-mode-gate",
  "probe-identity-oauth",
  "probe-identity-self-hosting",
  "probe-identity-service",
  "probe-key-rotation",
  "probe-keyring",
  "probe-legal-documents",
  "probe-lexical",
  "probe-license",
  "probe-likes",
  "probe-linker",
  "probe-live-text",
  "probe-live-text-home",
  "probe-log-coverage",
  "probe-log-package",
  "probe-login-entry",
  "probe-media-external",
  "probe-media-upload-target",
  "probe-membership-tiers-db",
  "probe-mfa-elevation",
  "probe-migrate-slot",
  "probe-migration-mode",
  "probe-moments",
  "probe-nav-visibility",
  "probe-oauth-consent",
  "probe-oidc-claims",
  "probe-oobe",
  "probe-passkey-registration",
  "probe-passkey-uv",
  "probe-password-hash-encryption",
  "probe-password-recovery",
  "probe-password-recovery-code",
  "probe-password-recovery-identity-key",
  "probe-password-recovery-resend",
  "probe-pending-encryption",
  "probe-profile-claims",
  "probe-profile-fields",
  "probe-profile-lists",
  "probe-protected-fields",
  "probe-reading-commerce-db",
  "probe-recovery-verify",
  "probe-rich-content",
  "probe-rosetta-linker-pages",
  "probe-sample-markdown",
  "probe-schema-guard",
  "probe-search",
  "probe-security-events",
  "probe-security-gate",
  "probe-settings-encryption",
  "probe-settings-encryption-db",
  "probe-settings-lock",
  "probe-settings-value-types",
  "probe-signed-image",
  "probe-sso-entry",
  "probe-storage-local",
  "probe-storage-write-selection",
  "probe-system-logs",
  "probe-upload-targets",
  "probe-user-field-encryption",
  "probe-user-membership-admin-db",
  "probe-username-change",
  "probe-users-console",
];

/** 需要生产凭据的测试：默认不执行，缺凭据时允许跳过。 */
const PRODUCTION_TESTS = [
  "probe-storage-credentials",
  "probe-storage-s3",
  "probe-storage-targets",
];

/** SQL 约束探针：断言以 NOTICE 的 PASS/FAIL 呈现，脚本自带 BEGIN/ROLLBACK。 */
const SQL_TESTS = [
  "probe-blank-constraints.sql",
  "probe-comment-constraints.sql",
  "probe-essay-constraints.sql",
  "probe-identity-constraints.sql",
  "probe-keyring-constraints.sql",
  "probe-moment-constraints.sql",
  "probe-security-constraints.sql",
];

/**
 * 单列项。四字段必须写全：默认值以后调整时，不得改变相关测试的语义。
 */
export const TEST_OVERRIDES = [
  {
    file: "probe-image-interactions.tsx",
    runner: "tsx",
    environment: "none",
    writes: "none",
    level: "release",
  },
  ...tests(DATABASE_TESTS, {
    runner: "tsx",
    environment: "database",
    writes: "database",
    level: "release",
  }),
  ...tests([
    "probe-indexable-urls",
    "probe-projection-parity",
    "probe-traffic-self-source",
  ], {
    runner: "tsx",
    environment: "database",
    writes: "none",
    level: "release",
  }),
  {
    file: "probe-db-pool",
    runner: "tsx",
    environment: "database",
    writes: "database",
    level: "release",
    env: { NODE_ENV: "production" },
  },
  ...tests(SQL_TESTS, {
    runner: "sql",
    environment: "database",
    writes: "database",
    level: "release",
  }),
  {
    file: "probe-audit-r1.ts",
    runner: "tsx",
    environment: "database",
    writes: "none",
    level: "release",
    env: { NODE_OPTIONS: "--conditions=react-server" },
  },
  {
    file: "probe-audit-r4.ts",
    runner: "tsx",
    environment: "none",
    writes: "none",
    level: "release",
    env: { NODE_OPTIONS: "--conditions=react-server" },
  },
  {
    file: "probe-audit-r3.ts",
    runner: "tsx",
    environment: "none",
    writes: "none",
    level: "release",
    env: { NODE_OPTIONS: "--conditions=react-server" },
  },
  {
    file: "probe-changelog-toc.tsx",
    runner: "tsx",
    environment: "none",
    writes: "none",
    level: "release",
  },
  ...tests(PRODUCTION_TESTS, {
    runner: "tsx",
    environment: "production",
    writes: "none",
    level: "optional",
  }),
];

/**
 * 明确排除的测试：会启动真实 preflight 进程，在 preflight 批次内嵌套执行会与自身
 * 的锁互斥，因此只能独立运行。
 */
export const EXCLUDED_TESTS = [
  {
    file: "probe-preflight-lock.ts",
    reason: "会启动真实 preflight 进程，不能在 preflight 批次内嵌套执行",
  },
];

/** 源码里出现下列 import 视为需要数据库。 */
const DATABASE_IMPORT = /dotenv\/config|from "\.\.\/src\/lib\/(db|services|identity)/;

function stripStem(file) {
  return file.replace(/\.(ts|tsx|sql)$/, "");
}

/** 发现 `scripts/` 下的测试文件（辅助模块文件名不以 `probe-` 开头，不计为测试）。 */
export function discoverTestFiles(scriptsDir) {
  return readdirSync(scriptsDir)
    .filter((file) => file.startsWith("probe-") && TEST_EXTENSIONS.some((ext) => file.endsWith(ext)))
    .sort();
}

/** 一条测试的登记结果。 */
export function testSpec(file) {
  const exact = TEST_OVERRIDES.find((entry) => entry.file === file || stripStem(entry.file) === stripStem(file));

  return exact ?? { file, ...DEFAULT_TEST };
}

/**
 * 检查清单完整性：不得漏登记、指向不存在的文件、重复登记或字段取值非法，
 * 且依赖数据库的测试已登记环境。
 */
export function validateManifest(scriptsDir) {
  const discovered = discoverTestFiles(scriptsDir);
  const errors = [];
  const warnings = [];
  const seen = new Set();

  for (const entry of TEST_OVERRIDES) {
    const name = discovered.includes(entry.file)
      ? entry.file
      : discovered.find((file) => stripStem(file) === stripStem(entry.file));

    if (name === undefined) {
      errors.push(`清单登记了不存在的测试文件：${entry.file}`);
      continue;
    }

    if (seen.has(name)) errors.push(`测试重复登记：${name}`);
    seen.add(name);
  }

  const excludedFiles = new Set();

  for (const excluded of EXCLUDED_TESTS) {
    if (!existsSync(join(scriptsDir, excluded.file))) {
      errors.push(`排除项指向不存在的文件：${excluded.file}`);
      continue;
    }

    if (excludedFiles.has(excluded.file)) errors.push(`测试重复排除：${excluded.file}`);
    if (seen.has(excluded.file)) errors.push(`测试既登记执行又登记排除：${excluded.file}`);
    if (typeof excluded.reason !== "string" || excluded.reason.trim() === "") {
      errors.push(`排除项缺少原因：${excluded.file}`);
    }

    excludedFiles.add(excluded.file);
  }

  for (const file of discovered) {
    if (!RUNNERS[testSpec(file).runner]) {
      errors.push(`未登记的运行器：${file}，取值 ${String(testSpec(file).runner)}`);
    }

    if (!excludedFiles.has(file) && !seen.has(file)) {
      warnings.push(`未单列、按默认登记（tsx / 无需外部环境 / 只读 / 发布必需）：${file}`);
    }
  }

  const files = discovered
    .filter((file) => !excludedFiles.has(file))
    .map((file) => ({ file, spec: testSpec(file) }));

  for (const { file, spec } of files) {
    for (const field of ["runner", "environment", "writes", "level"]) {
      if (typeof spec[field] !== "string" || spec[field] === "") {
        errors.push(`登记字段缺失或为空：${file}，字段 ${field}`);
      }
    }

    if (!ENVIRONMENTS.includes(spec.environment)) {
      errors.push(`环境取值非法：${file}，取值 ${spec.environment}`);
    }
    if (!WRITE_SCOPES.includes(spec.writes)) {
      errors.push(`写入范围取值非法：${file}，取值 ${spec.writes}`);
    }
    if (!LEVELS.includes(spec.level)) {
      errors.push(`必需级别取值非法：${file}，取值 ${spec.level}`);
    }

    if (
      spec.environment === "none"
      && /\.(ts|tsx)$/.test(file)
      && DATABASE_IMPORT.test(readFileSync(join(scriptsDir, file), "utf8"))
    ) {
      errors.push(`源码 import 了数据库相关模块，但环境登记为 none：${file}`);
    }
  }

  return { files, excluded: EXCLUDED_TESTS, errors, warnings };
}
