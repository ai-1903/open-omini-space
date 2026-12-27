import { hasWriteRole } from "@/lib/auth/roles";
import { getCurrentSession } from "@/lib/auth/session";

const headers = { "Cache-Control": "private, no-store" };

export async function GET(): Promise<Response> {
  const session = await getCurrentSession("admin");
  const expiresInMs = session ? session.expiresAt.getTime() - Date.now() : 0;

  if (!session || expiresInMs <= 0) {
    return Response.json(
      { ok: false, error: { code: "unauthenticated", message: "请重新登录后台。" } },
      { status: 401, headers },
    );
  }
  if (!hasWriteRole(session.user.role)) {
    return Response.json(
      { ok: false, error: { code: "forbidden", message: "当前账号无编辑权限。" } },
      { status: 403, headers },
    );
  }

  return Response.json({ ok: true, data: { expiresInMs } }, { headers });
}
