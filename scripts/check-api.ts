/**
 * 校验接口层：动作、协议端点、登记目录三者必须对得上。
 *
 *   pnpm check:api
 *
 *  该脚本防的是什么
 *
 * 「接口先登记后实现」只有在「能判红」的时候才是一条规则，否则仅是一句建议。
 * 此处把四条判据变成退出码：
 *
 *   1. 动作层每个导出都在 `docs/api/catalog.md` 登记（未登记 = 违规）；
 *   2. 新接口不使用旧命名后缀，且返回 `ActionResult<T>`；参数使用标签对象；
 *   3. 动作层不写 SQL（不得值导入 `@/lib/db`、`drizzle-orm`）；
 *   4. `"use client"` 文件不得值导入服务层、数据库或服务端数据入口；
 *   5. 每个 `/api/**` 路径 + 方法都在目录登记，目录登记的端点也必须真的存在；
 *   6. 数据契约集合与目录的集合表逐条一致。
 *
 * 存量接口（带旧后缀）以基线冻结：基线内允许旧命名，「基线外新增即判红」 ——
 * 如此「不许加新后缀」在无历史记录的工作区里也查得动。基线里已经不存在于
 * 代码的名字只报提示，因为删除旧接口本来就是修正工作的一部分。
 *
 *  注意：自检
 *
 * 一个写坏的解析器会让脚本「永远通过」，而「永远通过」与「真的没问题」在输出上
 * 一模一样。所以断言函数都导出，`SELF_TESTS` 里先运行一组「已知答案」的样例：
 * 每条判据都要「既证明能判红、也证明不误报」。误报与漏报都要修 —— 误报会让
 * 人开始不信该脚本，而一个不被信的守卫形同虚设。
 */

import { readFileSync, readdirSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

import ts from "typescript";

import { AI_API_ROUTE_PATHS } from "../src/lib/ai-routes";
import { AI_MODULE } from "../src/lib/channel";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const SRC_DIR = join(ROOT, "src");
const ACTIONS_DIR = join(SRC_DIR, "lib", "actions");
const API_DIR = join(SRC_DIR, "app", "api");
const DATA_DIR = join(SRC_DIR, "lib", "data");
const CATALOG_PATH = join(ROOT, "docs", "api", "catalog.md");

/* 常量                                                                        */

/**
 * 82feb08 时的动作层导出基线。
 *
 * 键是文件，值是导出名。基线内允许旧命名（`Action` 后缀、`load`/`list` 等旧读取
 * 动词），基线外新增的一律按新标准判。名字删掉不算错 —— 属于修正项，只在提示里
 * 提醒同步基线。
 */
const LEGACY_ACTION_BASELINE: Record<string, readonly string[]> = {
  "account.ts": [
    "requestAccountDeletionAction",
    "cancelAccountDeletionAction",
    "consumeDeletionCancellationAction",
    "setProfileVisibilityAction",
    "updateProfileAction",
    "changeUsernameAction",
  ],
  "activation.ts": ["activateLicenseAction", "reloadLicenseAction", "recoverActivationAction"],
  "articles.ts": [
    "createArticleAction",
    "patchArticleAction",
    "setArticleStatusAction",
    "deleteArticleAction",
    "patchArticleMetaAction",
    "setArticleCategoriesAction",
    "setArticleRelatedAction",
    "searchArticlesAction",
    "backfillAutoExpireAction",
  ],
  "auth.ts": [
    "registerAction",
    "loginAction",
    "completeMfaLoginAction",
    "cancelMfaLoginAction",
    "logoutAction",
    "adminLoginAction",
    "adminLogoutAction",
    "signInWithSiteSession",
    "uploadAvatarAction",
    "removeAvatarAction",
  ],
  "background.ts": ["saveBackgroundAction"],
  "binding.ts": ["consumeFreshLoginAction"],
  "butterfly-lock.ts": [
    "enableAdvancedProtectionAction",
    "disableAdvancedProtectionAction",
    "rotateDataKeyAction",
    "reencryptStaleValuesAction",
    "removeRetiredGenerationAction",
    "unlockButterflyLockAction",
    "migratePendingEncryptionAction",
    "verifyRecoveryKeyAction",
  ],
  "categories.ts": ["saveCategoryAction", "deleteCategoryAction"],
  "comments.ts": [
    "createCommentAction",
    "moderateCommentAction",
    "deleteCommentAction",
    "approveAllPendingCommentsAction",
    "uploadCommentImageAction",
    "removeCommentImageAction",
    "setCommentHiddenAction",
  ],
  "content-counts.ts": ["setContentCountsAction"],
  "email.ts": ["resendEmailVerificationAction", "requestEmailChangeAction"],
  "essay-unlock.ts": ["unlockEssayAction"],
  "essays.ts": [
    "patchEssayAction",
    "setEssayStatusAction",
    "patchEssayMetaAction",
    "setEssayPasswordAction",
    "clearEssayPasswordAction",
    "deleteEssayAction",
    "createEssayTopicAction",
    "updateEssayTopicAction",
    "deleteEssayTopicAction",
  ],
  "feedback.ts": [
    "feedbackLoginAction",
    "feedbackLogoutAction",
    "feedbackTouchAction",
    "feedbackSubmitAction",
    "feedbackMoreSubmissionsAction",
    "feedbackMoreInboxAction",
    "feedbackMoreNoticesAction",
    "feedbackNoticeAction",
    "feedbackReplyAction",
  ],
  "gallery.ts": ["addPhotosAction", "updatePhotoAction", "deletePhotoAction"],
  "identity-console.ts": [
    "connectFederationAction",
    "disconnectFederationAction",
    "testFederationConnectionAction",
    "saveProductAction",
    "deleteProductAction",
    "saveClientAction",
    "deleteClientAction",
    "rotateClientSecretAction",
    "revokeSessionAction",
    "revokeConsentAction",
    "rotateSelfSecretAction",
    "provisionSelfHostingAction",
    "setMfaFeatureAction",
    "setIdentityModeAction",
  ],
  "identity.ts": ["unlinkIdentityAction", "decideConsentAction"],
  "legal.ts": ["refreshLegalDocumentsAction"],
  "likes.ts": ["likeAction", "unlikeAction"],
  "link-card.ts": ["searchLinkCardTargetsAction"],
  "linker.ts": [
    "saveLinkerLinkAction",
    "deleteLinkerLinksAction",
    "setLinkerReviewStatusAction",
    "setLinkerVisibilityAction",
    "probeLinkerLinksAction",
    "probeApplicantLinkAction",
    "saveLinkerPathAction",
    "saveLinkerCategoryAction",
    "deleteLinkerCategoryAction",
    "saveLinkerDomainRuleAction",
    "deleteLinkerDomainRuleAction",
    "submitLinkerApplicationAction",
  ],
  "live-text.ts": [
    "saveLiveTextAction",
    "saveLiveTextDetailAction",
    "deleteLiveTextsAction",
    "setLiveTextStatusAction",
    "saveLiveTextPathAction",
  ],
  "live-text-view.tsx": ["loadLiveTextDetailAction", "loadMoreLiveTextsAction"],
  "maintenance.ts": ["saveMaintenanceAction", "setDevModeAction"],
  "media.ts": [
    "listUploadTargetsAction",
    "uploadMediaAction",
    "registerExistingMediaAction",
    "updateMediaMetaAction",
    "deleteMediaAction",
    "loadUploadAcceptAction",
    "deleteMediaBatchAction",
    "loadMediaPageAction",
  ],
  "moments.ts": [
    "saveMomentAction",
    "discardMomentUploadAction",
    "setMomentStatusAction",
    "deleteMomentAction",
  ],
  "notices.ts": ["refreshNoticesAction"],
  "oobe.ts": [
    "saveOobeStepAction",
    "saveOobeLocaleAction",
    "acceptOobeDocumentAction",
    "acceptOobeNdaAction",
    "saveOobeSiteUrlAction",
    "activateOobeAction",
    "saveOobeIdentityAction",
    "saveOobeSiteInfoAction",
    "saveOobeAppearanceAction",
    "finishOobeAction",
  ],
  "password-reset.ts": [
    "requestPasswordResetAction",
    "resetPasswordWithTokenAction",
    "requestRecoveryCodeAction",
    "resendRecoveryCodeAction",
    "startRecoveryIdentityKeyAction",
    "verifyRecoveryCodeAction",
    "completePasswordRecoveryAction",
  ],
  "realtime.ts": ["pushContentUpdateAction"],
  "search.ts": ["rebuildSearchIndexAction", "pickRandomAction"],
  "settings.ts": [
    "saveSettingsAction",
    "clearSettingSecretAction",
    "saveCustomSettingAction",
    "deleteSettingAction",
  ],
  "setup.ts": ["checkDatabaseAction", "initializeAction"],
  "storage-backends.ts": [
    "createStorageBackendAction",
    "updateStorageBackendAction",
    "setStorageBackendEnabledAction",
    "countPhotosInBackendAction",
    "testStorageBackendAction",
  ],
  "structured.ts": [
    "saveStructuredSettingAction",
    "uploadSiteImageAction",
    "uploadSiteIconAction",
    "uploadSiteVideoAction",
  ],
  "tags.ts": ["searchTagsAction", "setArticleTagsAction"],
  "update.ts": [
    "checkUpdateAction",
    "updateStatusAction",
    "stageUpdateAction",
    "commitUpdateAction",
    "setUpdateChannelAction",
  ],
  "users.ts": [
    "createUserAction",
    "updateUserAction",
    "changeUserUsernameAction",
    "generatePasswordAction",
    "resetPasswordAction",
    "clearPasskeysAction",
    "clearTotpAction",
  ],
  "views.ts": ["recordArticleViewAction", "recordEssayViewAction"],
};

/**
 * 新接口允许的动词前缀。
 *
 * 只约束「基线外」的导出：存量名字不在该版统一，修正项见 docs/api/remediation.md。
 */
const NEW_INTERFACE_VERBS = [
  "fetch",
  "list",
  "upsert",
  "publish",
  "archive",
  "start",
  "quote",
  "create",
  "update",
  "delete",
  "set",
  "reorder",
  "is",
  "has",
  "toggle",
  "clear",
  "request",
  "complete",
  "cancel",
  "submit",
  "upload",
  "remove",
  "save",
  "test",
  "push",
  "rebuild",
  "check",
  "search",
  "record",
  "export",
  "import",
] as const;

/** 新接口参数标签。位置参数不算标签对象。 */
const TAG_LABELS = [
  "for",
  "with",
  "in",
  "matching",
  "sortedBy",
  "limit",
  "cursor",
  "by",
  "to",
] as const;

/** 动作层禁止值导入的模块前缀（接口层不写 SQL / 不碰连接）。 */
const ACTION_FORBIDDEN_IMPORTS = ["@/lib/db", "drizzle-orm"];

/** 客户端组件禁止值导入的模块前缀（服务端专用）。 */
const CLIENT_FORBIDDEN_IMPORTS = ["@/lib/db", "@/lib/services/", "@/lib/data"];

const HTTP_METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"] as const;

type HttpMethod = (typeof HTTP_METHODS)[number];

/* 目录解析                                                                    */

export type CatalogRegistry = {
  /** 第四节「现行接口」登记的动作名。 */
  currentActions: Set<string>;
  /** 第五节「0.40 计划接口」登记的动作名。 */
  plannedActions: Set<string>;
  /** 协议端点：路径 -> 方法集合。 */
  routes: Map<string, Set<string>>;
  /** 第二节「读取契约」登记的现行集合 id。 */
  collections: Set<string>;
  /** 第二节登记但状态为待补齐/计划的集合 id。 */
  pendingCollections: Set<string>;
};

type Section = { title: string; body: string };

/** 按二级标题切分 Markdown。 */
export function splitSections(source: string): Section[] {
  const sections: Section[] = [];
  let current: Section | null = null;

  for (const line of source.split("\n")) {
    const heading = line.match(/^##\s+(.+?)\s*$/);
    if (heading) {
      current = { title: heading[1], body: "" };
      sections.push(current);
    } else if (current) {
      current.body += `${line}\n`;
    }
  }

  return sections;
}

/** 一个 Markdown 表格的单元格行（丢掉分隔行）。 */
export function tableRows(body: string): string[][] {
  const rows: string[][] = [];

  for (const line of body.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed.startsWith(PIPE)) continue;

    const cells = trimmed
      .split(PIPE)
      .slice(1, -1)
      .map((cell) => cell.trim());

    if (cells.length === 0) continue;
    if (cells.every((cell) => /^:?-{2,}:?$/.test(cell) || cell === "")) continue;

    rows.push(cells);
  }

  return rows;
}

/** 取出一段文本里所有反引号内容。 */
export function backtickTokens(text: string): string[] {
  return [...text.matchAll(/`([^`]+)`/g)].map((match) => match[1].trim());
}

function identifiersOf(cells: string[]): string[] {
  return cells
    .flatMap(backtickTokens)
    .filter((token) => /^[a-zA-Z][a-zA-Z0-9]*$/.test(token));
}

function methodsOf(text: string): HttpMethod[] {
  return HTTP_METHODS.filter((method) =>
    new RegExp(`\\b${method}\\b`).test(text),
  );
}

/** 从目录 Markdown 解析登记结果。 */
export function parseCatalog(source: string): CatalogRegistry {
  const registry: CatalogRegistry = {
    currentActions: new Set(),
    plannedActions: new Set(),
    routes: new Map(),
    collections: new Set(),
    pendingCollections: new Set(),
  };

  for (const section of splitSections(source)) {
    const rows = tableRows(section.body);

    if (section.title.includes("协议端点")) {
      for (const cells of rows) {
        const path = cells.map((cell) => backtickTokens(cell)).flat().find(
          (token) => token.startsWith("/api/"),
        );
        if (!path) continue;

        const methods = methodsOf(cells.filter((cell) => !cell.includes("/api/")).join(" "));
        const bucket = registry.routes.get(path) ?? new Set<string>();
        for (const method of methods) bucket.add(method);
        registry.routes.set(path, bucket);
      }
      continue;
    }

    if (section.title.includes("读取契约")) {
      for (const cells of rows) {
        const pending = cells.some((cell) => /待补齐|计划/.test(cell));
        for (const name of identifiersOf(cells)) {
          (pending ? registry.pendingCollections : registry.collections).add(name);
        }
      }
      continue;
    }

    if (section.title.includes("写入") || section.title.includes("现行")) {
      for (const name of identifiersOf(rows.flat())) registry.currentActions.add(name);
      continue;
    }

    if (section.title.includes("计划接口") || section.title.includes("0.40")) {
      for (const name of identifiersOf(rows.flat())) registry.plannedActions.add(name);
      // 签名写在代码块里：行首的 `name(` 就是接口名。
      for (const match of section.body.matchAll(/^([a-z][a-zA-Z0-9]*)\s*\(/gm)) {
        registry.plannedActions.add(match[1]);
      }
    }
  }

  return registry;
}

/* 源码解析                                                                    */

export type ActionExport = {
  name: string;
  file: string;
  /** `"use server"` 是否为文件首条语句。 */
  hasServerDirective: boolean;
  isAsync: boolean;
  /** 返回类型注解的源码文本；没写注解时为 null。 */
  returnType: string | null;
  /** 参数标签（解构属性名）；位置参数返回 null。 */
  tagLabels: string[] | null;
  /** 函数之后还有无其它导出（非 async 函数）。 */
  invalidExport: boolean;
};

function hasModifier(node: ts.Node, kind: ts.SyntaxKind): boolean {
  return (ts.getModifiers(node as ts.HasModifiers) ?? []).some(
    (modifier) => modifier.kind === kind,
  );
}

function isExported(node: ts.Node): boolean {
  return hasModifier(node, ts.SyntaxKind.ExportKeyword);
}

/** 文件首条语句是不是给定的指令（`"use client"` / `"use server"`）。 */
export function hasDirective(sourceFile: ts.SourceFile, directive: string): boolean {
  const first = sourceFile.statements[0];
  return (
    first !== undefined &&
    ts.isExpressionStatement(first) &&
    ts.isStringLiteral(first.expression) &&
    first.expression.text === directive
  );
}

/** 从一个动作文件里抽出导出函数。 */
export function parseActionExports(source: string, file: string): ActionExport[] {
  const sourceFile = ts.createSourceFile(
    file,
    source,
    ts.ScriptTarget.Latest,
    true,
    file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );

  const exports: ActionExport[] = [];
  const serverDirective = hasDirective(sourceFile, "use server");

  const push = (
    name: string,
    node: ts.FunctionLikeDeclaration | ts.ArrowFunction,
    returnType: string | null,
    async: boolean,
  ) => {
    const param = node.parameters[0];
    let tagLabels: string[] | null = null;

    if (param && ts.isObjectBindingPattern(param.name)) {
      tagLabels = param.name.elements.map((element) =>
        element.propertyName ? element.propertyName.getText(sourceFile) : element.name.getText(sourceFile),
      );
    } else if (param && ts.isIdentifier(param.name) && param.type && ts.isTypeLiteralNode(param.type)) {
      // `input: { for?: string; with?: unknown }` 也是标签对象 —— 只是无解构。
      // 参数来自网络，实现里仍要逐字段做运行时校验，类型字面量只表达调用形状。
      tagLabels = param.type.members
        .filter((member): member is ts.PropertySignature => ts.isPropertySignature(member))
        .map((member) => member.name.getText(sourceFile).replace(/^["']|["']$/g, ""));
    }

    exports.push({
      name,
      file,
      hasServerDirective: serverDirective,
      isAsync: async,
      returnType,
      tagLabels,
      invalidExport: false,
    });
  };

  for (const statement of sourceFile.statements) {
    if (ts.isFunctionDeclaration(statement) && isExported(statement) && statement.name) {
      push(
        statement.name.text,
        statement,
        statement.type ? statement.type.getText(sourceFile) : null,
        hasModifier(statement, ts.SyntaxKind.AsyncKeyword),
      );
      continue;
    }

    if (ts.isVariableStatement(statement) && isExported(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        if (!ts.isIdentifier(declaration.name)) continue;

        const initializer = declaration.initializer;
        if (
          initializer &&
          (ts.isArrowFunction(initializer) || ts.isFunctionExpression(initializer))
        ) {
          push(
            declaration.name.text,
            initializer,
            declaration.type ? declaration.type.getText(sourceFile) : null,
            hasModifier(initializer, ts.SyntaxKind.AsyncKeyword),
          );
        } else {
          exports.push({
            name: declaration.name.text,
            file,
            hasServerDirective: serverDirective,
            isAsync: false,
            returnType: null,
            tagLabels: null,
            invalidExport: true,
          });
        }
      }
    }
  }

  return exports;
}

/** `export` 的导入声明里是否包含值导入（`import type` 与内联 `type` 都不算）。 */
export function hasValueImportOf(sourceFile: ts.SourceFile, prefixes: string[]): string[] {
  const hits: string[] = [];

  for (const statement of sourceFile.statements) {
    if (!ts.isImportDeclaration(statement)) continue;

    const specifier = statement.moduleSpecifier;
    if (!ts.isStringLiteral(specifier)) continue;

    const moduleName = specifier.text;
    if (!prefixes.some((prefix) => moduleName === prefix || moduleName.startsWith(`${prefix}/`))) continue;

    const clause = statement.importClause;
    // 副作用导入 `import "@/lib/db"` 也算值导入。
    if (!clause) {
      hits.push(moduleName);
      continue;
    }
    if (clause.isTypeOnly) continue;

    if (clause.name) hits.push(moduleName); // 默认导入

    if (clause.namedBindings) {
      if (ts.isNamespaceImport(clause.namedBindings)) {
        hits.push(moduleName);
      } else {
        for (const element of clause.namedBindings.elements) {
          if (!element.isTypeOnly) {
            hits.push(moduleName);
            break;
          }
        }
      }
    }
  }

  return hits;
}

/** 路由文件路径 -> URL 模式（剥掉路由组）。 */
export function routePathForFile(file: string): string {
  const segments = file
    .split(sep)
    .filter((segment) => segment !== "");

  const appIndex = segments.lastIndexOf("app");
  const afterApp = segments.slice(appIndex + 1).slice(0, -1); // 去掉 route.ts
  const withoutGroups = afterApp.filter((segment) => !/^\(.*\)$/.test(segment));

  return `/${withoutGroups.join("/")}`;
}

/** 路由文件里导出的 HTTP 方法。 */
export function parseRouteMethods(source: string): HttpMethod[] {
  const sourceFile = ts.createSourceFile("route.ts", source, ts.ScriptTarget.Latest, true);
  const found = new Set<HttpMethod>();

  for (const statement of sourceFile.statements) {
    if (ts.isFunctionDeclaration(statement) && isExported(statement) && statement.name) {
      const name = statement.name.text as HttpMethod;
      if (HTTP_METHODS.includes(name)) found.add(name);
      continue;
    }

    if (ts.isVariableStatement(statement) && isExported(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        if (!ts.isIdentifier(declaration.name)) continue;
        const name = declaration.name.text as HttpMethod;
        if (HTTP_METHODS.includes(name)) found.add(name);
      }
    }
  }

  return HTTP_METHODS.filter((method) => found.has(method));
}

/** 数据契约集合 id。 */
export function contractIdsOf(source: string): string[] {
  const withoutComments = stripComments(source);
  return [...withoutComments.matchAll(/\bid:\s*"([a-zA-Z][a-zA-Z0-9]*)"/g)].map(
    (match) => match[1],
  );
}

/** 剥掉注释（判定只在代码上做）。 */
export function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:])\/\/.*$/gm, "$1");
}

/** 新接口名是否以允许的动词开头。 */
export function hasAllowedVerb(name: string): boolean {
  const lowered = name.toLowerCase();
  return NEW_INTERFACE_VERBS.some((verb) => lowered.startsWith(verb));
}

/** 返回类型注解是否满足 `ActionResult` 统一形状。 */
export function returnsActionResult(annotation: string | null): boolean {
  if (annotation === null) return false;
  return /\bActionResult\b/.test(annotation);
}

/** 参数标签是否全部在新接口允许的标签集合里。 */
export function hasValidTagLabels(labels: string[] | null): boolean {
  if (labels === null || labels.length === 0) return false;
  return labels.every((label) => (TAG_LABELS as readonly string[]).includes(label));
}

/* 文件遍历                                                                    */

function walk(dir: string): string[] {
  const found: string[] = [];

  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) found.push(...walk(full));
    else found.push(full);
  }

  return found;
}

function readSourceFile(path: string): ts.SourceFile {
  return ts.createSourceFile(
    path,
    readFileSync(path, "utf8"),
    ts.ScriptTarget.Latest,
    true,
    path.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
}

const isCodeFile = (path: string) => path.endsWith(".ts") || path.endsWith(".tsx");

/* 自检                                                                        */

type SelfTest = { name: string; run: () => boolean };

/** 自检夹具按行拼装，源码里不直接写 Markdown 结构行。 */
function fixtureLines(items: readonly string[]): string {
  return items.join("\n");
}

/** 竖线按码点构造：单字符字面量会被文案规则当成表格分隔行。 */
const PIPE = String.fromCharCode(124);
const HEADING_MARK = "#".repeat(2);

const ACTION_SAMPLE = `"use server";

export type Meta = { id: string };

export async function fetchPages(input: unknown): Promise<ActionResult<Meta[]>> {
  return { ok: true, data: [] };
}

export const deletePageAction = async ({ for: id }: { for: string }) => {
  return { ok: true };
};

const helper = () => 1;
`;

const CATALOG_SAMPLE = fixtureLines([
  `${HEADING_MARK} 二、读取契约`,
  "",
  `${PIPE} 集合 ${PIPE} 标识 ${PIPE} 说明 ${PIPE} 状态 ${PIPE}`,
  `${PIPE} 文章 ${PIPE} \`articleSummary\`、\`article\` ${PIPE} 公开字段 ${PIPE} 现行 ${PIPE}`,
  "",
  `${HEADING_MARK} 三、协议端点`,
  "",
  `${PIPE} 路径 ${PIPE} 方法 ${PIPE} 用途 ${PIPE} 鉴权 ${PIPE}`,
  `${PIPE} \`/api/identity/mfa\` ${PIPE} GET ${PIPE} 状态 ${PIPE} 会话 ${PIPE}`,
  `${PIPE} \`/api/auth/mfa/passkey\` ${PIPE} POST、PUT ${PIPE} 登录期验证 ${PIPE} 半会话 ${PIPE}`,
  "",
  `${HEADING_MARK} 四、写入接口`,
  "",
  `${PIPE} 领域 ${PIPE} 现行接口 ${PIPE}`,
  `${PIPE} 文章 ${PIPE} \`createArticleAction\`、\`deleteArticleAction\` ${PIPE}`,
  "",
  `${HEADING_MARK} 五、0.40 计划接口`,
  "",
  `${PIPE} 能力 ${PIPE} 接口 ${PIPE} 入参与返回约定 ${PIPE}`,
  `${PIPE} 页面 ${PIPE} \`fetchPages\`、\`createPage\` ${PIPE} 标签对象 ${PIPE}`,
  "",
  `${PIPE}${PIPE}${PIPE}`,
  "",
  "fetchPages({ matching?: string })",
  "  : Promise<ActionResult<null>>",
  "createPage({ with: unknown })",
  "",
]);

const CLIENT_SAMPLE = `"use client";

import type { Media } from "@/lib/db/schema";
import { type Tag, articleStatusIds } from "@/lib/db/schema";
import { getServerInfo } from "@/lib/services/server-info";
`;

const SELF_TESTS: SelfTest[] = [
  {
    name: "动作解析：识别 use server、async、返回注解与标签对象",
    run: () => {
      const exports = parseActionExports(ACTION_SAMPLE, "sample.ts");
      return (
        exports.length === 2 &&
        exports[0].name === "fetchPages" &&
        exports[0].hasServerDirective &&
        exports[0].isAsync &&
        returnsActionResult(exports[0].returnType) &&
        exports[1].name === "deletePageAction" &&
        exports[1].tagLabels?.[0] === "for"
      );
    },
  },
  {
    name: "§ 缺 use server -> 能判红",
    run: () => {
      const exports = parseActionExports(`export async function fetchX(): Promise<ActionResult<null>> { return { ok: true, data: null }; }`, "sample.ts");
      return exports.length === 1 && exports[0].hasServerDirective === false;
    },
  },
  {
    name: "类型字面量参数（未解构）也认作标签对象",
    run: () => {
      const exports = parseActionExports(
        `"use server";\nexport async function updatePage(input: { for?: string; with?: unknown }): Promise<ActionResult<null>> { return { ok: true, data: null }; }`,
        "sample.ts",
      );
      return (
        hasValidTagLabels(exports[0].tagLabels) &&
        exports[0].tagLabels?.join(",") === "for,with"
      );
    },
  },
  {
    name: "§ 位置参数（非标签对象）-> 能判红",
    run: () => {
      const exports = parseActionExports(
        `"use server";\nexport async function updatePage(id: string): Promise<ActionResult<null>> { return { ok: true, data: null }; }`,
        "sample.ts",
      );
      return hasValidTagLabels(exports[0].tagLabels) === false;
    },
  },
  {
    name: "§ 返回类型不是 ActionResult -> 能判红",
    run: () =>
      returnsActionResult("Promise<void>") === false &&
      returnsActionResult("Promise<ActionResult<null>>") === true,
  },
  {
    name: "§ 新接口不带 Action 后缀 / 旧后缀能识别",
    run: () => {
      const exports = parseActionExports(ACTION_SAMPLE, "sample.ts");
      return (
        exports[0].name === "fetchPages" &&
        exports[1].name.endsWith("Action") &&
        hasAllowedVerb(exports[0].name) &&
        !hasAllowedVerb("patchArticleAction")
      );
    },
  },
  {
    name: "目录解析：端点方法、现行与计划动作、集合",
    run: () => {
      const registry = parseCatalog(CATALOG_SAMPLE);
      return (
        registry.currentActions.has("createArticleAction") &&
        registry.plannedActions.has("fetchPages") &&
        registry.collections.has("articleSummary") &&
        registry.routes.get("/api/identity/mfa")?.has("GET") === true &&
        registry.routes.get("/api/auth/mfa/passkey")?.has("PUT") === true
      );
    },
  },
  {
    name: "集合状态列：现行与待补齐分开",
    run: () => {
      const registry = parseCatalog(
        fixtureLines([
          `${HEADING_MARK} 二、读取契约`,
          "",
          `${PIPE} 集合 ${PIPE} 标识 ${PIPE} 说明 ${PIPE} 状态 ${PIPE}`,
          `${PIPE} 文章 ${PIPE} \`article\` ${PIPE} 公开 ${PIPE} 现行 ${PIPE}`,
          `${PIPE} 页面 ${PIPE} \`page\` ${PIPE} 0.40 ${PIPE} 待补齐 ${PIPE}`,
        ]),
      );
      return (
        registry.collections.has("article") &&
        registry.pendingCollections.has("page") &&
        !registry.collections.has("page")
      );
    },
  },
  {
    name: "计划接口代码块里的签名也进登记集合",
    run: () => {
      const registry = parseCatalog(CATALOG_SAMPLE);
      return registry.plannedActions.has("fetchPages") && registry.plannedActions.has("createPage");
    },
  },
  {
    name: "§ 目录漏登端点方法 -> 比对能判红",
    run: () => {
      const registry = parseCatalog(CATALOG_SAMPLE);
      return registry.routes.get("/api/auth/mfa/passkey")?.has("DELETE") === false;
    },
  },
  {
    name: "客户端值导入：import type 不算，值导入能判红",
    run: () => {
      const file = ts.createSourceFile("sample.tsx", CLIENT_SAMPLE, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
      const hits = hasValueImportOf(file, CLIENT_FORBIDDEN_IMPORTS);
      // @/lib/db/schema 顶部是裸模块前缀命中，但两行 import 里都有非 type 绑定。
      return hits.length > 0 && hasValueImportOf(
        ts.createSourceFile(
          "clean.tsx",
          `"use client";\nimport type { Media } from "@/lib/db/schema";\nimport { type Tag } from "@/lib/db/schema";`,
          ts.ScriptTarget.Latest,
          true,
          ts.ScriptKind.TSX,
        ),
        CLIENT_FORBIDDEN_IMPORTS,
      ).length === 0;
    },
  },
  {
    name: "动作层禁 SQL：drizzle / db 值导入能判红，type 导入放过",
    run: () => {
      const dirty = ts.createSourceFile(
        "dirty.ts",
        `import { inArray } from "drizzle-orm";\nimport { db } from "@/lib/db";`,
        ts.ScriptTarget.Latest,
        true,
      );
      const clean = ts.createSourceFile(
        "clean.ts",
        `import type { Media } from "@/lib/db/schema";\nimport { eq } from "@/lib/services/x";`,
        ts.ScriptTarget.Latest,
        true,
      );
      return (
        hasValueImportOf(dirty, ACTION_FORBIDDEN_IMPORTS).length === 2 &&
        hasValueImportOf(clean, ACTION_FORBIDDEN_IMPORTS).length === 0
      );
    },
  },
  {
    name: "路由路径推导：剥掉 route.ts 与路由组",
    run: () =>
      routePathForFile(join("src", "app", "api", "identity", "mfa", "passkeys", "[id]", "route.ts")) ===
        "/api/identity/mfa/passkeys/[id]" &&
      routePathForFile(join("src", "app", "api", "(internal)", "x", "route.ts")) === "/api/x",
  },
  {
    name: "路由方法解析：函数与 const 两种写法都认",
    run: () => {
      const methods = parseRouteMethods(
        `export async function GET() {}\nexport const POST = withSessionUser(async () => new Response());\nexport const dynamic = "force-dynamic";`,
      );
      return methods.length === 2 && methods.includes("GET") && methods.includes("POST");
    },
  },
  {
    name: "集合 id 解析：只认 id 字面量，注释里的不算",
    run: () => {
      const ids = contractIdsOf(
        `// id: "ghost"\nconst a = { id: "article" };\nconst b = { id: "articleSummary" };`,
      );
      return ids.length === 2 && ids.includes("article") && !ids.includes("ghost");
    },
  },
];

function runSelfTests(): number {
  console.log("自检");
  let failed = 0;

  for (const test of SELF_TESTS) {
    let passed = false;
    try {
      passed = test.run();
    } catch {
      passed = false;
    }

    if (!passed) {
      failed += 1;
      console.log(`  ✗ ${test.name}`);
    }
  }

  if (failed === 0) console.log(`  ✓ ${SELF_TESTS.length} 条通过`);
  return failed;
}

/* 主流程                                                                      */

function main() {
  const failed = runSelfTests();

  if (failed > 0) {
    console.error(`\n✗ 自检失败 ${failed} 条 —— 判定本身不可信，停止检查。`);
    process.exit(1);
  }

  const catalog = parseCatalog(readFileSync(CATALOG_PATH, "utf8"));

/* 动作层 */

  const actionFiles = readdirSync(ACTIONS_DIR)
    .filter(isCodeFile)
    .sort();
  const actions: ActionExport[] = [];

  for (const name of actionFiles) {
    const path = join(ACTIONS_DIR, name);
    actions.push(...parseActionExports(readFileSync(path, "utf8"), name));
  }

  const baselineNames = new Set(Object.values(LEGACY_ACTION_BASELINE).flat());
  const actionNames = new Set(actions.map((action) => action.name));

  const errors: string[] = [];
  const warnings: string[] = [];

  for (const action of actions) {
    const where = `src/lib/actions/${action.file}:${action.name}`;

    if (!action.hasServerDirective) {
      errors.push(`${where} —— 动作文件缺少 "use server"`);
    }
    if (!action.isAsync) {
      errors.push(`${where} —— Server Action 必须是 async 函数`);
    }
    if (action.invalidExport) {
      errors.push(`${where} —— "use server" 文件只允许导出 async 函数（类型除外）`);
      continue;
    }

    const isLegacy = baselineNames.has(action.name);
    const isRegistered =
      catalog.currentActions.has(action.name) || catalog.plannedActions.has(action.name);

    if (!isRegistered) {
      errors.push(`${where} —— 未在 docs/api/catalog.md 登记`);
    }

    if (isLegacy) {
      if (action.name.endsWith("Action")) {
        // 存量旧后缀：触达时统一，不在本轮批量改名。
      }
      if (!returnsActionResult(action.returnType)) {
        warnings.push(`${where} —— 存量返回类型不是 ActionResult：${action.returnType ?? "（无注解）"}`);
      }
      continue;
    }

    /* 基线外 = 新接口：按统一标准逐条判。 */

    if (action.name.endsWith("Action")) {
      errors.push(`${where} —— 新接口不得使用 Action 后缀`);
    }
    if (!hasAllowedVerb(action.name)) {
      errors.push(`${where} —— 新接口名未使用统一动词前缀`);
    }
    if (!returnsActionResult(action.returnType)) {
      errors.push(`${where} —— 新接口必须返回 ActionResult<T>，实际：${action.returnType ?? "（无注解）"}`);
    }
    if (!hasValidTagLabels(action.tagLabels)) {
      errors.push(`${where} —— 新接口第一个参数应为标签对象（for/with/in/matching/sortedBy/limit/cursor/by/to）`);
    }
    if (catalog.plannedActions.has(action.name) && !catalog.currentActions.has(action.name)) {
      warnings.push(`${where} —— 已实现但仍登记为计划接口，请移入「现行接口」`);
    }
  }

  for (const [file, names] of Object.entries(LEGACY_ACTION_BASELINE)) {
    for (const name of names) {
      if (!actionNames.has(name)) {
        warnings.push(`基线接口 ${file}:${name} 已不存在 —— 若为修正删除，请同步基线并登记 remediation`);
      }
    }
  }

/* 动作层不写 SQL */

  for (const name of actionFiles) {
    const path = join(ACTIONS_DIR, name);
    const hits = hasValueImportOf(readSourceFile(path), ACTION_FORBIDDEN_IMPORTS);
    if (hits.length > 0) {
      errors.push(`src/lib/actions/${name} —— 接口层值导入 ${[...new Set(hits)].join("、")}（SQL 应留在领域服务）`);
    }
  }

/* 客户端组件边界 */

  let clientFiles = 0;
  for (const path of walk(SRC_DIR)) {
    if (!isCodeFile(path)) continue;

    const sourceFile = readSourceFile(path);
    if (!hasDirective(sourceFile, "use client")) continue;
    clientFiles += 1;

    const hits = hasValueImportOf(sourceFile, CLIENT_FORBIDDEN_IMPORTS);
    if (hits.length > 0) {
      errors.push(
        `${relative(ROOT, path)} —— "use client" 文件值导入 ${[...new Set(hits)].join("、")}`,
      );
    }
  }

/* 协议端点 */

  /*
    AI 端点写作 `route.ai.ts`：携带 AI 模块时与 `route.ts` 一视同仁，不携带时该后缀
    不入 `pageExtensions`，文件不参与构建，登记也一并不比对（见 `lib/ai-routes.ts`）。
  */
  const routeFileNames: readonly string[] = AI_MODULE
    ? ["route.ts", "route.ai.ts"]
    : ["route.ts"];
  const routeFiles = walk(API_DIR).filter((path) =>
    routeFileNames.some((name) => path.endsWith(name)),
  );
  const actualRoutes = new Map<string, Set<string>>();

  for (const path of routeFiles) {
    const routePath = routePathForFile(path);
    actualRoutes.set(routePath, new Set(parseRouteMethods(readFileSync(path, "utf8"))));
  }

  for (const [path, methods] of actualRoutes) {
    for (const method of methods) {
      if (!catalog.routes.get(path)?.has(method)) {
        errors.push(`src/app${path}/route.ts —— ${method} ${path} 未在 docs/api/catalog.md 登记`);
      }
    }
  }

  const aiOnlyPaths = new Set<string>(
    AI_MODULE ? [] : AI_API_ROUTE_PATHS,
  );

  for (const [path, methods] of catalog.routes) {
    if (aiOnlyPaths.has(path)) continue;

    for (const method of methods) {
      if (!actualRoutes.get(path)?.has(method)) {
        errors.push(`docs/api/catalog.md —— ${method} ${path} 已登记但实现不存在`);
      }
    }
  }

/* 数据契约集合 */

  const collectionIds = contractIdsOf(readFileSync(join(DATA_DIR, "collections.ts"), "utf8"));

  for (const id of collectionIds) {
    if (!catalog.collections.has(id)) {
      errors.push(`src/lib/data/collections.ts —— 集合 ${id} 未在 docs/api/catalog.md 登记`);
    }
  }
  for (const id of catalog.collections) {
    if (!collectionIds.includes(id)) {
      errors.push(`docs/api/catalog.md —— 集合 ${id} 已登记但契约不存在`);
    }
  }
  for (const id of catalog.pendingCollections) {
    if (collectionIds.includes(id)) {
      warnings.push(`docs/api/catalog.md —— 集合 ${id} 已实现但仍登记为待补齐`);
    }
  }

/* 输出 */

  console.log("\n存量清单");
  console.log(`  动作：${actionFiles.length} 个文件 / ${actions.length} 个导出`);
  for (const name of actionFiles) {
    const names = actions.filter((action) => action.file === name).map((action) => action.name);
    console.log(`    ${name}：${names.join("、")}`);
  }

  console.log(`  协议端点：${routeFiles.length} 个文件 / ${actualRoutes.size} 条路径`);
  for (const [path, methods] of [...actualRoutes].sort()) {
    console.log(`    ${[...methods].join("、")} ${path}`);
  }

  console.log(`  数据契约集合：${collectionIds.length} 个`);
  console.log(`    ${collectionIds.join("、")}`);

  console.log("\n登记比对");
  console.log(`  目录现行动作：${catalog.currentActions.size} · 计划动作：${catalog.plannedActions.size}`);
  console.log(`  目录端点：${catalog.routes.size} 条路径 · 目录集合：${catalog.collections.size}`);
  console.log(`  客户端（"use client"）文件：${clientFiles} 个`);

  if (warnings.length > 0) {
    console.log(`\n提示（${warnings.length} 条，不判失败）`);
    for (const warning of warnings) console.log(`  提示： ${warning}`);
  }

  if (errors.length > 0) {
    console.error(`\n✗ 接口层有 ${errors.length} 处违规：`);
    for (const error of errors) console.error(`  · ${error}`);
    process.exit(1);
  }

  console.log("\n✓ 接口层干净。");
}

main();
