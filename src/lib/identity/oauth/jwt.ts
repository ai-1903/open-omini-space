import "server-only";

import {
  createHash,
  createPrivateKey,
  createPublicKey,
  sign,
  type KeyObject,
} from "node:crypto";

import { ensure, listGenerations, resolve, rotateKey } from "@/lib/keyring";

/*
  ID Token 的签名与公钥。

  ══════════════════════════════════════════════════════════════════════════
  签名钥匙**存在密钥环里**，不从 `SYSTEM_KEY` 派生
  ══════════════════════════════════════════════════════════════════════════
  从前它不是存着的，是**派生**出来的：Ed25519 的私钥恰好就是一个 32 字节种子，
  而 `SYSTEM_KEY` 已经是一切的根 —— 用 HKDF 派生出 32 字节、套上 PKCS#8 的固定
  前缀，就得到一对合法的密钥，于是没有表、没有迁移、没有「密钥文件放哪儿」的问题。

  代价是**签名身份与主密钥绑死**：换一把 `SYSTEM_KEY`，`kid` 就跟着变，
  于是所有接入方（RP）手上的 JWKS 全部作废 —— 那段时间它们的验签一条都过不去，
  而它们并没有做错任何事。

  现在它和「数据」那把一样躺在密钥环里（`keyring_entries` 里 `name = "signing"`
  的那一代，32 字节种子、由密钥环的 KEK 包着）。于是：

    • **换主密钥只重包，签名身份不动** —— RP 不必重新取 JWKS；
    • 签名钥匙可以**独立轮换**（走 JWKS 双钥宽限期，见 `docs/butterfly-lock.md` 第五节）。

  拼 PKCS#8 前缀这一步与从前一模一样 —— Ed25519 的私钥结构就是那样（RFC 8410），
  变的只是「那 32 字节从哪来」。

  ── ⚠️ 整组函数从同步变成了异步 ─────────────────────────────────────────
  读密钥环是**数据库操作**，所以 `privateKey` / `signingKeyId` / `publicJwk` /
  `signJwt` / `signIdToken` **五个全是 async**。这不是风格选择：留下任何一个同步，
  它就必然拿不到钥匙。调用点只有三处 —— JWKS 路由、token 路由、探针。

  ── EdDSA 不是所有客户端都支持（RS256 更通用）──────────────────────────
  站主的产品是自己写的，所以可控；但要接一个老旧的第三方库时，
  这可能是第一个要改的地方。

  ── `kid` 由公钥内容算出来 ─────────────────────────────────────────────
  所以同一把钥匙永远得到同一个 kid，而换钥匙时它自然就变了。只有一个密钥时
  验证方用不用它都对 —— 它是为**双钥宽限期**那一天准备的。
*/

/** 密钥环里签名钥匙的名字。 */
const SIGNING_NAME = "signing";

/**
 * PKCS#8 里 Ed25519 私钥的固定前缀，后面直接跟 32 字节种子。
 * 这是 RFC 8410 规定的结构，不是某种实现细节。
 */
const PKCS8_ED25519_PREFIX = Buffer.from(
  "302e020100300506032b657004220420",
  "hex",
);

/** 种子长度。Ed25519 的私钥就是 32 字节，多一个少一个都拼不出合法的 PKCS#8。 */
const SEED_BYTES = 32;

async function privateKey(): Promise<KeyObject> {
  /*
    ⚠️ **每次都 `ensure` + `resolve`，不把 keyId 或解出来的种子缓存在这个模块里。**

    缓存了的话，签名钥匙轮换之后**新令牌仍然用旧钥匙签** —— 而 JWKS 里新旧并存
    的全部意义就是让新钥匙开始签。症状会是「换了钥匙，但新令牌的 kid 还是旧的」。

    代价是每个令牌多一圈查询。密钥环那边已经把**解出来的材料**缓存在进程内存里
    （`lib/keyring/index.ts` 的 `unlocked`），所以多出来的其实只是一次
    `limit 1` 的「当前是第几代」查询。
  */
  const seed = await resolve(await ensure(SIGNING_NAME));

  if (seed.length !== SEED_BYTES) {
    throw new Error(
      `密钥环里的签名钥匙是 ${seed.length} 字节，应该是 ${SEED_BYTES} 字节。`,
    );
  }

  return createPrivateKey({
    key: Buffer.concat([PKCS8_ED25519_PREFIX, seed]),
    format: "der",
    type: "pkcs8",
  });
}

/**
 * 密钥标识。**由公钥内容算出来**，不是随便起的名字 ——
 * 这样同一个密钥永远得到同一个 kid，而换密钥时它自然就变了。
 *
 * 取公钥的 SHA-256 前 16 个十六进制字符，与 JWKS 的惯例一致。
 */
function keyIdOf(publicKey: KeyObject): string {
  const der = publicKey.export({ format: "der", type: "spki" });
  return createHash("sha256").update(der).digest("hex").slice(0, 16);
}

export async function signingKeyId(): Promise<string> {
  return keyIdOf(createPublicKey(await privateKey()));
}

/**
 * 从一枚**裸种子**算出 kid。**给探针用的。**
 *
 * ⚠️ 存在的理由是一条判据要被验：**「换主密钥只重包，签名身份不动」**。
 * 要验它就得回答「同一枚种子算出来的 kid 是不是同一个」，
 * 而那需要一条**不读数据库**的路径 —— `signingKeyId()` 读的是当前那一行，
 * 证明不了「重包之后还是它」。
 */
export function signingKeyIdOfSeed(seed: Buffer): string {
  if (seed.length !== SEED_BYTES) {
    throw new Error(`种子应当是 ${SEED_BYTES} 字节，收到 ${seed.length}。`);
  }

  return keyIdOf(
    createPublicKey(
      createPrivateKey({
        key: Buffer.concat([PKCS8_ED25519_PREFIX, seed]),
        format: "der",
        type: "pkcs8",
      }),
    ),
  );
}

/**
 * 从密钥环里的**某一把**签名钥匙算一条 JWK。**只含公钥** —— 私钥永远不出这个文件。
 *
 * ⚠️ 它的参数是 `keyId` 而不是「当前那一把」—— 签名钥匙轮换的宽限期里，
 * JWKS 要**同时列出新旧两把**，所以这里必须能针对任意一代算。
 */
async function jwkFromKeyId(keyId: string): Promise<Record<string, unknown>> {
  const seed = await resolve(keyId);

  if (seed.length !== SEED_BYTES) {
    throw new Error(
      `密钥环里的签名钥匙是 ${seed.length} 字节，应该是 ${SEED_BYTES} 字节。`,
    );
  }

  const publicKey = createPublicKey(
    createPrivateKey({
      key: Buffer.concat([PKCS8_ED25519_PREFIX, seed]),
      format: "der",
      type: "pkcs8",
    }),
  );

  /*
    公钥只导一次，`kid` 从**同一个**公钥算 —— 分两次各自导出会得到两条看起来
    一定相等、但没有任何东西保证它们相等的路径。
  */
  return {
    ...publicKey.export({ format: "jwk" }),
    // 这两个字段是 JWKS 要求的，而 Node 导出的 JWK 里没有。
    use: "sig",
    alg: "EdDSA",
    kid: keyIdOf(publicKey),
  };
}

/** 当前那一把的 JWK。别的用途（例如自检）用它。 */
export async function publicJwk(): Promise<Record<string, unknown>> {
  return jwkFromKeyId(await ensure(SIGNING_NAME));
}

/* -------------------------------------------------------------------------- */
/* 签名钥匙轮换（双钥宽限期）                                                    */
/* -------------------------------------------------------------------------- */

/*
  ══════════════════════════════════════════════════════════════════════════
   设计文档 §5.2 的四步，这里一步都不能反
  ══════════════════════════════════════════════════════════════════════════

    1. 生成新签名钥匙 → 公钥**立刻进 JWKS**（此时新旧两把都在）
    2. 用新钥匙签新的 ID Token
    3. **等一个令牌的生命周期**
    4. 才把旧公钥从 JWKS 摘掉

  ⚠️ **反过来的失败模式**：先摘旧公钥、再换签名 —— 中间那一段时间
  **所有正在被验证的令牌都会失败**。而验令牌的是**别人**（各接入方），
  他们不会立刻发现是我们的问题。

  ══════════════════════════════════════════════════════════════════════════
   📌 第 3、4 步**不需要任何新状态** —— `retired_at` 那一列就是时钟
  ══════════════════════════════════════════════════════════════════════════

  轮换时旧的下一代会被标 `retired`，而 `retireEntry` 顺手写下了 `retired_at`
  （库里有一条约束要求这两件事同时成立）。所以「宽限期到点了没有」就是
  问「`retired_at` 距现在多久」。

  ⚠️ 这才是「摘掉」这个动作**不该是手工的**：手工意味着「有人记得」，
  而这个设计里所有「有人记得」的东西都已经变成了「结构上做不到不做」
  （见 `lib/data/project.ts` 的文件头那段判据）。旧公钥多挂一天没有危害，
  忘了摘则是**一把早就该退休的钥匙一直挂着**。
*/

/** 宽限期。设计文档说「1 小时是令牌的生命周期，实留 24 小时更稳」。 */
const SIGNING_GRACE_MS = 24 * 60 * 60 * 1000;

/**
 * 现在**该发布**的那些公钥。
 *
 * 两条同时在里：当前在用的那一把，以及**退役不到 24 小时**的那些。
 *
 * ⚠️ 宽限期的存在只有一个理由：**已经在外面流通的令牌还要验得过去。**
 * 一个接入方手上可能有一个刚签发的、还有 59 分钟才过期的 ID Token，
 * 而它下一次来验的时候必须还能在 JWKS 里找到当初签它的那一把。
 *
 * ⚠️ 超过宽限期的退役钥匙**照样在密钥环里**（`removeGeneration` 才删它）——
 * 这里只是**不再发布**它。两件事分开：「不再发布」是对外的可见性，
 * 「删掉」是不可逆的销毁。前者到点自动做，后者要人明确决定。
 */
export async function publishableSigningJwks(): Promise<Record<string, unknown>[]> {
  const generations = await listGenerations(SIGNING_NAME);

  const publishable = generations.filter((entry) => isPublishable(entry, Date.now()));

  return Promise.all(publishable.map((entry) => jwkFromKeyId(entry.keyId)));
}

/**
 * 这一代该不该发布。**抽成纯函数，是为了让探针能测到它。**
 *
 * ⚠️ 判据的难点全在「退役多久了」这一个判断上，而那件事**不该靠真去轮换一次
 * 才能验** —— 那会污染开发库的密钥环，而且每跑一次探针就多一代。
 * 抽出来之后，探针喂几个构造的时刻就能把三条边界都钉住。
 */
export function isPublishable(
  entry: { active: boolean; retiredAt: Date | null },
  now: number,
): boolean {
  // 当前在用的那一把**永远**在。
  if (entry.active) return true;

  // 从没退役过、却也不是 active —— 那是坏数据，不发布（默认拒绝那一侧）。
  if (entry.retiredAt === null) return false;

  /*
    ⚠️ 边界是**开区间**：正好到点的那一刻就不再发布了。

    选哪一边其实无所谓（差一毫秒），要紧的是**只有一个地方写它** ——
    `publishableSigningJwks` 与探针读的是同一个函数，不会各写一份差一个等号。
  */
  return now - entry.retiredAt.getTime() < SIGNING_GRACE_MS;
}

/**
 * 换一把签名钥匙。**旧的不会立刻消失** —— 它还要在 JWKS 里挂 24 小时。
 *
 * 返回值里带上「换之前是哪一把、换之后是哪一把」，让调用方能把这件事说清楚。
 */
export async function rotateSigningKey(): Promise<{ from: string; to: string }> {
  const before = await ensure(SIGNING_NAME);
  const result = await rotateKey(SIGNING_NAME);

  return { from: before, to: result.to };
}

/** 宽限期还剩多久（毫秒）。给后台那一页显示用；没有退役的那一代时是 `null`。 */
export async function signingKeyGraceRemaining(): Promise<number | null> {
  const generations = await listGenerations(SIGNING_NAME);
  const cutoff = Date.now() - SIGNING_GRACE_MS;

  const inGrace = generations.filter(
    (entry) => entry.retiredAt !== null && entry.retiredAt.getTime() > cutoff,
  );

  if (inGrace.length === 0) return null;

  const oldest = Math.min(...inGrace.map((entry) => entry.retiredAt!.getTime()));

  return oldest + SIGNING_GRACE_MS - Date.now();
}

/* -------------------------------------------------------------------------- */
/* 签发                                                                        */
/* -------------------------------------------------------------------------- */

/** JWT 的头部。`typ` 是 `JWT`（OIDC 的 ID Token 也用这个，不是 `at+jwt`）。 */
const HEADER = { alg: "EdDSA", typ: "JWT" } as const;

function base64url(input: Buffer | string): string {
  return Buffer.from(input).toString("base64url");
}

/**
 * 签一个 JWT。
 *
 * ⚠️ **`JSON.stringify` 之后直接签，不排序字段。** JWT 的签名覆盖的是**字节**，
 * 所以顺序不重要（验证方用的也是收到的字节）。排序反而会引入一处「我们以为
 * 在防什么、其实什么都没防」的代码。
 */
export async function signJwt(
  claims: Record<string, unknown>,
): Promise<string> {
  const header = base64url(JSON.stringify(HEADER));
  const payload = base64url(JSON.stringify(claims));
  const signingInput = `${header}.${payload}`;

  // Ed25519 的签名不需要指定摘要算法 —— 传 null。
  const signature = sign(
    null,
    Buffer.from(signingInput, "utf8"),
    await privateKey(),
  );

  return `${signingInput}.${base64url(signature)}`;
}

export type IdTokenClaims = {
  /** issuer。**必须与实际对外地址一致**，验证方拿它做第一道校验。 */
  iss: string;
  /** 主体。用 `sso_id` —— 与 userinfo / introspect 保持一致。 */
  sub: string;
  /** 受众。**必须是这个 client_id**，否则一个应用能拿给另一个应用签的令牌充数。 */
  aud: string;
  /** 过期时间（秒）。 */
  exp: number;
  /** 签发时间（秒）。 */
  iat: number;
  /** 用户**完成认证**的时刻（秒）。与 `iat` 不同：刷新出来的令牌 iat 很新而 auth_time 不变。 */
  auth_time: number;
  /** 授权请求里带来的 nonce，原样带回 —— 客户端靠它防重放。 */
  nonce?: string;
  name?: string;
  preferred_username?: string;
  picture?: string;
  /** OIDC Core 5.4 的标准 claim。保密那一档不发这个键，见 userinfo 那一侧。 */
  gender?: string;
  website?: string;
  email?: string;
};

export async function signIdToken(claims: IdTokenClaims): Promise<string> {
  /*
    去掉 `undefined` 的字段：`JSON.stringify` 会把它们整个丢掉，但显式过滤让
    「哪些字段会出现」在这段代码里读得出来，而不是要靠读者记得那条规定。
  */
  const payload: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(claims)) {
    if (value !== undefined) payload[key] = value;
  }

  return signJwt(payload);
}
