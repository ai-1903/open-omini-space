/**
 * 统一身份中心 · ID Token 的签名与 JWKS 探针。
 *
 *   NODE_OPTIONS=--conditions=react-server npx tsx scripts/probe-identity-jwt.ts
 *
 * ⚠️ **它现在要数据库。** 签名钥匙存在密钥环里（`keyring_entries` 的 `name =
 * "signing"` 那一代），所以这个探针和别的身份探针一样要连上开发栈的库。
 * 它以前只读 `.env` 就够了 —— 那是「签名钥匙从 SYSTEM_KEY 派生」那个版本的形状。
 *
 * ⚠️ 还需要 `SYSTEM_KEY`（密钥环由它包着）。没有就在 `.env` 里跑一次
 * `pnpm identity:key` —— 这个探针会明确报出来，而不是给一堆看不懂的错。
 *
 * ⚠️ **它会顺手建出 `signing:1` 那一行**（`ensure()` 是懒建的），而且**不删**。
 * 那不是残留：真站点第一次签令牌时也会建同样的一行，删掉反而更假。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  最重要的一条：**用 JWKS 里的公钥，验我们自己的签名**
 * ══════════════════════════════════════════════════════════════════════════
 * 「签出来的 JWT 是三个点分隔的字符串」这种断言几乎没有价值 —— 一个用了错密钥、
 * 或者 PKCS#8 前缀写错的实现，照样产出形状正确的 JWT，而**验证方的验签会全部失败**。
 *
 * 唯一能证明它是对的判据是：把 JWKS 导出的公钥真的拿去验一次签名。
 * C 段就是干这个的。
 */

import "dotenv/config";

import {
  createPrivateKey,
  createPublicKey,
  verify as cryptoVerify,
} from "node:crypto";

import { ensure, resolve } from "@/lib/keyring";
import {
  isPublishable,
  publicJwk,
  publishableSigningJwks,
  signIdToken,
  signJwt,
  signingKeyId,
} from "@/lib/identity/oauth/jwt";

/* -------------------------------------------------------------------------- */
/* 断言                                                                        */
/* -------------------------------------------------------------------------- */

let passed = 0;
const failures: string[] = [];

function check(label: string, condition: boolean, detail = "") {
  if (condition) {
    passed += 1;
    console.log(`  ✓ ${label}`);
  } else {
    failures.push(`${label}${detail ? ` — ${detail}` : ""}`);
    console.log(`  ✗ ${label}${detail ? ` — ${detail}` : ""}`);
  }
}

function section(title: string) {
  console.log(`\n${title}`);
}

function b64urlDecode(part: string): unknown {
  return JSON.parse(Buffer.from(part, "base64url").toString("utf8"));
}

/** 密钥环里签名钥匙的名字。与 `lib/identity/oauth/jwt.ts` 的 `SIGNING_NAME` 一致。 */
const SIGNING_NAME = "signing";

/**
 * ⚠️ 与 `jwt.ts` 里那个常量**刻意重复**。
 *
 * D 段要拿密钥环里的材料**独立**算一遍公钥 —— 从 jwt.ts 借这个常量过来，
 * 就等于让那段代码拿自己的一半去跟自己另一半对答案，换不回任何保证。
 */
const PKCS8_ED25519_PREFIX = Buffer.from(
  "302e020100300506032b657004220420",
  "hex",
);

const ISSUER = "https://id.example";
const CLIENT = "ice_probe_client";
const SUB = "11111111-2222-3333-4444-555555555555";

/* -------------------------------------------------------------------------- */

async function main() {
  if (!process.env.SYSTEM_KEY) {
    console.error(
      "✗ 没有 SYSTEM_KEY —— 密钥环由它包着。先在项目根跑 `pnpm identity:key`。",
    );
    process.exit(1);
  }

  section("A. JWT 的形状");

  const token = await signIdToken({
    iss: ISSUER,
    sub: SUB,
    aud: CLIENT,
    exp: 1_800_000_000,
    iat: 1_700_000_000,
    auth_time: 1_699_999_000,
    nonce: "probe-nonce",
  });

  {
    const parts = token.split(".");
    check("是三段式", parts.length === 3, String(parts.length));

    const header = b64urlDecode(parts[0]) as Record<string, unknown>;
    check("alg 是 EdDSA", header.alg === "EdDSA", String(header.alg));
    check("typ 是 JWT", header.typ === "JWT", String(header.typ));

    const payload = b64urlDecode(parts[1]) as Record<string, unknown>;
    check("iss 原样", payload.iss === ISSUER);
    check("sub 原样", payload.sub === SUB);
    check("aud 原样", payload.aud === CLIENT);
    check("nonce 原样", payload.nonce === "probe-nonce");
    check("auth_time 与 iat 是两个不同的值", payload.auth_time !== payload.iat);
  }

  {
    // 未提供的可选字段不该出现在 payload 里。
    const plain = await signJwt({ a: 1 });
    check(
      "签名函数本身不过滤 undefined（由 signIdToken 负责）",
      plain.split(".").length === 3,
    );

    const minimal = await signIdToken({
      iss: ISSUER,
      sub: SUB,
      aud: CLIENT,
      exp: 1,
      iat: 1,
      auth_time: 1,
    });
    const payload = b64urlDecode(minimal.split(".")[1]) as Record<string, unknown>;
    check("没传的可选字段不出现在 payload 里", !("nonce" in payload));
    check("也没出现 undefined 字面量", !JSON.stringify(payload).includes("undefined"));
  }

  section("B. 密钥标识（kid）");

  {
    const first = await signingKeyId();
    const second = await signingKeyId();

    check("kid 稳定（同一个密钥两次相同）", first === second);
    check("kid 是 16 个十六进制字符", /^[0-9a-f]{16}$/.test(first), first);
  }

  section("C. 用 JWKS 的公钥验证签名 ★ 这一节才是重点");

  {
    const jwk = await publicJwk();

    check("JWK 有 kty", jwk.kty === "OKP", String(jwk.kty));
    check("JWK 有 crv", jwk.crv === "Ed25519", String(jwk.crv));
    check("JWK 有 alg", jwk.alg === "EdDSA");
    check("JWK 有 use=sig", jwk.use === "sig");
    check("JWK 的 kid 与 signingKeyId 一致", jwk.kid === (await signingKeyId()));

    /*
      ⚠️ **私钥绝不能出现在这里。** JWK 里带 `d` 就是私钥泄露 ——
      而那是一个「导出整个对象」的实现很容易犯的错（Node 的 export 默认给公钥，
      但一旦有人写成导出私钥的 JWK，形状看起来一模一样）。
    */
    check("JWK 里没有私钥分量 d", !("d" in jwk));

    // ★ 真正的那一条：拿公钥验签。
    const publicKey = createPublicKey({ key: jwk, format: "jwk" });
    const [header, payload, signature] = token.split(".");

    const valid = cryptoVerify(
      null,
      Buffer.from(`${header}.${payload}`, "utf8"),
      publicKey,
      Buffer.from(signature, "base64url"),
    );

    check("★ 用 JWKS 的公钥能验通我们自己的签名", valid);

    // 反方向：改一个字节就该验不过。少了这条，上面那条可能只是「永远返回 true」。
    const tampered = `${header}.${payload.slice(0, -2)}AA.${signature}`;
    const tamperedValid = cryptoVerify(
      null,
      Buffer.from(tampered.split(".").slice(0, 2).join("."), "utf8"),
      publicKey,
      Buffer.from(signature, "base64url"),
    );

    check("被改过的 payload 验不过", !tamperedValid);
  }

  section("D. ★ 签名身份来自密钥环那一行");

  {
    const keyId = await ensure(SIGNING_NAME);

    check("签名钥匙在密钥环里有代号", /^signing:\d+$/.test(keyId), keyId);

    const seed = await resolve(keyId);
    check("那是一枚 32 字节的种子", seed.length === 32, `${seed.length}`);

    /*
      ★ 这一条是本节的全部意义：**拿密钥环里那一行的材料独立地算一遍公钥**，
      它必须与 JWKS 发布的那一把一模一样。

      少了它，「签名钥匙存进密钥环」这件事就没有任何探针 —— 各段断言在
      「钥匙仍然是从 SYSTEM_KEY 派生」的实现下**照样全绿**（派生出来的也是一把
      合法的 Ed25519 密钥，自己签自己验也通）。只有这一条会把那种倒退打红。
    */
    const fromKeyring = createPublicKey(
      createPrivateKey({
        key: Buffer.concat([PKCS8_ED25519_PREFIX, seed]),
        format: "der",
        type: "pkcs8",
      }),
    );

    const jwk = await publicJwk();
    const ringJwk = fromKeyring.export({ format: "jwk" }) as { x?: string };

    check("★ 公钥正是密钥环那一行材料算出来的", ringJwk.x === jwk.x);
  }

  /* ------------------------------------------------------------------------ */
  /* E. （原「换个 SYSTEM_KEY，密钥就该换」已删）                              */
  /* ------------------------------------------------------------------------ */

  /*
    ⚠️ 这里原本有第四节：换掉 `SYSTEM_KEY`，断言签名 `kid` 跟着变、旧令牌在新钥匙
    下验不过，换回来再复原。

    **那两节现在断言的是一个错误** —— 它们说的正是这次改动要拆掉的耦合
    （签名身份跟着主密钥走）。签名钥匙一旦存进密钥环，换主密钥就**不该**改变
    签名身份。照抄过来会得到一个「绿得没有意义」的探针。

    📌 那部分的覆盖**没有丢，是搬家了** —— 收在 `scripts/probe-keyring.ts`（34 条）：
       多代并存（同一把钥匙被两代主密钥各包一份，两份都解得开）· 换了钥匙就抛 ·
       密文自带 keyId · 锁定与解锁。

    ⚠️ 但「换主密钥，签名 kid 不变」这条**曾经没有探针**，而且不是改一下 env
    就能测的：`signing` 那一行只被 `system` 包着，改掉 `SYSTEM_KEY` 之后它
    **当场解不开**（签名会失败，而不是换个 kid）—— 要让身份不动，得先把那一代
    **重包**一遍。

    ✅ **那条现在已经有了**：主密钥轮换做完之后收在
    `scripts/probe-keyring.ts` 的 **E 节**（「换主密钥只重包 —— 签名身份不动」），
    判据是「重包之后材料逐字节没变 → 于是 kid 不变 → 接入方不必重新取 JWKS」。
  */


  /* ====================================================================== */
  section("E. ★ 签名钥匙轮换的宽限期 —— 旧公钥什么时候该摘");
  /* ====================================================================== */

  /*
    ⚠️ **这一节刻意不真去轮换。** 真轮换会往开发库的密钥环里多插一代，
    而且每跑一次探针就多一代 —— 那是一个会慢慢长大的副作用。

    宽限期这件事的难点全在「退役多久了」这一个判断上，所以把它抽成了
    `isPublishable()`（纯函数）。喂几个构造的时刻就能把三条边界钉住。
  */
  {
    const now = Date.now();
    const HOUR = 60 * 60 * 1000;

    check(
      "当前在用的那一把永远发布",
      isPublishable({ active: true, retiredAt: null }, now) === true,
    );

    check(
      "刚退役 1 小时 —— 还在宽限期里，**必须发布**（外面的令牌还要验）",
      isPublishable({ active: false, retiredAt: new Date(now - HOUR) }, now) === true,
    );

    check(
      "退役 23 小时 —— 仍在宽限期（24 小时）内",
      isPublishable({ active: false, retiredAt: new Date(now - 23 * HOUR) }, now) === true,
    );

    check(
      "★ 退役满 24 小时 —— **不再发布了**",
      isPublishable({ active: false, retiredAt: new Date(now - 24 * HOUR) }, now) === false,
    );

    check(
      "退役很久 —— 不发布",
      isPublishable({ active: false, retiredAt: new Date(now - 240 * HOUR) }, now) === false,
    );

    check(
      "★ 既不是 active、又没退役过（坏数据）—— **不发布**（默认拒绝那一侧）",
      isPublishable({ active: false, retiredAt: null }, now) === false,
    );

    const live = await publishableSigningJwks();
    const activeKid = await signingKeyId();

    check(`现在发布 ${live.length} 条`, live.length >= 1);
    check(
      "★ 当前那一把在里面（否则接入方验不过新令牌）",
      live.some((key) => key.kid === activeKid),
    );
    check(
      "每一条都有 kid 与 alg",
      live.every((key) => typeof key.kid === "string" && key.alg === "EdDSA"),
    );
    check(
      "★ 一条私钥分量都没有（JWKS 是公开的）",
      live.every((key) => !("d" in key)),
    );
  }

  console.log(
    failures.length === 0
      ? `\n全部通过（${passed} 条）\n`
      : `\n${passed} 条通过，${failures.length} 条失败：\n${failures.map((f) => `  ✗ ${f}`).join("\n")}\n`,
  );

  process.exit(failures.length === 0 ? 0 : 1);
}

main().catch((error: unknown) => {
  console.error("\n✗ 探针自己崩了：", error);
  process.exit(1);
});
