import { isReservedPaidResource } from "@/lib/modules/commerce-core-seam";
import { verifyImageToken } from "@/lib/services/signed-image";
import { openObject, statObject, type StoredObject } from "@/lib/services/storage";
import { storageFailureResponse } from "@/lib/storage-failure";

/**
 * 相册图片的临时地址。
 *
 * 签发与验证在 `lib/services/signed-image.ts`，那里解释了**为什么只有相册走这条路**
 * （文章、瞬息、评论的图要被搜索引擎索引，给它们上时效等于关掉 SEO）、以及这个模块
 * 挡得住什么、挡不住什么。这里只说这个 handler 自己那几件事。
 *
 * ── 与 `/uploads/**` 的关系 ────────────────────────────────────────────
 * 两者读的是**同一批文件**，差别只在门口有没有验签：
 *
 *   `/uploads/<key>`    永久有效。文章封面、头像、瞬息附件用它 —— 那一条链要能被索引。
 *   `/ice-img/<token>`  短命。相册的图用它。
 *
 * ⚠️ 也就是说：**在文件搬进私有桶之前，同一张图仍然有一个永久地址**。相册里的照片
 * 如果同时是某篇文章的封面，它就有两条路可走，而永久那条不受这里影响。所以这个
 * handler 提高的是「把相册的链接留存下来」的成本，不是「拿到图」的门槛 ——
 * 要真正做到后者，得等 S3/R2 那一步。
 *
 * ── 它也不进 `site-routes.ts` ──────────────────────────────────────────
 * 与 `/uploads/**`、`app/api/link-card/route.ts` 同一条理由：那张表管的是**页面**。
 * 这是一个二进制接口，既不是页面，也不该被 `sitemap.ts` 收录 ——
 * 相册的临时地址尤其不该进站点地图（它 72 小时后就失效了）。
 */

export async function GET(
  _request: Request,
  /** Next 16 里 `params` 是 Promise。 */
  { params }: { params: Promise<{ token: string }> },
): Promise<Response> {
  const { token } = await params;
  const verified = await verifyImageToken(token);

  if (!verified.ok) {
    /*
      ══════════════════════════════════════════════════════════════════════
        ★ 过期给 410，不是 404 —— 前端要靠这个区别决定怎么办
      ══════════════════════════════════════════════════════════════════════
      「这个地址曾经有效，现在过期了」与「根本没有这个地址」是两件事：

        · 前者：用户可能只是把一个标签页放了两天。重新签发一条就能恢复 ——
          前端收到 410 可以静默去换一个新地址。
        · 后者：那个键不存在（图被删了、token 是伪造的）。换地址没有用。

      两者合成一个 404 的话，前端只剩「一律重试」这一条路 —— 而对后者重试
      永远失败，那会变成一个吞掉带宽的死循环。
    */
    return new Response(null, {
      status: verified.reason === "expired" ? 410 : 404,
      // 失败不缓存：一次过期不该被浏览器记一整天（5xx/410 默认就多不缓存，
      // 但显式写出来才不会有人以为这里是漏了）。
      headers: { "cache-control": "no-store" },
    });
  }

  /*
    先问元信息再开流。理由与 `/uploads/**` 那份逐字相同：文件不在、或者目标是个
    目录，都要在**还来得及返回一个干净响应**的时候结束 —— `createReadStream` 的
    报错是在流上稍后冒出来的，那时响应头已经发出去了。
  */
  if (isReservedPaidResource(verified.key)) {
    return new Response(null, { status: 404, headers: { "cache-control": "no-store" } });
  }

  let object: StoredObject | null;

  try {
    object = await statObject(verified.key);
  } catch (error) {
    return storageFailureResponse(error);
  }

  if (object === null) return new Response(null, {
    status: 404,
    headers: { "cache-control": "no-store" },
  });

  let body: ReadableStream<Uint8Array> | null;

  try {
    body = await openObject(verified.key);
  } catch (error) {
    return storageFailureResponse(error);
  }

  if (body === null) {
    return new Response(null, {
      status: 404,
      headers: { "cache-control": "no-store" },
    });
  }

  /*
    ⚠️ 缓存到**这条链接失效为止**，一格不多。

    这是「按小时取整」（见 `signed-image.ts` 的 `BUCKET_MS`）换来的东西：同一小时内
    刷新页面拿到的是同一条地址，浏览器直接命中缓存 —— 相册一页几十张图不会每次重新
    下载。而 `max-age` 只给到过期那一刻，所以不存在「地址已经失效了、缓存里还有」。

    ⚠️ 是 `private` 不是 `public`。`public` 会让路上的共享缓存也存一份，而那份副本
    活过有效期之后仍然会被发出去 —— 「有时效」这件事就名存实亡了。`private` 只让
    浏览器自己存。

    `immutable` 在这里成立：同一条地址对应的字节从写下那一刻就不会再变（文件名是
    随机串，删除也只是让地址失效、不会被复用）。
  */
  const remaining = Math.max(0, Math.floor((verified.expiresAt - Date.now()) / 1000));

  return new Response(body, {
    headers: {
      "content-type": object.contentType,
      "content-length": String(object.size),
      "cache-control": `private, max-age=${remaining}, immutable`,
    },
  });
}

/*
  强制动态。

  它读 token 与文件系统，本来就不该被静态化。写出来是为了**明确** —— 这个 handler
  一旦被静态化，症状是「所有人都拿到第一次构建时的那个文件」，而那看起来像是缓存
  配错了。`/uploads/**` 那边也写了同一条。
*/
export const dynamic = "force-dynamic";
