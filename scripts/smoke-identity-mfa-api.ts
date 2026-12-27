/**
 * 统一身份中心 · 第二因素 **HTTP 层**的冒烟。
 *
 *   # 先在一个空闲端口起开发服务器（6600 被开发容器占着，别用）：
 *   pnpm exec next dev --port 5501
 *
 *   # 然后：
 *   BASE_URL=http://localhost:5501 \
 *     NODE_OPTIONS=--conditions=react-server npx tsx scripts/smoke-identity-mfa-api.ts
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  这个脚本为什么存在，以及它**不是**一个探针
 * ══════════════════════════════════════════════════════════════════════════
 * 前面两个探针（`probe-identity-mfa` / `-db`）测的全是**函数**。
 * 而这一层要回答的是另外几个只有真的发一个请求才知道的问题：
 *
 *   - 路由**接上了没有**（`route.ts` 的导出名对不对、动态段签名对不对 ——
 *     这些错了的表现是 404 或 405，而 typecheck 不一定拦得住）
 *   - **没会话时是不是 401**，而不是 500 或者「默默返回空数据」
 *   - `cache-control: no-store` **真的在响应里**（凭据响应被缓存是最坏的一类错）
 *   - 错误码到 HTTP 状态码的映射**真的生效**（不是一律 400）
 *
 * ⚠️ 它需要一台**跑着的服务器**，所以它跑不进 CI、也没有被列进「跑法」清单。
 * 正因如此它单独一个文件、名字叫 smoke 不叫 probe。
 *
 * ── 会话是怎么来的 ────────────────────────────────────────────────────────
 * Server Action 的调用要做一次加密的 action-id 握手，用 curl 模拟不现实。
 * 所以这里**直接写一行 `sessions` 记录**，再带上那枚 Cookie —— 走的正是
 * `createSession()` 事后在数据库里留下的那副样子（存 SHA-256 摘要，明文只在
 * Cookie 里）。这不是绕过鉴权，是把「已经登录」这个前提**造**出来。
 */

import "dotenv/config";

import { randomBytes, createHash } from "node:crypto";

import { eq } from "drizzle-orm";

import { db } from "@/lib/db";
import { sessions, users } from "@/lib/db/schema";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:5501";

let passed = 0;
const failures: string[] = [];

function ok(label: string, condition: boolean, detail = ""): void {
  if (condition) {
    passed += 1;
    console.log(`  ✓ ${label}`);
  } else {
    failures.push(`${label}${detail ? ` — ${detail}` : ""}`);
    console.log(`  ✗ ${label}${detail ? ` — ${detail}` : ""}`);
  }
}

async function main(): Promise<void> {
  /* -- 造一个会话 ---------------------------------------------------------- */

  const [admin] = await db
    .select({ id: users.id, username: users.username })
    .from(users)
    .where(eq(users.role, "admin"))
    .limit(1);

  if (!admin) throw new Error("开发库里没有管理员 —— 先跑一遍 OOBE。");

  const token = randomBytes(32).toString("base64url");
  const tokenHash = createHash("sha256").update(token).digest("hex");

  // 先清掉这个人的旧后台会话，跑完也不用还回去（本来就是一次性的）。
  await db.delete(sessions).where(eq(sessions.userId, admin.id));
  await db.insert(sessions).values({
    userId: admin.id,
    tokenHash,
    scope: "admin",
    expiresAt: new Date(Date.now() + 3_600_000),
  });

  const cookie = `space_admin=${token}`;
  const url = (path: string) => `${BASE_URL}${path}`;

  console.log(`\n服务器：${BASE_URL}   （管理员：${admin.username}）`);

  /* ---------------------------------------------------------------------- */

  console.log("\n── A. 鉴权与缓存头");

  {
    const response = await fetch(url("/api/identity/mfa"));
    ok("没有会话 → 401", response.status === 401, String(response.status));

    const body = (await response.json()) as { error?: string };
    ok("错误体是 { error, error_description } 形状", body.error === "unauthorized", body.error);
  }

  {
    const response = await fetch(url("/api/identity/mfa"), { headers: { cookie } });
    ok("带会话 → 200", response.status === 200, String(response.status));
    ok(
      "**带 no-store**（这几个响应里有凭据，绝不能被缓存）",
      (response.headers.get("cache-control") ?? "").includes("no-store"),
      String(response.headers.get("cache-control")),
    );

    const body = (await response.json()) as { totp: { enabled: boolean }; passkeys: number };
    ok("状态里有 totp 与 passkeys", typeof body.totp?.enabled === "boolean" && typeof body.passkeys === "number");
  }

  {
    // 路由真的接上了吗：不存在的路径应当 404，而下面的路径都应当**不是** 404/405。
    const notFound = await fetch(url("/api/identity/mfa/nope"), { headers: { cookie } });
    ok("不存在的子路径 → 404（说明上面的 200 不是被兜底兜出来的）", notFound.status === 404, String(notFound.status));

    const wrongMethod = await fetch(url("/api/identity/mfa"), {
      method: "DELETE",
      headers: { cookie },
    });
    ok("没导出的方法 → 405", wrongMethod.status === 405, String(wrongMethod.status));
  }

  /* ---------------------------------------------------------------------- */

  console.log("\n── B. 错误码映射");

  {
    const response = await fetch(url("/api/identity/mfa/totp/disable"), {
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({}),
    });

    ok("缺 code → 400", response.status === 400, String(response.status));
  }

  {
    // 还没开 TOTP，关它 → not_enrolled → 409（不是 400：请求本身没问题）
    const response = await fetch(url("/api/identity/mfa/totp/disable"), {
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({ code: "123456" }),
    });

    const body = (await response.json()) as { error?: string };
    ok("还没开就关 → 409 + not_enrolled", response.status === 409 && body.error === "not_enrolled", `${response.status} ${body.error}`);
  }

  {
    const response = await fetch(url("/api/identity/mfa/passkeys/registration"), {
      method: "PUT",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({}),
    });

    ok("缺 challenge → 400", response.status === 400, String(response.status));
  }

  /* ---------------------------------------------------------------------- */

  console.log("\n── C. 列表端点的形状");

  {
    const response = await fetch(url("/api/identity/mfa/passkeys"), { headers: { cookie } });
    const body = (await response.json()) as unknown;

    ok("返回一个数组", Array.isArray(body), typeof body);
  }

  console.log(`\n结果：${passed + failures.length} 条断言 —— ${passed} 通过，${failures.length} 失败。`);

  // 清掉造出来的那个会话。
  await db.delete(sessions).where(eq(sessions.tokenHash, tokenHash));

  if (failures.length > 0) {
    console.log("\n失败清单：");
    for (const failure of failures) console.log(`  ✗ ${failure}`);
  }

  process.exit(failures.length === 0 ? 0 : 1);
}

main().catch(async (error) => {
  console.error("\n⚠️ 冒烟脚本抛错：", error);
  process.exitCode = 1;
});
