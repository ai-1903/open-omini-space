import { requireEditor } from "@/lib/auth/guard";
import {
  isIdentityEventType,
  listIdentityEventsForExport,
} from "@/lib/identity/console/audit";

/**
 * 审计日志的导出。
 *
 * ── 为什么是 route handler 而不是 Server Action ──────────────────────────
 * 这是一次**下载**。用 Action 的话，得把上万行塞进一个 RSC 响应、在客户端拼 Blob、
 * 再自己造一个文件名并模拟一次点击 —— 而「另存为」、断点、浏览器自己的下载管理器
 * 全都享受不到。一个带 `Content-Disposition` 的普通响应让浏览器干它本来就干的事。
 *
 * ⚠️ **`type` 必须校验，不能直接透传。** 它是从查询串来的，而这一页对外只承诺
 * `identity.*` —— 不校验的话，`?type=comment` 就能导出评论那批行为日志，
 * 页面上那道界线等于白画。（`LIKE` 的元字符在服务层里已转义，那是另一回事。）
 *
 * 没有 `?type=` 时导出全部身份事件 —— 与页面上「全部」那个标签同义。
 */
export async function GET(request: Request): Promise<Response> {
  const auth = await requireEditor();
  if (!auth.ok) {
    return new Response("请先登录。", { status: 403 });
  }

  const requested = new URL(request.url).searchParams.get("type");
  const type =
    requested !== null && isIdentityEventType(requested) ? requested : undefined;

  const events = await listIdentityEventsForExport({ type });

  /*
    外面包一层信封而不是直接吐数组：一个裸数组没有地方放「这是什么时候导的、
    筛的是什么」，而导出的文件事后被翻出来时，那两件事是最先要问的。
  */
  const body = JSON.stringify(
    {
      exportedAt: new Date().toISOString(),
      filter: { type: type ?? "identity.*" },
      count: events.length,
      events,
    },
    null,
    2,
  );

  return new Response(body, {
    headers: {
      "content-type": "application/json; charset=utf-8",
      "content-disposition": 'attachment; filename="identity-audit.json"',
      // 导出的是当时的快照，不该被任何中间层缓存住。
      "cache-control": "no-store",
    },
  });
}
