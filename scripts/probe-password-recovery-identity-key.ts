/**
 * 自助找回密码的「通用身份密钥」（Passkey 断言）路径。
 *
 *   NODE_OPTIONS=--conditions=react-server npx tsx scripts/probe-password-recovery-identity-key.ts
 *
 * 本路径要真的过一遍 WebAuthn 才说明得了问题，所以本探针自造一对 ES256 密钥，
 * 把公钥按 COSE 编码塞进 identity_webauthn_credentials，再用私钥签一份货真价实的
 * 断言（clientDataJSON + authenticatorData + 签名），走
 * `startRecoveryIdentityKeyFor()` / `finishRecoveryIdentityKey()` 两趟。
 * 不依赖浏览器，也不依赖真实的验证器。
 *
 * 会写库，但只碰三类自造的行，开头与结尾各清一次，结尾打印残留数：
 *   - 一条 credential_id 以 `probe-recovery-key-` 开头的凭据
 *   - 本次签发过的挑战（按 challenge 值逐条删）
 *   - probe-recovery-key@example.test 的验证码行
 * 不新建账号行：凭据绑在一个既有账号上（外键要求）。
 *
 * 判红方式（把校验放宽后哪几条转红）
 *
 * 1. 去掉 `finishRecoveryIdentityKey()` 里 `verified.userId !== expectedUserId`
 *    一行：「凭据的主人并非待证明账号」整组转红，别人的合法断言能给该账号发凭据。
 * 2. 去掉 `startRecoveryIdentityKey()` 里 `descriptors.length === 0` 一行：
 *    「无凭据的账号」整组转红，会为该账号签发挑战，`{available:false}` 的三情形
 *    不再同形，挑战计数也不再为 0。
 * 3. 把 `verifyAuthentication()` 的 `expectedChallenge` 改成请求里的值（或不校验）：
 *    「挑战对不上」整组转红。
 * 4. 把 `startRecoveryIdentityKeyFor()` 的两个 `null` 判断去掉一个：
 *    「三情形同形」整组转红（返回里会多出 options/challenge）。
 */

import "dotenv/config";

import type { AuthenticationResponseJSON } from "@simplewebauthn/server";

import {
  createHash,
  generateKeyPairSync,
  randomBytes,
  sign,
  type KeyObject,
} from "node:crypto";

import { eq } from "drizzle-orm";

import { db } from "../src/lib/db";
import {
  emailVerifications,
  identityWebauthnChallenges,
  identityWebauthnCredentials,
  users,
} from "../src/lib/db/schema";
import {
  checkRecoveryCode,
  createRecoveryCode,
} from "../src/lib/email/recovery";
import { getPasswordRecoveryPolicy } from "../src/lib/email/settings";
import {
  finishRecoveryIdentityKey,
  isRelyingPartyConfigured,
  startRecoveryIdentityKeyFor,
  type RelyingParty,
} from "../src/lib/identity/mfa";

let pass = 0;
let fail = 0;

function ok(label: string, condition: boolean, detail = ""): void {
  if (condition) {
    pass += 1;
    console.log(`  PASS  ${label}`);
  } else {
    fail += 1;
    console.log(`  FAIL  ${label}${detail === "" ? "" : `  ${detail}`}`);
  }
}

const PROBE_EMAIL = "probe-recovery-key@example.test";
const CREDENTIAL_PREFIX = "probe-recovery-key-";

/*
  探针自带一个 rp，而不是去读站点设置。

  两趟都用同一个 rp（签发与校验都由本探针驱动），所以 WebAuthn 的三条比对
  （rpIdHash / origin / challenge）拿到的都是探针给出的值。本链路与
  「站点地址配好未配好」无关；该件事单独由 `isRelyingPartyConfigured()` 覆盖。
*/
const PROBE_RP: RelyingParty = {
  id: "probe.example.test",
  origin: "https://probe.example.test",
  name: "Probe",
};

/** 本次签发过的挑战，结尾按值删掉。 */
const issuedChallenges: string[] = [];

/*
  造一把 ES256 密钥、一份 COSE 公钥、一份断言
*/

/**
 * COSE_Key（ES256）的最小 CBOR 编码。
 *
 *   0xa5                          map(5)
 *   0x01 0x02                     kty: EC2
 *   0x03 0x26                     alg: ES256（-7）
 *   0x20 0x01                     crv: P-256
 *   0x21 0x58 0x20 <x32>          x
 *   0x22 0x58 0x20 <y32>          y
 *
 * 只编一种固定形状，所以不引 CBOR 库：手写部分小到能一眼看懂对不对。
 */
function coseEs256(x: Buffer, y: Buffer): Buffer {
  return Buffer.concat([
    Buffer.from([0xa5]),
    Buffer.from([0x01, 0x02]),
    Buffer.from([0x03, 0x26]),
    Buffer.from([0x20, 0x01]),
    Buffer.from([0x21, 0x58, 0x20]),
    x,
    Buffer.from([0x22, 0x58, 0x20]),
    y,
  ]);
}

type AssertionInput = {
  rpId: string;
  origin: string;
  challenge: string;
  credentialId: string;
  privateKey: KeyObject;
  signCount: number;
};

/**
 * 造一份断言响应。签名覆盖 `authenticatorData || sha256(clientDataJSON)`，
 * 与真实验证器交给服务端的东西同构。
 *
 * flags 取 `0x05`：UP（用户在场）+ UV（用户已验明）。`verifyAuthentication()` 为
 * `requireUserVerification: true`，UV 不置起来该断言会被拒；该条属于校验侧的
 * 判据，并非此处少放了什么。
 */
function buildAssertion(input: AssertionInput) {
  const clientDataJSON = Buffer.from(
    JSON.stringify({
      type: "webauthn.get",
      challenge: input.challenge,
      origin: input.origin,
      crossOrigin: false,
    }),
  );

  const rpIdHash = createHash("sha256").update(input.rpId).digest();
  const counter = Buffer.alloc(4);
  counter.writeUInt32BE(input.signCount);

  const authenticatorData = Buffer.concat([
    rpIdHash,
    Buffer.from([0x05]),
    counter,
  ]);

  const clientDataHash = createHash("sha256").update(clientDataJSON).digest();
  const signature = sign(
    "sha256",
    Buffer.concat([authenticatorData, clientDataHash]),
    input.privateKey,
  );

  return {
    id: input.credentialId,
    rawId: input.credentialId,
    response: {
      clientDataJSON: clientDataJSON.toString("base64url"),
      authenticatorData: authenticatorData.toString("base64url"),
      signature: signature.toString("base64url"),
      userHandle: null,
    },
    clientExtensionResults: {},
    type: "public-key",
  };
}

/*
  库房清理
*/

async function cleanup(): Promise<void> {
  await db
    .delete(identityWebauthnCredentials)
    .where(eq(identityWebauthnCredentials.name, "probe-recovery-key"));

  await db
    .delete(emailVerifications)
    .where(eq(emailVerifications.email, PROBE_EMAIL));
}

async function residue(): Promise<number> {
  const credentials = await db
    .select({ id: identityWebauthnCredentials.id })
    .from(identityWebauthnCredentials)
    .where(eq(identityWebauthnCredentials.name, "probe-recovery-key"));

  const codes = await db
    .select({ id: emailVerifications.id })
    .from(emailVerifications)
    .where(eq(emailVerifications.email, PROBE_EMAIL));

  return credentials.length + codes.length;
}

/*
  主流程
*/

async function main(): Promise<void> {
  await cleanup();

  const accounts = await db
    .select({ id: users.id })
    .from(users)
    .limit(50);

  if (accounts.length === 0) {
    console.log("跳过：库里无账号行，外键建不出测试数据。");
    process.exit(0);
  }

  const credentialOwners = await db
    .select({ userId: identityWebauthnCredentials.userId })
    .from(identityWebauthnCredentials);

  const owners = new Set(credentialOwners.map((row) => row.userId));

  const target = accounts[0];
  const withoutCredentials = accounts.find((row) => !owners.has(row.id)) ?? null;
  const other = accounts.find((row) => row.id !== target.id) ?? null;

  console.log("\n一、不可用的四种情形逐字同形，且不带任何凭据内容");

  const unknownAccount = await startRecoveryIdentityKeyFor({
    rp: PROBE_RP,
    matchedUserId: null,
  });

  const unconfiguredSite = await startRecoveryIdentityKeyFor({
    rp: null,
    matchedUserId: target.id,
  });

  const noCredentials = withoutCredentials
    ? await startRecoveryIdentityKeyFor({
        rp: PROBE_RP,
        matchedUserId: withoutCredentials.id,
      })
    : null;

  ok("账号不存在 / 地址对不上：不可用", unknownAccount.available === false);
  ok("站点地址未配：不可用", unconfiguredSite.available === false);
  ok(
    "账号存在但无凭据：不可用",
    noCredentials !== null && noCredentials.available === false,
    withoutCredentials === null ? "库里无「无凭据」的账号，跳过该条" : "",
  );

  const shapes = [unknownAccount, unconfiguredSite, noCredentials]
    .filter((item) => item !== null)
    .map((item) => JSON.stringify(item));

  ok(
    "三种情形的返回逐字相同",
    shapes.every((shape) => shape === shapes[0]) &&
      shapes[0] === JSON.stringify({ available: false }),
    shapes.join(" | "),
  );

  ok(
    "不可用的返回里不含任何与凭据有关的内容",
    !shapes.some((shape) =>
      ["options", "challenge", "allowCredentials", "credential"].some((key) =>
        shape.includes(key),
      ),
    ),
    shapes.join(" | "),
  );

  if (withoutCredentials) {
    const rows = await db
      .select({ challenge: identityWebauthnChallenges.challenge })
      .from(identityWebauthnChallenges)
      .where(eq(identityWebauthnChallenges.userId, withoutCredentials.id));

    ok("无凭据的账号连挑战都未被签发", rows.length === 0, String(rows.length));
  }

  console.log("\n二、有已注册凭据的账号：拿到挑战，且挑战绑在该账号上");

  const { privateKey, publicKey } = generateKeyPairSync("ec", {
    namedCurve: "prime256v1",
  });
  const jwk = publicKey.export({ format: "jwk" }) as { x: string; y: string };
  const credentialId = `${CREDENTIAL_PREFIX}${randomBytes(16).toString("base64url")}`;

  await db.insert(identityWebauthnCredentials).values({
    userId: target.id,
    credentialId,
    publicKey: coseEs256(
      Buffer.from(jwk.x, "base64url"),
      Buffer.from(jwk.y, "base64url"),
    ).toString("base64url"),
    counter: 0,
    transports: ["internal"],
    name: "probe-recovery-key",
    aaguid: null,
    deviceType: "singleDevice",
    backedUp: false,
  });

  const started = await startRecoveryIdentityKeyFor({
    rp: PROBE_RP,
    matchedUserId: target.id,
  });

  ok("有凭据的账号拿得到选项", started.available === true, JSON.stringify(started).slice(0, 120));

  if (!started.available) {
    console.log(`\n${pass} 通过 / ${fail} 失败`);
    process.exit(1);
  }

  issuedChallenges.push(started.challenge);

  const allowed = started.options.allowCredentials ?? [];
  ok(
    "选项里点名了该凭据",
    allowed.some((item) => item.id === credentialId),
    JSON.stringify(allowed.map((item) => item.id)),
  );
  ok("挑战有效期是 300 秒", started.expiresInSeconds === 300, String(started.expiresInSeconds));

  const bound = await db
    .select({ userId: identityWebauthnChallenges.userId })
    .from(identityWebauthnChallenges)
    .where(eq(identityWebauthnChallenges.challenge, started.challenge));

  ok(
    "挑战落库，且绑在定位到的账号上",
    bound.length === 1 && bound[0].userId === target.id,
    JSON.stringify(bound),
  );

  console.log("\n三、断言通过：该账号的凭据验得过");

  const accepted = await finishRecoveryIdentityKey({
    rp: PROBE_RP,
    challenge: started.challenge,
    response: buildAssertion({
      rpId: PROBE_RP.id,
      origin: PROBE_RP.origin,
      challenge: started.challenge,
      credentialId,
      privateKey,
      signCount: 1,
    }) as never,
    expectedUserId: target.id,
  });

  ok("断言通过", accepted.ok === true, JSON.stringify(accepted));

  console.log("\n四、断言证明的不是该账号时，一律拒绝");

  const foreignStart = await startRecoveryIdentityKeyFor({
    rp: PROBE_RP,
    matchedUserId: target.id,
  });

  ok("重新签发了一枚挑战", foreignStart.available === true);

  if (foreignStart.available) {
    issuedChallenges.push(foreignStart.challenge);

    /*
      一次完全合法的断言：凭据是真的、签名是真的、挑战是真的，
      唯一的问题是待证明的账号为 expectedUserId，而凭据的主人并非该账号。
      缺少 finishRecoveryIdentityKey() 里的比较，本组会通过。
    */
    const foreignOwner = await finishRecoveryIdentityKey({
      rp: PROBE_RP,
      challenge: foreignStart.challenge,
      response: buildAssertion({
        rpId: PROBE_RP.id,
        origin: PROBE_RP.origin,
        challenge: foreignStart.challenge,
        credentialId,
        privateKey,
        signCount: 2,
      }) as never,
      expectedUserId:
        other?.id ?? "00000000-0000-4000-8000-000000000000",
    });

    ok("凭据的主人不是待证明的账号：拒绝", foreignOwner.ok === false, JSON.stringify(foreignOwner));
  }

  console.log("\n五、无可断言凭据、断言不真、挑战对不上：都拒绝");

  const nowhere = await startRecoveryIdentityKeyFor({
    rp: PROBE_RP,
    matchedUserId: target.id,
  });

  if (nowhere.available) issuedChallenges.push(nowhere.challenge);

  const noSuchCredential = nowhere.available
    ? await finishRecoveryIdentityKey({
        rp: PROBE_RP,
        challenge: nowhere.challenge,
        response: buildAssertion({
          rpId: PROBE_RP.id,
          origin: PROBE_RP.origin,
          challenge: nowhere.challenge,
          credentialId: `${CREDENTIAL_PREFIX}not-registered`,
          privateKey,
          signCount: 1,
        }) as never,
        expectedUserId: target.id,
      })
    : null;

  ok(
    "未登记过的凭据：拒绝",
    noSuchCredential !== null && noSuchCredential.ok === false,
    JSON.stringify(noSuchCredential),
  );

  const tamperedStart = await startRecoveryIdentityKeyFor({
    rp: PROBE_RP,
    matchedUserId: target.id,
  });

  if (tamperedStart.available) {
    issuedChallenges.push(tamperedStart.challenge);

    const tampered = buildAssertion({
      rpId: PROBE_RP.id,
      origin: PROBE_RP.origin,
      challenge: tamperedStart.challenge,
      credentialId,
      privateKey,
      signCount: 3,
    });

    /* 把签名最后一位改掉：属于「断言不真」最直接的一种。 */
    const bad = Buffer.from(tampered.response.signature, "base64url");
    bad[bad.length - 1] ^= 0xff;
    tampered.response.signature = bad.toString("base64url");

    const rejected = await finishRecoveryIdentityKey({
      rp: PROBE_RP,
      challenge: tamperedStart.challenge,
      response: tampered as unknown as AuthenticationResponseJSON,
      expectedUserId: target.id,
    });

    ok("签名对不上：拒绝", rejected.ok === false, JSON.stringify(rejected));

    /* 同一份签名的挑战值错开一步：挑战比对一条的判据。 */
    const wrongChallenge = await finishRecoveryIdentityKey({
      rp: PROBE_RP,
      challenge: `${tamperedStart.challenge}x`,
      response: buildAssertion({
        rpId: PROBE_RP.id,
        origin: PROBE_RP.origin,
        challenge: tamperedStart.challenge,
        credentialId,
        privateKey,
        signCount: 4,
      }) as never,
      expectedUserId: target.id,
    });

    ok("挑战对不上（未签发 / 已过期）：拒绝", wrongChallenge.ok === false, JSON.stringify(wrongChallenge));
  }

  console.log("\n六、邮箱验证码路径不受影响");

  const code = await createRecoveryCode({
    userId: target.id,
    email: PROBE_EMAIL,
    codeLength: 6,
    ttlSeconds: 600,
  });

  ok("仍能发出验证码", code.ok === true, JSON.stringify(code).slice(0, 120));

  if (code.ok) {
    const checked = await checkRecoveryCode({
      email: PROBE_EMAIL,
      code: code.data.code,
      maxAttempts: 5,
    });

    ok("仍能校验通过", checked.ok === true, JSON.stringify(checked));
  }

  console.log("\n七、策略口径：methods 与站点地址是否配好一致");

  const configured = await isRelyingPartyConfigured();
  const policy = await getPasswordRecoveryPolicy();
  const hasIdentityKey = policy.methods.includes("identity_key");

  ok(
    "methods 里的 identity_key 与 isRelyingPartyConfigured() 一致",
    hasIdentityKey === configured,
    `configured=${configured} methods=${policy.methods.join(",")}`,
  );
  ok("邮箱验证码恒在 methods 里", policy.methods.includes("email_code"));

  await db
    .delete(identityWebauthnCredentials)
    .where(eq(identityWebauthnCredentials.name, "probe-recovery-key"));

  for (const challenge of issuedChallenges) {
    await db
      .delete(identityWebauthnChallenges)
      .where(eq(identityWebauthnChallenges.challenge, challenge));
  }

  await db
    .delete(emailVerifications)
    .where(eq(emailVerifications.email, PROBE_EMAIL));

  const left = await residue();
  ok("残留为 0", left === 0, String(left));

  console.log(`\n${pass} 通过 / ${fail} 失败`);
  process.exit(fail === 0 ? 0 : 1);
}

void main();
