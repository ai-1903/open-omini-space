import { requireEditor } from "@/lib/auth/guard";
import {
  buildLogExport,
  logExportFilename,
  serializeLogExport,
} from "@/lib/logs/export";
import { isLogChannel, isLogLevel } from "@/lib/logs/levels";

/**
 * 日志的导出。
 *
 * 为什么是 route handler 而不是 Server Action：下载该走浏览器自己的路。用 Action 得把整批
 * 行塞进一个 RSC 响应、在客户端拼 Blob、再自己造一个文件名并模拟一次点击，而「另存为」
 * 与浏览器自己的下载管理器全都享受不到。一个带 `Content-Disposition` 的普通响应让
 * 浏览器干本身就该干的事。
 *
 * 两个查询参数都要校验，不能直接透传：`view` 与 `level` 都来自地址栏，而库里两列
 * 的合法取值是封闭集合。不校验的话，一个没见过的取值会落到 `where` 上查出空结果 ——
 * 导出一个空包比报错更糟，因为拿到的人以为「该时段什么都没发生」。
 *
 * 两个都不传时导出全部通道、全部级别。
 */
export async function GET(request: Request): Promise<Response> {
  const auth = await requireEditor();
  if (!auth.ok) {
    return new Response("请先登录。", { status: 403 });
  }

  const params = new URL(request.url).searchParams;

  const requestedView = params.get("view");
  const channel =
    requestedView !== null && isLogChannel(requestedView)
      ? requestedView
      : undefined;

  const requestedLevel = params.get("level");
  const level =
    requestedLevel !== null && isLogLevel(requestedLevel)
      ? requestedLevel
      : undefined;

  const query = { channel, level };
  const payload = await buildLogExport(query);

  return new Response(serializeLogExport(payload), {
    headers: {
      "content-type": "application/json; charset=utf-8",
      "content-disposition": `attachment; filename="${logExportFilename(query)}"`,
      // 导出的是当时的快照，不该被任何中间层缓存住。
      "cache-control": "no-store",
    },
  });
}
