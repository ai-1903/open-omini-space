/**
 * 带大小上限的 JSON 请求体读取。
 *
 * 不直接使用 `request.json()`：其在整段请求体读取并解析完毕后才交回控制权，
 * 无法在读取过程中限制内存占用。本函数按块累加字节数，超过上限立即取消流并返回 413。
 * 仅依赖标准 `Request`，服务端与测试替身均可直接调用。
 */

export const JSON_BODY_TOO_LARGE_MESSAGE = "请求体过大。";
export const JSON_BODY_INVALID_MESSAGE = "请求体不是合法 JSON。";

export type ReadJsonBodyResult =
  | { ok: true; value: unknown }
  | { ok: false; code: "payload-too-large" | "invalid-request"; message: string };

export async function readJsonBody(
  request: Request,
  options: { maxBytes: number },
): Promise<ReadJsonBodyResult> {
  const declared = Number(request.headers.get("content-length") ?? "");

  if (Number.isFinite(declared) && declared > options.maxBytes) {
    try {
      await request.body?.cancel();
    } catch {
      // 请求流已关闭或锁定，取消失败不影响拒绝结果。
    }
    return {
      ok: false,
      code: "payload-too-large",
      message: JSON_BODY_TOO_LARGE_MESSAGE,
    };
  }

  if (request.body === null) {
    return {
      ok: false,
      code: "invalid-request",
      message: JSON_BODY_INVALID_MESSAGE,
    };
  }

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value === undefined) continue;

      total += value.byteLength;

      if (total > options.maxBytes) {
        await reader.cancel();
        return {
          ok: false,
          code: "payload-too-large",
          message: JSON_BODY_TOO_LARGE_MESSAGE,
        };
      }

      chunks.push(value);
    }
  } catch {
    return {
      ok: false,
      code: "invalid-request",
      message: JSON_BODY_INVALID_MESSAGE,
    };
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // 已取消的流可能无法释放锁，忽略释放异常。
    }
  }

  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }

  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return {
      ok: false,
      code: "invalid-request",
      message: JSON_BODY_INVALID_MESSAGE,
    };
  }

  if (text.trim() === "") {
    return {
      ok: false,
      code: "invalid-request",
      message: JSON_BODY_INVALID_MESSAGE,
    };
  }

  try {
    return { ok: true, value: JSON.parse(text) as unknown };
  } catch {
    return {
      ok: false,
      code: "invalid-request",
      message: JSON_BODY_INVALID_MESSAGE,
    };
  }
}
