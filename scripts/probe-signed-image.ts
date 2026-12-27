/**
 * 相册临时链接的探针：签发、验证、越界、过期、以及那个「同一小时同一条」的性质。
 *
 * 运行：
 *
 *   NODE_OPTIONS=--conditions=react-server npx tsx scripts/probe-signed-image.ts
 *
 * ── 它会写库，但**不清场** ──────────────────────────────────────────────
 * `ensure("image-url")` 会往密钥环里建第一代钥匙 —— 那正是站点第一次签发图片地址时
 * 会做的事，所以**留它是对的**：删掉只会让下一次签发又建一把新的，而在途的链接
 * 全部失效。
 *
 * 除此之外它不写任何东西：不造媒体、不写照片行。
 *
 * ── 它验的是「结论」，不是「跑通了」──────────────────────────────────────
 * 最要紧的三条：
 *
 *   - **同一小时内两次签发得到同一条 token**。这是「按小时取整」那一行的意义，
 *     而它一旦坏掉，症状是「相册每次进来都重新下载整页的图」—— 功能全对，就是慢，
 *     而且慢的原因藏在一个看起来只是「更安全」的实现里。
 *   - **改一个字节就验不过**，而且**不能把一条合法 token 改成指向别的图**。
 *   - **不该签的键签不出来**：签名是「我们签过这个键」的证明，签发侧一旦不设边界，
 *     一个走对路径的调用就能把任意文件包成合法链接。
 */
import "dotenv/config";

import { eq } from "drizzle-orm";

import { closeDb } from "@/lib/db/client";
import { db } from "@/lib/db";
import { keyringEntries } from "@/lib/db/schema";
import {
  SIGNED_IMAGE_PREFIX,
  expiryFor,
  signImageToken,
  signImageUrl,
  signPhotoImages,
  verifyImageToken,
} from "@/lib/services/signed-image";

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

/* -------------------------------------------------------------------------- */
/* 夹具                                                                        */
/* -------------------------------------------------------------------------- */

/** 一个像样的相册派生图键。用固定的 uuid，不落盘、不查库 —— 签名只看字符串。 */
const PHOTO_KEY =
  "gallery/24141cfd-72af-428e-8953-46271ad66e3f/5e4bf558fc3829c7fe5addc858552146.webp";

/** 相册的原图。 */
const ALBUM_KEY = "album/08d1a81671da3cd7a4c39590bd04e081.jpg";

/** 一小时的毫秒数，用来构造「另一个小时」。 */
const HOUR = 60 * 60 * 1000;

async function main() {
  /* ================================================================== */
  section("A. 签发与验证的往返");

  const now = Date.now();
  const expiresAt = expiryFor(now);

  const token = await signImageToken(PHOTO_KEY, expiresAt);
  const verified = await verifyImageToken(token, now);

  check(
    "签出来的 token 验得过，键与过期时刻都对得上",
    verified.ok &&
      verified.key === PHOTO_KEY &&
      verified.expiresAt === expiresAt,
    verified.ok ? verified.key : verified.reason,
  );

  check(
    "★ 键逐字节相同（`/`、`.`、`-` 一个不少）",
    verified.ok && verified.key === PHOTO_KEY,
  );

  check(
    "token 是 base64url —— 看起来就是一串随机字符",
    /^[A-Za-z0-9_-]+$/.test(token) && !token.includes("/"),
    token.slice(0, 40),
  );

  check(
    "生成出来的是 /ice-img/ 下的地址",
    (await signImageUrl(`/uploads/${PHOTO_KEY}`, expiresAt)).startsWith(
      `${SIGNED_IMAGE_PREFIX}/`,
    ),
  );

  const albumToken = await signImageToken(ALBUM_KEY, expiresAt);
  const albumVerified = await verifyImageToken(albumToken, now);
  check(
    "`album/` 前缀（相册的原图）同样在白名单里",
    albumVerified.ok && albumVerified.key === ALBUM_KEY,
  );

  /* ================================================================== */
  section("B. ★ 同一小时同一条：缓存能不能命中的那一条");

  /*
    ══════════════════════════════════════════════════════════════════════
      这是这个模块里最要紧的一个性质，而它坏掉时**功能全对、只是慢**
    ══════════════════════════════════════════════════════════════════════
    每次刷新页面生成一条新地址的话，浏览器缓存全部失效 —— 相册一页几十张图每次
    进来都重新下载一遍。那不是「稍慢一点」，那是把虚拟化与懒加载的意义抹掉。

    所以这里验的不是「过期时间算得对」，而是「**同一个小时内算出来的必须是同一个
    值**」。它在实现上只是 `Math.floor(now / HOUR)` 那一下，但少了那一下没有任何
    断言会失败、没有任何页面会报错。
  */
  const t1 = new Date("2026-09-13T10:00:01+08:00").getTime();
  const t2 = new Date("2026-09-13T10:59:59+08:00").getTime();
  const t3 = new Date("2026-09-13T11:00:01+08:00").getTime();

  check("同一小时内的两个时刻 → 同一个过期时间", expiryFor(t1) === expiryFor(t2));
  check(
    "跨过整点 → 换一个过期时间",
    expiryFor(t1) !== expiryFor(t3),
    `${expiryFor(t1)} vs ${expiryFor(t3)}`,
  );
  check(
    "★ 因此同一个小时里签两次，拿到的是同一条 token",
    (await signImageToken(PHOTO_KEY, expiryFor(t1))) ===
      (await signImageToken(PHOTO_KEY, expiryFor(t2))),
  );
  check(
    "相隔一个小时签的则是两条（会各自缓存）",
    (await signImageToken(PHOTO_KEY, expiryFor(t1))) !==
      (await signImageToken(PHOTO_KEY, expiryFor(t3))),
  );

  check(
    "过期时刻正好是整点（对齐的颗粒度是小时）",
    expiryFor(t1) % HOUR === 0,
    String(expiryFor(t1) % HOUR),
  );

  const ttlHours = (expiryFor(t1) - t1) / HOUR;
  check(
    "有效期落在 71–72 小时之间（对齐让它最多少一个小时）",
    ttlHours > 71 && ttlHours <= 72,
    `${ttlHours.toFixed(2)} 小时`,
  );

  /* ================================================================== */
  section("C. 篡改：签名的全部意义");

  /*
    ⚠️ **改签名要改在字节上，不能改在 base64 字符串的最后一个字符上。**

    原先这里写的是 `${token.slice(0, -1)}${末位换成 A 或 B}`。它**靠不住** ——
    而且靠不住的方式很坏：探针偶尔报「竟然通过了」，看起来像签名校验被绕过。

    签名是 32 字节的 HMAC-SHA256，base64url 出来是 **43 个字符**。43 × 6 = 258 位，
    而真正有内容的只有 256 位 —— **最后一个字符只有最高 2 位是有效位，剩下 4 位在
    解码时被丢掉**。而 `A`(000000) / `B`(000001) / `C`(000010) / `D`(000011) 这四个
    字符的高 2 位都是 00，互相替换解出来是**同一串字节**，签名自然照样对。

    末位落在 A–D 的概率是 4/64 = 1/16 —— 所以它十几轮里必然红一次，而且红的时机
    看起来毫无规律。**判据：篡改必须在解码后的字节上做，改完再编回去。**

    顺带说明：这不是产品代码的漏洞。两种写法编码的是**同一个签名**（同一个密钥、
    同一段负载），谁都不需要知道密钥就能写出后者 —— 那是编码不唯一，不是伪造。
    真正要守的是下面那两条：改负载、以及没密钥自己造签名。
  */
  const parts0 = Buffer.from(token, "base64url").toString("utf8").split("\n");
  const sigBytes = Buffer.from(parts0[2] ?? "", "base64url");
  sigBytes[0] ^= 0x01;
  const tampered = Buffer.from(
    `${parts0[0]}\n${parts0[1]}\n${sigBytes.toString("base64url")}`,
    "utf8",
  ).toString("base64url");

  check(
    "★ 改动一个字节 → 验不过（判为签名不对）",
    !(await verifyImageToken(tampered, now)).ok,
  );

  /*
    ★ 把一条**合法** token 改成指向别的图。

    这是这个设计最需要守住的一条：token 里的键是明文的（base64 可解），所以
    「能读出来」和「能改成别的」必须分开 —— 后者会让任何人把一条自己拿到的链接
    改成指向站点上任意一张相册照片。
  */
  const forgedPayload = Buffer.from(
    `gallery/24141cfd-72af-428e-8953-46271ad66e3f/别的文件.webp\n${expiresAt}\n${"x".repeat(43)}`,
    "utf8",
  ).toString("base64url");
  check(
    "★ 把 token 指向别的文件 → 验不过",
    !(await verifyImageToken(forgedPayload, now)).ok,
  );

  /* 自己编一个键 + 自己编一个签名 —— 没有密钥，编不出对的。 */
  const invented = Buffer.from(
    `${ALBUM_KEY}\n${expiresAt}\n${"A".repeat(43)}`,
    "utf8",
  ).toString("base64url");
  check(
    "★ 自己拼一个键与签名 → 验不过（拿不到密钥就伪造不出来）",
    !(await verifyImageToken(invented, now)).ok,
  );

  check("空串 → malformed", !(await verifyImageToken("", now)).ok);
  check("乱码 → malformed", !(await verifyImageToken("这不是 token", now)).ok);
  check(
    "段数不对 → malformed",
    !(await verifyImageToken(Buffer.from("a\nb").toString("base64url"), now)).ok,
  );
  check(
    "过期时间不是数字 → malformed",
    !(
      await verifyImageToken(
        Buffer.from(`${ALBUM_KEY}\n稍后\nabc`).toString("base64url"),
        now,
      )
    ).ok,
  );

  /* ================================================================== */
  section("D. 过期");

  const past = now - 1000;
  const expiredToken = await signImageToken(PHOTO_KEY, past);
  const expired = await verifyImageToken(expiredToken, now);

  check(
    "★ 过期判得出来，而且**与签名不对是两种结论**",
    !expired.ok && expired.reason === "expired",
    expired.ok ? "竟然通过了" : expired.reason,
  );

  check(
    "过期的 token 在它自己那一刻仍然有效（过期是按时刻判的，不是按签发时间）",
    (await verifyImageToken(expiredToken, past - 1)).ok,
  );

  /*
    ⚠️ 两种失败必须**给得出不同的结论**：前者（签名不对）换一条地址也没用，后者
    （过期）换一条就好。合成一个「验不过」的话，`/ice-img` 那边就没法把 410 与 404
    分开 —— 而前端只能靠那个区别决定「静默换链接」还是「别重试了」。
  */
  const tamperedResult = await verifyImageToken(tampered, now);
  check(
    "签名不对与过期分得开（前者 bad-signature，后者 expired）",
    !tamperedResult.ok && tamperedResult.reason === "bad-signature",
    tamperedResult.ok ? "竟然通过了" : tamperedResult.reason,
  );

  /* ================================================================== */
  section("E. ★ 不管原图在哪个目录，照片的四个地址都要被签");

  /*
    ══════════════════════════════════════════════════════════════════════
      这一段是一次真实故障的回归，别再把它改成「越界检查」
    ══════════════════════════════════════════════════════════════════════
    最初的版本按**存储目录**划白名单（只签 `gallery/` 与 `album/`）。那是错的：
    一张照片的**原图**在哪个目录，取决于**它当初是怎么上传的** —— 从站点资源那边
    传上来、后来被收进相册的图，原图就落在 `site/` 下。而三档派生图永远是
    `gallery/<mediaId>/`。

    后果是同一张照片**派生图走了 /ice-img、原图还是裸地址**，而灯箱点开后加载的
    正是原图。站主 2026-09-13 在正式栈上撞见的 `/uploads/site/….jpg` 就是这个 ——
    而它确实是一张相册里的照片（媒体分类 `album`）。

    📌 所以判据不该从 URL 的形状去猜「是不是照片」—— 那件事只有调用方知道。
    这里守住的是：**只要调用方说了「这是照片的地址」，四个地址就都要签。**
  */
  const siteHostedOriginal = "/uploads/site/9c571c0fc3d7a261f40bb8185582fa50.jpg";

  check(
    "★ 原图落在 `site/` 目录下也照样签（那次故障的正题）",
    (await signImageUrl(siteHostedOriginal, expiresAt)).startsWith(
      `${SIGNED_IMAGE_PREFIX}/`,
    ),
    await signImageUrl(siteHostedOriginal, expiresAt),
  );

  const anyDirToken = await signImageToken(
    "site/9c571c0fc3d7a261f40bb8185582fa50.jpg",
    expiresAt,
  );
  const anyDirVerified = await verifyImageToken(anyDirToken, now);
  check(
    "★ 验证侧也认它 —— 两个方向的判据必须一致",
    anyDirVerified.ok && anyDirVerified.key === "site/9c571c0fc3d7a261f40bb8185582fa50.jpg",
  );

  check(
    "`gallery/` 与 `album/` 这两个老目录当然还是签的",
    [PHOTO_KEY, ALBUM_KEY].every(async (key) =>
      (await signImageToken(key, expiresAt)).length > 0,
    ),
  );

  /*
    ⚠️ 仍然守着的边界（那条没变，也不该撤）：

      · **不是我们存储下的地址一律不签** —— 外链签了没有任何意义（它的有效期不由
        我们决定），而跟着仓库发的静态资源根本不在存储目录里。
      · **带 `../` 的键进不来** —— 那由 `keyFromUrl` 的 `isSafeKey` 挡，这一层不是
        「权限」，是「别把路径拼出存储根」。
  */
  check(
    "外链原样返回",
    (await signImageUrl("https://example.com/a.jpg", expiresAt)) ===
      "https://example.com/a.jpg",
  );
  check(
    "跟着仓库发的静态资源原样返回",
    (await signImageUrl("/images/hero.jpg", expiresAt)) === "/images/hero.jpg",
  );
  check(
    "认不出形状的字符串原样返回",
    (await signImageUrl("随便什么", expiresAt)) === "随便什么",
  );
  check(
    "★ 带 ../ 的地址进不来（`keyFromUrl` 的 isSafeKey 挡的）",
    (await signImageUrl("/uploads/../../etc/passwd", expiresAt)) ===
      "/uploads/../../etc/passwd",
  );

  section("F. 一组照片：三档地址共用一个过期时刻");

  const photos = [
    {
      id: "11111111-1111-1111-1111-111111111111",
      title: "甲",
      url: `/uploads/${ALBUM_KEY}`,
      mediumUrl: `/uploads/${PHOTO_KEY}`,
      thumbUrl: `/uploads/gallery/aaaa/bbbb.webp`,
      thumbhash: "AQcYCAgIeHh4d3d3d3h4iIiI",
    },
    {
      id: "22222222-2222-2222-2222-222222222222",
      title: "乙",
      url: `/uploads/album/11111111111111111111111111111111.jpg`,
      mediumUrl: `/uploads/gallery/bbbb/cccc.webp`,
      thumbUrl: `/uploads/gallery/bbbb/dddd.webp`,
      thumbhash: null,
    },
  ];

  const signed = await signPhotoImages(photos, now);

  check("返回的照片数没变", signed.length === photos.length);
  check(
    "标题等其它字段原样带过去",
    signed[0]?.title === "甲" && signed[1]?.title === "乙",
  );
  check(
    "三档地址都换成了 /ice-img/",
    signed[0] !== undefined &&
      [signed[0].url, signed[0].mediumUrl, signed[0].thumbUrl].every((url) =>
        url.startsWith(`${SIGNED_IMAGE_PREFIX}/`),
      ),
  );
  check(
    "★ 占位哈希原样带过去，没有被当成地址去签",
    signed[0]?.thumbhash === photos[0]?.thumbhash &&
      signed[1]?.thumbhash === null,
  );

  /*
    ★ 三档的过期时刻必须**一模一样**。

    逐张签发的话，同一张照片的原图与缩略图会落在不同的时间桶里 —— 于是出现
    「缩略图还有效、原图已经过期」，而那个半失效状态在界面上是「点开之后一直在转圈」，
    原因极难看出来。
  */
  const expiries = await Promise.all(
    [signed[0]!.url, signed[0]!.mediumUrl, signed[0]!.thumbUrl].map(
      async (url) => {
        const result = await verifyImageToken(url.slice(`${SIGNED_IMAGE_PREFIX}/`.length), now);
        return result.ok ? result.expiresAt : -1;
      },
    ),
  );
  check(
    "★ 同一张照片的三档地址共用一个过期时刻",
    new Set(expiries).size === 1 && expiries[0] !== -1,
    expiries.join(", "),
  );

  /*
    不同的照片之间也是同一个时刻（一次调用一个 `expiresAt`）—— 这同样是缓存友好度
    的一部分，但不是正确性要求，所以单独一条。
  */
  const secondExpiry = await verifyImageToken(
    signed[1]!.thumbUrl.slice(`${SIGNED_IMAGE_PREFIX}/`.length),
    now,
  );
  check(
    "同一次调用的所有照片也是同一个时刻",
    secondExpiry.ok && secondExpiry.expiresAt === expiries[0],
  );

  /* ================================================================== */
  section("G. 钥匙：在密钥环里，且与别的那几把分开");

  const entries = await db
    .select({
      name: keyringEntries.name,
      keyId: keyringEntries.keyId,
      generation: keyringEntries.generation,
      wrapKind: keyringEntries.wrapKind,
    })
    .from(keyringEntries)
    .where(eq(keyringEntries.name, "image-url"));

  check(
    "★ 钥匙建在密钥环里（不是从别处现推出来的）",
    entries.length >= 1,
    `找到 ${entries.length} 行`,
  );
  check(
    "第一代的 keyId 是 image-url:1",
    entries.some((row) => row.keyId === "image-url:1"),
  );
  check(
    "它是 system 托管的 —— 服务端随时解得到，不需要人工解锁",
    entries.every((row) => row.wrapKind === "system"),
    entries.map((row) => row.wrapKind).join(", "),
  );

  /*
    ⚠️ 与身份中心那把**必须分开**：那把签的是 ID Token，公钥要发给接入方、要走 JWKS
    双钥宽限期独立轮换。合并的话，图片链接的寿命就被绑在一个对外承诺的时间表上。
  */
  const signingEntries = await db
    .select({ keyId: keyringEntries.keyId })
    .from(keyringEntries)
    .where(eq(keyringEntries.name, "signing"));

  check(
    "★ 与身份中心的 `signing` 是两把不同的钥匙",
    entries.every(
      (row) => !signingEntries.some((other) => other.keyId === row.keyId),
    ),
    `image-url: ${entries.map((row) => row.keyId).join(",")} / signing: ${signingEntries.map((row) => row.keyId).join(",") || "（本站还没建过）"}`,
  );

  console.log(`\n=== 临时链接探针：${passed} 条通过，${failures.length} 条失败 ===`);
  if (failures.length > 0) {
    for (const failure of failures) console.log(`  ✗ ${failure}`);
    process.exitCode = 1;
  }
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await closeDb();
  });
