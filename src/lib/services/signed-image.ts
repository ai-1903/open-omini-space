import "server-only";

import { createHmac, timingSafeEqual } from "node:crypto";

import { ensure, resolve } from "@/lib/keyring";
import { resolvePublicMediaUrls } from "@/lib/services/media";
import { keyFromUrl } from "@/lib/services/storage";

/**
 * 相册图片的**临时链接**：签发与验证。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它解决的是「链接被顺手抄走」，不是「图拿不到」
 * ══════════════════════════════════════════════════════════════════════════
 * 站主 2026-09-13 定的口径：**只有相册**（`/gallery` 与首页那块）走这条路。
 * 文章、瞬息、评论里的图保持永久地址 —— 那些是要被搜索引擎索引的，给它们上
 * 时效等于把 SEO 关掉。
 *
 * ⚠️ 因此这里的能力边界要写清楚，免得后面的人高估它：
 *
 *   它挡得住：链接被抄走之后**过期即失效**；爬虫与索引站把地址存下来。
 *   它挡不住：截图、录屏；以及**在有效期内**把链接分享出去。
 *
 * 它**不是访问控制** —— 任何人打开相册页都能拿到一个当前可用的链接。真正让它成为
 * 一条完整保护链的，是「文件进 S3/R2 的私有桶、唯一入口就是这个短命链接」那一步。
 * 在那之前文件本身仍是公开可读的，这个模块的作用是**提高链接被留存的成本**。
 *
 * ── 无状态：不写库、不需要清理任务 ──────────────────────────────────────
 * token 自己带着「指向哪个文件、什么时候过期」，服务端用签名认它。所以：
 *
 *   · **不查照片、不查映射表** —— 相册一页几十张图、每张四档地址，那是几百次查询；
 *   · 没有「过期行要清理」这件事，也没有「表被清空 = 全站图裂」这种故障；
 *   · 验证只花一次 HMAC。
 *
 * 代价是**签发之后无法提前撤销**。在这里这不构成问题：有效期本来就短，而且它
 * 也不是访问控制。真要提前撤销的那天（比如某张图必须立刻下架），正确的做法是
 * 删掉那条媒体、让它指向的文件消失 —— 那比维护一张吊销名单直接得多。
 *
 * ── 与 S3/R2 的接法（预留）──────────────────────────────────────────────
 * token 里带的是**存储键**（`gallery/<mediaId>/xxx.webp`），不是某一种 URL 形状。
 * 换成对象存储时，这个模块一个字都不用改：`/ice-img/<token>` 验签之后，把「读本地
 * 文件」换成「302 到对象的预签名地址」或「把对象流代理回来」即可。
 * 换句话说，**这里的 token 就是将来那个预签名 URL 的位置**。
 */

/**
 * 密钥环里这把钥匙的名字。
 *
 * ⚠️ 与 `lib/identity/oauth/jwt.ts` 用的 `signing` **是两把不同的钥匙**，别合并：
 * 那把签的是 ID Token，它的公钥要发给接入方、要能独立轮换（走 JWKS 双钥宽限期）。
 * 这把签的是图片地址，只在本站内部用，轮换它最坏的后果是「刷新一下重新签发」。
 * 合并的话，图片链接的寿命就被绑在了一个对外承诺的时间表上。
 */
const KEYRING_NAME = "image-url";

/**
 * 有效期（小时）。站主给的区间是 24–72，取长的那一端。
 */
const TTL_HOURS = 72;

/**
 * ⚠️⚠️ 过期时间按这个粒度**取整**。这是这个模块里最要紧的一行。
 *
 * ── 不取整会怎样 ────────────────────────────────────────────────────────
 * 「每次请求都生成一个新随机链接」听起来更安全，实际后果是**浏览器缓存全部失效**：
 * 每条地址都是新的，于是相册一页几十张图**每次进来都重新下载一遍**。图是几百 KB 到
 * 几 MB，那不是「稍慢一点」，那是把整个虚拟化与懒加载的意义抹掉。
 *
 * ── 取整之后 ────────────────────────────────────────────────────────────
 * 同一个小时内刷新，拿到的是**同一个** token —— 缓存命中。而过期仍然落在 72 小时
 * 这个量级上（实际有效期在 71–72 小时之间浮动，因为起点被对齐到了整点）。
 *
 * 一小时是「缓存命中率」与「实际有效期」之间的取舍点：再细（比如 5 分钟）会让缓存
 * 频繁失效，再粗（比如 24 小时）会让有效期的浮动变得可观。
 */
const BUCKET_MS = 60 * 60 * 1000;

/* -------------------------------------------------------------------------- */
/* 钥匙                                                                        */
/* -------------------------------------------------------------------------- */

/**
 * 这一代钥匙的 `keyId`。
 *
 * ⚠️ 缓存它是为了**省掉每一次都去查一遍「当前是哪一代」**。`ensure()` 要读一次库
 * （`findActiveEntry`），而 `/ice-img/<token>` 每张图都会被访问一次 —— 相册一页就是
 * 几百次查询。缓存之后每份模块实例只查一次。
 *
 * ⚠️ 失败时**必须把它清掉再抛**，否则一个偶发的数据库抖动会被缓存成一个 rejected
 * promise，从那一刻起所有图片地址都签不出来，而且连原因都还是几分钟前那一次。
 *
 * 📌 模块作用域在这里够用（不像 `lib/keyring` 那份解锁状态要挂 `globalThis`）：
 * dev 下 Next 给每个路由入口一份模块实例，于是每份各自 `ensure` 一次 —— 而 `ensure`
 * 本来就是幂等的（并发安全靠唯一索引），多问几次没有后果。
 */
let keyIdPromise: Promise<string> | null = null;

async function signatureKey(): Promise<Buffer> {
  keyIdPromise ??= ensure(KEYRING_NAME).catch((error: unknown) => {
    keyIdPromise = null;
    throw error;
  });

  return resolve(await keyIdPromise);
}

/* -------------------------------------------------------------------------- */
/* 签发                                                                        */
/* -------------------------------------------------------------------------- */

/** 这一个时刻签发的链接什么时候过期。**同一小时内是同一个值**（见 `BUCKET_MS`）。 */
export function expiryFor(now: number = Date.now()): number {
  const bucketStart = Math.floor(now / BUCKET_MS) * BUCKET_MS;

  return bucketStart + TTL_HOURS * 60 * 60 * 1000;
}

/** 一对（键，过期时刻）的签名。定长 base64url，塞进 token 里。 */
async function signatureFor(key: string, expiresAt: number): Promise<string> {
  return createHmac("sha256", await signatureKey())
    .update(`${key}\n${expiresAt}`)
    .digest("base64url");
}

/**
 * 一个存储键 → 一条 token。
 *
 * ⚠️ 用 `\n` 分段，不是 `.`：存储键里本来就有 `.`（`abc.webp`），而分段符一旦
 * 有歧义，拆出来的「键」就会是错的 —— 那种错会表现为「签名对不上」，排查时
 * 完全看不出是分隔符的问题。
 */
export async function signImageToken(
  key: string,
  expiresAt: number,
): Promise<string> {
  return Buffer.from(
    `${key}\n${expiresAt}\n${await signatureFor(key, expiresAt)}`,
    "utf8",
  ).toString("base64url");
}

/* -------------------------------------------------------------------------- */
/* 验证                                                                        */
/* -------------------------------------------------------------------------- */

export type VerifiedToken =
  | { ok: true; key: string; expiresAt: number }
  | { ok: false; reason: "malformed" | "expired" | "bad-signature" };

/**
 * 验证一条 token。
 *
 * ⚠️ **先验签，再判过期**，顺序不能反。反过来的话，任何人都能拿一条过期的 token 去
 * 问「这个键存在吗」—— 而那就是一个不需要授权的探测接口。
 *
 * 比较签名用 `timingSafeEqual`：普通的 `===` 会在第一个不同的字节上短路，把
 * 「猜对了几位」泄露成时间差。这里攻击面很小（要先有合法 token 才能试），但代价是
 * 一行，没有理由不用。
 */
export async function verifyImageToken(
  token: string,
  now: number = Date.now(),
): Promise<VerifiedToken> {
  let decoded: string;
  try {
    decoded = Buffer.from(token, "base64url").toString("utf8");
  } catch {
    return { ok: false, reason: "malformed" };
  }

  const parts = decoded.split("\n");
  if (parts.length !== 3) return { ok: false, reason: "malformed" };

  const [key, rawExpiry, signature] = parts as [string, string, string];
  const expiresAt = Number(rawExpiry);

  if (key.length === 0 || !Number.isFinite(expiresAt)) {
    return { ok: false, reason: "malformed" };
  }

  const expected = await signatureFor(key, expiresAt);
  const given = Buffer.from(signature, "utf8");
  const wanted = Buffer.from(expected, "utf8");

  if (given.length !== wanted.length || !timingSafeEqual(given, wanted)) {
    return { ok: false, reason: "bad-signature" };
  }

  if (expiresAt <= now) return { ok: false, reason: "expired" };

  return { ok: true, key, expiresAt };
}

/* -------------------------------------------------------------------------- */
/* 给页面用                                                                    */
/* -------------------------------------------------------------------------- */

/** 临时链接的路径前缀。改这里要同时改 `proxy.ts` 的 matcher 与 `next.config.ts` 的头。 */
export const SIGNED_IMAGE_PREFIX = "/ice-img";

/**
 * 一条**存储地址** → 一条临时链接。
 *
 * 不是本模块存储下的地址原样返回，不签名 —— 外链、跟着仓库发的静态资源、
 * 以及认不出形状的字符串，它们没有键可签。
 *
 * ⚠️ 「原样返回」而不是抛错，是因为调用方拿到的是一整组照片的地址，其中任何一个
 * 不该签都不该让整页挂掉。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️⚠️ 这个函数**不判断「该不该签」**，只判断「能不能签」
 * ══════════════════════════════════════════════════════════════════════════
 * 「哪些地址要换成临时链接」是**调用方的呈现决定** —— 见 `/gallery/page.tsx` 与
 * 首页里那两段注释。这个模块只负责「拿到一个键，把它签成一条 72 小时的令牌」。
 *
 * ── 早先的版本按**存储目录**划了一条白名单（只签 `gallery/` 与 `album/`），
 *    那是错的，而且错得很隐蔽 ────────────────────────────────────────────
 * 一张照片的**原图**在哪个目录，取决于**它当初是怎么上传的**，而不取决于它现在是
 * 不是相册里的照片：
 *
 *   · 从「照片 → 添加照片」传的 → `album/`
 *   · 从站点资源那边传上来、后来被收进相册的 → **`site/`**
 *
 * 而三档派生图永远是 `gallery/<mediaId>/`（那是 `buildPhotoDerivatives` 拼的）。
 * 于是那版白名单下，同一张照片会出现**派生图走了 `/ice-img`、原图还是裸地址** ——
 * 而灯箱点开后加载的**正是原图**。
 *
 * 站主 2026-09-13 在正式栈上就是这样撞见的：点开详情，网络面板里躺着一条
 * `/uploads/site/….jpg`。而它确实是一张**相册里的照片**（分类 `album`），
 * 只是它的原图落在 `site/` 目录下。
 *
 * 📌 判据：**「是不是照片」这件事只有调用方知道，不该从 URL 的形状去猜。**
 */
export async function signImageUrl(
  url: string,
  expiresAt: number,
): Promise<string> {
  const key = keyFromUrl(url);
  if (key === null) return url;

  return `${SIGNED_IMAGE_PREFIX}/${await signImageToken(key, expiresAt)}`;
}

/**
 * 一组照片 → 一组临时链接。
 *
 * ⚠️ 四档地址**一次签发、共用一个过期时刻**。逐张签发的话，同一张照片的原图与
 * 缩略图会落在不同的时间桶里，于是「缩略图还有效、原图已经过期」—— 那种半失效的
 * 状态在界面上表现为「点开之后一直在转圈」，而原因极难看出来。
 *
 * ⚠️ 它**只在前台相册用**。后台的图库管理页必须拿永久地址：那一页是登录后的，
 * 爬虫进不去，而给编辑界面上的图加上会过期的地址只会在长时间的编辑过程中平添
 * 「图忽然裂了」。
 *
 * 公有读目标上的原图不签名：对象只能经本站读取是签名链的前提；桶地址本身可读时
 * 时效不再提供保护，该情形下原图改用稳定公开地址（CDN 优先，未配置 CDN 时用对象
 * 服务地址）。派生图保持 /uploads 地址：对象存储上的派生图由读取端点重定向到
 * 稳定地址。
 */
export async function signPhotoImages<
  T extends {
    url: string;
    mediumUrl: string;
    thumbUrl: string;
  },
>(photos: readonly T[], now: number = Date.now()): Promise<T[]> {
  const expiresAt = expiryFor(now);

  /*
    📌 占位哈希（`thumbhash`）**不在这张要签的名单里**，因为它本来就不是地址 ——
    它是一个字面量字符串，随 HTML 一起到达，没有可被留存、可被热链的 URL。
    这恰好是它比原先那张 24px 的模糊图省事的地方之一：少一次签名、少一条 URL。
  */
  const publicUrls = await resolvePublicMediaUrls(
    photos.map((photo) => photo.url),
  );

  return Promise.all(
    photos.map(async (photo) => {
      const stableUrl = publicUrls.get(photo.url);

      if (stableUrl !== undefined) return { ...photo, url: stableUrl };

      return {
        ...photo,
        url: await signImageUrl(photo.url, expiresAt),
        mediumUrl: await signImageUrl(photo.mediumUrl, expiresAt),
        thumbUrl: await signImageUrl(photo.thumbUrl, expiresAt),
      };
    }),
  );
}
