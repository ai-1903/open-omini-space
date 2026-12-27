import "server-only";

import { StorageError } from "@/lib/services/storage";

/**
 * 存储层失败到 HTTP 响应的映射。两个读端点共用。
 *
 * 判据只有一条：只有「确实不存在」回 404，其余一律 503 并留下日志。
 *
 * 分开的理由不是洁癖。本地实现把所有异常（含权限错误）都当成「文件不存在」，
 * 读端点据此返回 404 —— 而该形状与 `public/` 快照故障的症状完全一致：全站图片
 * 静默 404、日志干净、排查方向被带偏。接上对象存储之后，桶不可达与对象不存在会
 * 落进同一个 404，风险比原先大得多。
 *
 * 503 而不是 500：属于「暂时取不到」，客户端稍后可以重试，与服务端代码出错是两回事。
 * 带上 `Retry-After` 是为了让浏览器与中间层知道该等一会儿，而不是当成永久失败。
 *
 * 不是 `StorageError` 的一律向上抛。属于真正的意外（代码出错、类型不对），
 * 该由错误边界接，不该在此处被折成一句「存储失败」。
 */
export function storageFailureResponse(error: unknown): Response {
  if (!(error instanceof StorageError)) throw error;

  /*
    `not_found` 目前到不了此处：`statObject` 与 `openObject` 在对象不存在时返回
    `null`，由调用方处理成 404。留着该分支，将来若有实现改成抛异常，
    此处不必跟着改。
  */
  if (error.kind === "not_found") {
    return new Response(null, {
      status: 404,
      // 失败不缓存：一次抖动的 404 不该被浏览器长期记下。
      headers: { "cache-control": "no-store" },
    });
  }

  console.error(`[storage] 读取失败：${error.kind} —— ${error.message}`);

  return new Response(null, {
    status: 503,
    headers: {
      "cache-control": "no-store",
      "retry-after": "5",
    },
  });
}
