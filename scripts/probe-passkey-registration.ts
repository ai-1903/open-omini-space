/**
 * Passkey 登记与断言的失败路径探针。
 *
 *   NODE_OPTIONS=--conditions=react-server npx tsx scripts/probe-passkey-registration.ts
 *
 * 必须带条件旗标：lib/identity/ 下的模块都 import 了 server-only。
 *
 * 本探针写开发库（一个夹具用户、该用户名下的凭据与挑战行，以及失败事件与系统日志）。
 * 每次执行先用固定前缀清一次、收尾再清一次，并打印残留数（应为 0）。
 *
 * 覆盖：
 *   - 登记侧三个失败出口（现场确认、消费挑战、校验响应）各写一条行为事件；
 *   - 断言侧（登录路径）的失败同样落事件，凭据反查失败时另落一条系统日志；
 *   - 原始原因只进事件 metadata，不进给用户的响应；
 *   - 依赖方地址仍是 localhost 占位值时另落系统日志；
 *   - 登记与断言两侧都不得重新硬性要求 UV（起因见 probe-passkey-uv.ts 的文件头）。
 *
 * 覆盖不到的出口（如实列出）：凭据冲突出口在 verifyRegistration 成功之后才可达，
 * 而成功需要一个真实验证器交出的合法 attestation —— 本探针造不出来。因此该出口
 * 只做两件事：断言 credentials.ts 里确有日志调用点，以及直接调用日志函数验证
 * conflict 出口的事件形状。端到端未验。
 *
 * 判红方式（每条断言都要照做一次）：
 *   - 事件类：把 credentials.ts 里对应的 logPasskeyFailureOnThrow 包装去掉，断言转红；
 *   - 类型类：从 event-types.ts 删掉登记项，recordEvent 拒绝写入，断言转红；
 *   - 原因不进响应：把 details 拼进 webauthnRejected 的 message，断言转红；
 *   - UV 防回归：把 webauthn.ts 里任一处 requireUserVerification 改成 true，断言转红。
 */

import "dotenv/config";

import { readFileSync } from "node:fs";

import type {
  AuthenticationResponseJSON,
  RegistrationResponseJSON,
} from "@simplewebauthn/server";
import { and, desc, eq, inArray, isNull, or, sql } from "drizzle-orm";

import { db } from "@/lib/db";
import {
  identityWebauthnCredentials,
  securityEvents,
  securitySubjects,
  systemLogs,
  users,
} from "@/lib/db/schema";
import {
  IdentityMfaError,
  finishPasskeyAuthentication,
  finishPasskeyRegistration,
  issueChallenge,
} from "@/lib/identity/mfa";
import {
  isPlaceholderRelyingParty,
  logPasskeyFailure,
} from "@/lib/identity/mfa/failure-log";
import type { RelyingParty } from "@/lib/identity/mfa/relying-party";
import { eventTypeById } from "@/lib/security/event-types";

/* --- 断言 --- */

let passed = 0;
const failures: string[] = [];

function ok(label: string, condition: boolean, detail = ""): void {
  if (condition) {
    passed += 1;
    console.log(`  ok    ${label}`);
  } else {
    failures.push(`${label}${detail ? ` - ${detail}` : ""}`);
    console.log(`  FAIL  ${label}${detail ? ` - ${detail}` : ""}`);
  }
}

function section(name: string): void {
  console.log(`\n== ${name}`);
}

let reported = false;

process.on("exit", () => {
  if (reported) return;

  console.error("\n警告：探针在打印结果之前就退出了，该情况算失败，不算通过。");
  process.exitCode = 1;
});

/* --- 夹具 --- */

const PREFIX = "probe-pkreg-";
const USERNAME = `${PREFIX}user`;
/** 固定值，不是每次生成：上一次崩掉留下的行也要能被下一次清掉。 */
const PROBE_DEVICE = "probe-pkreg-device";

const RP: RelyingParty = {
  id: "probe.example.invalid",
  origin: "https://probe.example.invalid",
  name: "Passkey 探针",
};

const PLACEHOLDER_RP: RelyingParty = {
  id: "localhost",
  origin: "http://localhost:3000",
  name: "占位站点",
};

const IOS_UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";

const NOT_ISSUED_CHALLENGE = Buffer.from("probe-challenge-never-issued").toString("base64url");

/** 结构像样、内容无效的登记响应。验证库在解析阶段就会拒绝。 */
const BAD_REGISTRATION = {
  id: `${PREFIX}credential`,
  rawId: `${PREFIX}credential`,
  type: "public-key",
  clientExtensionResults: {},
  response: {
    clientDataJSON: Buffer.from("{}").toString("base64url"),
    attestationObject: Buffer.from("not-a-cbor-map").toString("base64url"),
    transports: [],
  },
} as unknown as RegistrationResponseJSON;

/** 结构像样、内容无效的断言响应。 */
function badAssertion(credentialId: string): AuthenticationResponseJSON {
  return {
    id: credentialId,
    rawId: credentialId,
    type: "public-key",
    clientExtensionResults: {},
    response: {
      authenticatorData: Buffer.from("probe-auth-data").toString("base64url"),
      clientDataJSON: Buffer.from("{}").toString("base64url"),
      signature: Buffer.from("probe-signature").toString("base64url"),
      userHandle: null,
    },
  } as unknown as AuthenticationResponseJSON;
}

async function fixtureIds(): Promise<string[]> {
  const rows = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.username, USERNAME));

  return rows.map((row) => row.id);
}

/**
 * 清掉本探针造得出的一切。
 *
 * 顺序不能换：security_events 的外键是 SET NULL，删用户只会把 user_id 置空，事件行
 * 还留着；security_subjects 并无外键。两者都要在删用户之前显式清。
 *
 * 匿名的失败事件与系统日志不含 userId，按 PROBE_DEVICE 认 —— 固定值，因此上一次崩掉
 * 留下的行在本次开头的清理里同样被带走。
 */
async function cleanup(): Promise<void> {
  const ids = await fixtureIds();

  if (ids.length > 0) {
    await db.delete(securityEvents).where(inArray(securityEvents.userId, ids));
    await db
      .delete(securitySubjects)
      .where(inArray(securitySubjects.subjectKey, ids.map((id) => `user:${id}`)));
    await db.delete(users).where(inArray(users.id, ids));
  }

  await db.delete(securityEvents).where(eq(securityEvents.deviceId, PROBE_DEVICE));
  await db
    .delete(securitySubjects)
    .where(eq(securitySubjects.subjectKey, `device:${PROBE_DEVICE}`));
  await db
    .delete(systemLogs)
    .where(sql`${systemLogs.detail}->>'deviceId' = ${PROBE_DEVICE}`);
}

async function residual(): Promise<number> {
  const ids = await fixtureIds();

  const eventWhere =
    ids.length > 0
      ? or(
          eq(securityEvents.deviceId, PROBE_DEVICE),
          inArray(securityEvents.userId, ids),
        )
      : eq(securityEvents.deviceId, PROBE_DEVICE);

  const [events, logs] = await Promise.all([
    db.select({ id: securityEvents.id }).from(securityEvents).where(eventWhere),
    db
      .select({ id: systemLogs.id })
      .from(systemLogs)
      .where(sql`${systemLogs.detail}->>'deviceId' = ${PROBE_DEVICE}`),
  ]);

  return events.length + logs.length;
}

/** 执行一段代码，返回抛出的错误（未抛错时返回一个占位错误）。 */
async function captureError(run: () => Promise<unknown>): Promise<Error> {
  try {
    await run();
    return new Error("未抛错");
  } catch (error) {
    return error instanceof Error ? error : new Error(String(error));
  }
}

function codeOf(error: Error): string {
  return error instanceof IdentityMfaError ? error.code : error.message;
}

/** 按出口取最近一条行为事件。 */
async function eventWithExit(
  type: string,
  userId: string | null,
  exit: string,
): Promise<{ metadata: Record<string, unknown> | null; deviceId: string | null } | null> {
  const rows = await db
    .select({
      metadata: securityEvents.metadata,
      deviceId: securityEvents.deviceId,
    })
    .from(securityEvents)
    .where(
      and(
        eq(securityEvents.type, type),
        userId === null
          ? isNull(securityEvents.userId)
          : eq(securityEvents.userId, userId),
        sql`${securityEvents.metadata}->>'exit' = ${exit}`,
      ),
    )
    .orderBy(desc(securityEvents.occurredAt))
    .limit(1);

  return rows[0] ?? null;
}

async function latestSystemLog(
  event: string,
): Promise<{ level: string; detail: Record<string, unknown> } | null> {
  const rows = await db
    .select({ level: systemLogs.level, detail: systemLogs.detail })
    .from(systemLogs)
    .where(eq(systemLogs.event, event))
    .orderBy(desc(systemLogs.occurredAt))
    .limit(1);

  return rows[0] ?? null;
}

/* --- 主体 --- */

async function main(): Promise<void> {
  await cleanup();

  const [user] = await db
    .insert(users)
    .values({
      username: USERNAME,
      email: `${PREFIX}user@example.invalid`,
      nickname: "Passkey 探针",
    })
    .returning({ id: users.id });

  const userId = user.id;

  /* --- A. 失败事件类型已登记 --- */
  section("A. 失败事件类型已登记");

  for (const type of [
    "identity.passkeyRegistrationFailed",
    "identity.passkeyAssertionFailed",
  ]) {
    const definition = eventTypeById(type);
    ok(`${type} 已登记`, definition !== null);
    ok(`${type} 是 negative`, definition?.kind === "negative", String(definition?.kind));
  }

  /* --- B. 登记侧失败出口 --- */
  section("B. 登记侧失败出口");

  /*
    B1 挑战出口：该用户尚无第二因素，现场确认一步直接放行，于是失败落在消费挑战。
  */
  const challengeError = await captureError(() =>
    finishPasskeyRegistration({
      userId,
      rp: RP,
      challenge: NOT_ISSUED_CHALLENGE,
      response: BAD_REGISTRATION,
      clientHint: { userAgent: IOS_UA },
    }),
  );

  ok(
    "未知挑战被拒，码为 challenge_expired",
    codeOf(challengeError) === "challenge_expired",
    codeOf(challengeError),
  );

  const challengeEvent = await eventWithExit(
    "identity.passkeyRegistrationFailed",
    userId,
    "challenge",
  );

  ok("挑战出口写了一条事件", challengeEvent !== null);
  ok(
    "事件的 code 是 challenge_expired",
    challengeEvent?.metadata?.code === "challenge_expired",
    String(challengeEvent?.metadata?.code),
  );
  ok(
    "事件带 expectedOrigin 与 expectedRPID",
    challengeEvent?.metadata?.expectedOrigin === RP.origin &&
      challengeEvent?.metadata?.expectedRPID === RP.id,
    JSON.stringify(challengeEvent?.metadata),
  );
  ok(
    "事件带 UA 粗档",
    challengeEvent?.metadata?.client === "ios/webkit",
    String(challengeEvent?.metadata?.client),
  );
  ok("事件带原因", typeof challengeEvent?.metadata?.reason === "string");

  /*
    B2 校验出口：先签发一枚真挑战，再提交无效响应。挑战会被消费掉，失败落在校验。
  */
  const issued = await issueChallenge({ userId, ceremony: "registration" });

  const verifyError = await captureError(() =>
    finishPasskeyRegistration({
      userId,
      rp: RP,
      challenge: issued.challenge,
      response: BAD_REGISTRATION,
      clientHint: { userAgent: IOS_UA },
    }),
  );

  ok(
    "无效登记响应被拒，码为 webauthn_rejected",
    codeOf(verifyError) === "webauthn_rejected",
    codeOf(verifyError),
  );

  const verifyEvent = await eventWithExit(
    "identity.passkeyRegistrationFailed",
    userId,
    "verify",
  );

  ok("校验出口写了一条事件", verifyEvent !== null);
  ok(
    "事件带验证库的原始原因",
    typeof verifyEvent?.metadata?.libraryError === "string" &&
      String(verifyEvent.metadata.libraryError).length > 0,
    String(verifyEvent?.metadata?.libraryError),
  );
  ok(
    "事件带库失败发生在哪一步",
    verifyEvent?.metadata?.stage === "verifyRegistrationResponse",
    String(verifyEvent?.metadata?.stage),
  );

  /*
    原因只进 metadata，不进给用户的响应。该断言是本探针最要紧的一条：
    「日志能看见」与「攻击者也能看见」是两件必须分开的事。
  */
  const rawReason =
    verifyError instanceof IdentityMfaError
      ? String(verifyError.details?.libraryError ?? "")
      : "";

  ok(
    "原始原因不进给用户的响应",
    rawReason.length > 0 && !verifyError.message.includes(rawReason),
    verifyError.message,
  );

  /*
    B3 现场确认出口：给该用户放一条凭据，使其已有第二因素，再不带 stepUp 调用。
  */
  await db.insert(identityWebauthnCredentials).values({
    userId,
    credentialId: `${PREFIX}registered-credential`,
    publicKey: Buffer.from("probe-public-key").toString("base64url"),
    counter: 0,
    transports: [],
    name: "探针凭据",
    aaguid: null,
    deviceType: "singleDevice",
    backedUp: false,
  });

  const stepUpError = await captureError(() =>
    finishPasskeyRegistration({
      userId,
      rp: RP,
      challenge: NOT_ISSUED_CHALLENGE,
      response: BAD_REGISTRATION,
      clientHint: { userAgent: IOS_UA },
    }),
  );

  ok(
    "已有第二因素且未带证明，码为 conflict",
    codeOf(stepUpError) === "conflict",
    codeOf(stepUpError),
  );

  const stepUpEvent = await eventWithExit(
    "identity.passkeyRegistrationFailed",
    userId,
    "stepUp",
  );

  ok("现场确认出口写了一条事件", stepUpEvent !== null);
  ok("事件带原因", typeof stepUpEvent?.metadata?.reason === "string");

  /*
    B4 冲突出口：端到端到不了（需要真实验证器），因此分两半断言 —— 调用点存在，
    以及日志函数在 conflict 出口写出的事件形状正确。
  */
  const credentialsSource = readFileSync("src/lib/identity/mfa/credentials.ts", "utf8");

  ok("冲突出口有失败日志调用点", /exit:\s*"conflict"/.test(credentialsSource));
  ok(
    "冲突出口区分已登记与属于他人两种原因",
    credentialsSource.includes("credential_already_registered") &&
      credentialsSource.includes("credential_owned_by_another_user"),
  );

  await logPasskeyFailure({
    type: "identity.passkeyRegistrationFailed",
    ceremony: "registration",
    exit: "conflict",
    userId,
    rp: RP,
    detail: {
      reason: "credential_already_registered",
      credentialId: `${PREFIX}credential`,
      aaguid: "probe-aaguid",
      deviceType: "singleDevice",
      backedUp: false,
    },
  });

  const conflictEvent = await eventWithExit(
    "identity.passkeyRegistrationFailed",
    userId,
    "conflict",
  );

  ok(
    "冲突出口的事件带原因与验证器标识",
    conflictEvent?.metadata?.reason === "credential_already_registered" &&
      conflictEvent?.metadata?.aaguid === "probe-aaguid",
    JSON.stringify(conflictEvent?.metadata),
  );

  /* --- C. 断言侧失败（登录路径） --- */
  section("C. 断言侧失败（登录路径）");

  /*
    C1 凭据反查失败：登录时还不知道是谁，因此无操作者，另落一条系统日志。
  */
  const lookupError = await captureError(() =>
    finishPasskeyAuthentication({
      rp: RP,
      challenge: NOT_ISSUED_CHALLENGE,
      response: badAssertion(`${PREFIX}never-registered`),
      clientHint: { userAgent: IOS_UA },
      deviceId: PROBE_DEVICE,
    }),
  );

  ok(
    "未登记的凭据被拒，码为 conflict",
    codeOf(lookupError) === "conflict",
    codeOf(lookupError),
  );

  const lookupEvent = await eventWithExit(
    "identity.passkeyAssertionFailed",
    null,
    "credentialLookup",
  );

  ok("凭据反查失败写了匿名事件", lookupEvent !== null);
  ok(
    "匿名事件带原因与访客标识",
    lookupEvent?.metadata?.reason === "credential_not_registered" &&
      lookupEvent?.metadata?.deviceId === PROBE_DEVICE,
    JSON.stringify(lookupEvent?.metadata),
  );

  const actorlessLog = await latestSystemLog("mfa.passkeyFailureWithoutActor");
  ok("无操作者的失败另落一条系统日志", actorlessLog !== null);
  ok("系统日志级别是 warning", actorlessLog?.level === "warning", String(actorlessLog?.level));

  /*
    C2 已登记凭据加未知挑战：失败落在消费挑战，操作者来自凭据反查。
  */
  const assertionError = await captureError(() =>
    finishPasskeyAuthentication({
      rp: RP,
      challenge: NOT_ISSUED_CHALLENGE,
      response: badAssertion(`${PREFIX}registered-credential`),
      clientHint: { userAgent: IOS_UA },
    }),
  );

  ok(
    "已知凭据加未知挑战，码为 challenge_expired",
    codeOf(assertionError) === "challenge_expired",
    codeOf(assertionError),
  );

  const assertionChallengeEvent = await eventWithExit(
    "identity.passkeyAssertionFailed",
    userId,
    "challenge",
  );

  ok("断言挑战出口写了事件", assertionChallengeEvent !== null);
  ok(
    "事件的码是 challenge_expired",
    assertionChallengeEvent?.metadata?.code === "challenge_expired",
    JSON.stringify(assertionChallengeEvent?.metadata),
  );

  /*
    C3 已登记凭据加真签发的挑战：挑战消费得掉，失败落在校验库。该出口由独立验收
    指出可达 —— C2 用的是未签发的挑战，落在消费一步，走不到校验出口。
  */
  const assertionChallenge = await issueChallenge({
    userId,
    ceremony: "authentication",
  });

  const assertionVerifyError = await captureError(() =>
    finishPasskeyAuthentication({
      rp: RP,
      challenge: assertionChallenge.challenge,
      response: badAssertion(`${PREFIX}registered-credential`),
      clientHint: { userAgent: IOS_UA },
    }),
  );

  ok(
    "无效断言被拒，码为 webauthn_rejected",
    codeOf(assertionVerifyError) === "webauthn_rejected",
    codeOf(assertionVerifyError),
  );

  const assertionVerifyEvent = await eventWithExit(
    "identity.passkeyAssertionFailed",
    userId,
    "verify",
  );

  ok("断言校验出口写了事件", assertionVerifyEvent !== null);
  ok(
    "事件带库失败发生在哪一步",
    assertionVerifyEvent?.metadata?.stage === "verifyAuthenticationResponse",
    String(assertionVerifyEvent?.metadata?.stage),
  );
  ok(
    "事件带库的原始原因",
    typeof assertionVerifyEvent?.metadata?.libraryError === "string" &&
      String(assertionVerifyEvent.metadata.libraryError).length > 0,
    String(assertionVerifyEvent?.metadata?.libraryError),
  );

  /*
    匿名归因还要从路由侧接上：事件里带 deviceId 只在直接调服务层时成立，
    生产路径靠路由从设备 Cookie 取。此处是源码判据 —— 路由要过会话，探针调不动。
  */
  const assertionRouteSource = readFileSync(
    "src/app/api/identity/mfa/passkeys/assertion/route.ts",
    "utf8",
  );

  ok(
    "断言路由从设备 Cookie 传 deviceId",
    assertionRouteSource.includes("DEVICE_COOKIE") &&
      assertionRouteSource.includes("deviceId,"),
  );

  /* --- D. 依赖方占位值 --- */
  section("D. 依赖方占位值");

  ok("localhost 被认成占位值", isPlaceholderRelyingParty(PLACEHOLDER_RP));
  ok("真实域名不被认成占位值", !isPlaceholderRelyingParty(RP));

  await logPasskeyFailure({
    type: "identity.passkeyRegistrationFailed",
    ceremony: "registration",
    exit: "verify",
    userId,
    rp: PLACEHOLDER_RP,
    clientHint: { userAgent: IOS_UA },
    deviceId: PROBE_DEVICE,
  });

  const placeholderLog = await latestSystemLog("mfa.relyingPartyPlaceholder");
  ok("依赖方仍是占位值时另落系统日志", placeholderLog !== null);

  /* --- E. UV 要求不回归 --- */
  section("E. UV 要求不回归");

  const webauthnSource = readFileSync("src/lib/identity/mfa/webauthn.ts", "utf8");
  const uvHits = [...webauthnSource.matchAll(/requireUserVerification:\s*(true|false)/g)].map(
    (match) => match[1],
  );

  ok("两处校验都显式给了 requireUserVerification", uvHits.length === 2, `实际 ${uvHits.length} 处`);
  ok("未任何一处是 true", uvHits.every((value) => value === "false"), uvHits.join(", "));
  ok(
    "断言侧显式声明 preferred",
    /advancedFIDOConfig:\s*\{\s*userVerification:\s*"preferred"\s*\}/.test(webauthnSource),
  );
  ok("UV 未被降成 discouraged", !/userVerification:\s*"discouraged"/.test(webauthnSource));

  /* --- F. 清理与残留 --- */
  section("F. 清理与残留");

  await cleanup();

  const after = await residual();

  ok("残留行数为 0", after === 0, `实际 ${after} 行`);
  ok("夹具用户已删除", (await fixtureIds()).length === 0);
}

main()
  .then(() => {
    console.log(`\n汇总：通过 ${passed} / 失败 ${failures.length}`);

    if (failures.length > 0) {
      console.log("\n失败清单：");
      for (const failure of failures) console.log(`  FAIL  ${failure}`);
    }

    reported = true;
    process.exit(failures.length === 0 ? 0 : 1);
  })
  .catch(async (error) => {
    console.error("\n警告：探针抛错，尽力清理后退出：", error);

    try {
      await cleanup();
    } catch (cleanupError) {
      console.error("警告：清理也失败了：", cleanupError);
    }

    reported = true;
    process.exitCode = 1;
  });
