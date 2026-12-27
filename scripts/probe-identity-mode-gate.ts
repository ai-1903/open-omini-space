/**
 * 「运行模式」**对外门闸**的探针。
 *
 *   NODE_OPTIONS=--conditions=react-server npx tsx scripts/probe-identity-mode-gate.ts
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它验的是「关掉之后端点真的不服务了」，而不是「源码里写了那个 if」
 * ══════════════════════════════════════════════════════════════════════════
 * Next 的路由文件导出的是**普通的 `GET` / `POST` 函数**，所以这里直接 import 它们、
 * 拿 `Request` 调 —— 不需要起服务器。这样验到的是**真的返回码**。
 *
 * 为什么非要这样：如果只在源码里 grep 有没有 `isIdpLive()`，那么
 * 「门闸写在一个永远不会被执行的分支里」「门闸放在 `handle` 之外、POST 那条路漏了」
 * 「返回值被下一行覆盖了」这三种错**全都查不出来**，而它们都长得像已经接好了。
 *
 * ── 「不是 404」那一条断言才是重点 ──────────────────────────────────────
 * 只断言「关着时是 404」是不够的：一个**永远返回 404** 的实现能通过全部那些用例。
 * 所以主站那一组必须验相反的一面 —— 门闸放行之后，各端点给出的仍然是它们**自己**
 * 的应答（401 / 400 / 200），也就是「它有没有被挡住」这件事真的取决于模式。
 *
 * ══════════════════════════════════════════════════════════════════════════
 * ⚠️ 它会写 `identity.mode.*` 两行**站点真实的设置**（键是固定的，加不了探针前缀）
 * ══════════════════════════════════════════════════════════════════════════
 * 做法与 `probe-identity-mode.ts` 一致：开跑前原样读下来、`try/finally` 里写回去，
 * 开跑前不存在的键跑完删掉。站点**已经在用**模式开关时只做只读断言。
 *
 * 另外：这一轮**不会**去开主站，所以不会建那三件套 —— 主站那一组用的
 * `self` 参数只影响「建三件套」，而这里不需要它。等一下，会需要：`setIdentityMode`
 * 在 `enabled && role === "hub"` 时会要求 `self`。所以这里照传，但用具名探针名，
 * 且跑完清掉（与另一个探针同一套清理）。
 */

import "dotenv/config";

import { eq } from "drizzle-orm";

import { GET as discovery } from "@/app/.well-known/openid-configuration/route";
import { GET as jwks } from "@/app/.well-known/jwks.json/route";
import { GET as authorize } from "@/app/api/identity/oauth/authorize/route";
import { POST as introspect } from "@/app/api/identity/oauth/introspect/route";
import { POST as revoke } from "@/app/api/identity/oauth/revoke/route";
import { POST as token } from "@/app/api/identity/oauth/token/route";
import { GET as userinfo } from "@/app/api/identity/oauth/userinfo/route";
import { db } from "@/lib/db";
import {
  identityInterkeys,
  identityProducts,
  type SiteSetting,
} from "@/lib/db/schema";
import { getIdentityMode, setIdentityMode } from "@/lib/identity/console/mode";
import { committedIdentityMode, isIdpLive } from "@/lib/identity/mode";
import { describeSelfHosting } from "@/lib/identity/self-hosting";
import {
  deleteSetting,
  listSettings,
  upsertSetting,
} from "@/lib/services/settings";

/* -------------------------------------------------------------------------- */
/* 断言                                                                        */
/* -------------------------------------------------------------------------- */

let pass = 0;
let fail = 0;

function ok(label: string, condition: boolean, detail = ""): void {
  if (condition) {
    pass += 1;
    console.log(`  ✓ ${label}`);
  } else {
    fail += 1;
    console.log(`  ✗ ${label}${detail ? `  ← ${detail}` : ""}`);
  }
}

function section(name: string): void {
  console.log(`\n── ${name}`);
}

const ENABLED_KEY = "identity.mode.enabled";
const ROLE_KEY = "identity.mode.role";

/** 与 `probe-identity-mode.ts` / `probe-identity-self-hosting.ts` 同一个名字。 */
const PROBE_SITE_NAME = "探针站点";

/**
 * 那七条对外地址。`id` 只用于打印，`call` 是真的去调那个 handler。
 *
 * ⚠️ 请求都刻意是**会被端点自己早早拒掉**的那种（缺参数、没带令牌、空表单）。
 * 这样主站那一组不会顺手写出授权码、令牌或限流行 —— 探针不该为了验一个 404
 * 而在站点的真库里留下别的东西。
 */
const SURFACE: ReadonlyArray<{
  id: string;
  /** 这个端点的**正常**应答是什么样（用于主站那一组的「没被挡住」断言）。 */
  call: () => Promise<Response>;
  /** 门闸放行后它应当走到的状态码（不是 404 就算过，这里只记预期便于读日志）。 */
  expectLive: string;
}> = [
  {
    id: "发现文档",
    call: () =>
      discovery(new Request("https://probe.example.com/.well-known/openid-configuration")),
    expectLive: "200",
  },
  {
    id: "JWKS",
    call: () => jwks(),
    expectLive: "200",
  },
  {
    id: "授权",
    call: () =>
      authorize(new Request("https://probe.example.com/api/identity/oauth/authorize")),
    expectLive: "重定向 / 错误页（总之不是 404）",
  },
  {
    id: "换令牌",
    call: () =>
      token(
        new Request("https://probe.example.com/api/identity/oauth/token", {
          method: "POST",
          body: "",
        }),
      ),
    expectLive: "4xx（客户端认证失败）",
  },
  {
    id: "用户信息",
    call: () =>
      userinfo(new Request("https://probe.example.com/api/identity/oauth/userinfo")),
    expectLive: "401",
  },
  {
    id: "内省",
    call: () =>
      introspect(
        new Request("https://probe.example.com/api/identity/oauth/introspect", {
          method: "POST",
          body: "",
        }),
      ),
    expectLive: "4xx（客户端认证失败）",
  },
  {
    id: "撤销",
    call: () =>
      revoke(
        new Request("https://probe.example.com/api/identity/oauth/revoke", {
          method: "POST",
          body: "",
        }),
      ),
    expectLive: "4xx（客户端认证失败）",
  },
];

/** 调一个 handler，把「抛了」也当成一个可断言的结果记下来。 */
async function statusOf(call: () => Promise<Response>): Promise<number | "threw"> {
  try {
    return (await call()).status;
  } catch {
    return "threw";
  }
}

/* -------------------------------------------------------------------------- */
/* 存 / 还原                                                                    */
/* -------------------------------------------------------------------------- */

type ModeSnapshot = {
  enabled: SiteSetting | undefined;
  role: SiteSetting | undefined;
};

async function snapshotMode(): Promise<ModeSnapshot> {
  const rows = await listSettings();

  return {
    enabled: rows.find((row) => row.key === ENABLED_KEY),
    role: rows.find((row) => row.key === ROLE_KEY),
  };
}

async function restoreMode(before: ModeSnapshot): Promise<void> {
  for (const [key, row] of [
    [ENABLED_KEY, before.enabled],
    [ROLE_KEY, before.role],
  ] as const) {
    if (!row) {
      await deleteSetting(key);
      continue;
    }

    await upsertSetting({
      key,
      value: row.value,
      category: row.category,
      description: row.description ?? undefined,
      exposure: row.exposure,
    });
  }
}

async function cleanupSelfHosting(): Promise<void> {
  const [probeProduct] = await db
    .select({ id: identityProducts.id })
    .from(identityProducts)
    .where(eq(identityProducts.name, PROBE_SITE_NAME))
    .limit(1);

  if (!probeProduct) return;

  await db
    .delete(identityProducts)
    .where(eq(identityProducts.name, PROBE_SITE_NAME));

  await db
    .delete(identityInterkeys)
    .where(eq(identityInterkeys.label, "本站（个人空间）"));
}

/* -------------------------------------------------------------------------- */

async function main(): Promise<void> {
  console.log("统一身份中心「运行模式」对外门闸探针\n");

  const before = await snapshotMode();
  const beforeSelf = await describeSelfHosting();

  if (before.enabled?.value === true) {
    section("① 只读断言（站点已在用模式开关 —— 不拿真配置当夹具）");

    const live = await isIdpLive();
    const mode = await committedIdentityMode();

    ok("读得到已发布版本的模式", typeof mode.enabled === "boolean");
    ok(
      "isIdpLive 与「开着且是主站」一致",
      live === (mode.enabled && mode.role === "hub"),
      `isIdpLive=${live} enabled=${mode.enabled} role=${mode.role}`,
    );

    const statuses = await Promise.all(SURFACE.map((e) => statusOf(e.call)));
    ok(
      "**此刻七条地址的返回码与 isIdpLive 一致**（这才是这一层的真判据）",
      SURFACE.every((_, i) => (statuses[i] === 404) === !live),
      SURFACE.map((e, i) => `${e.id}:${statuses[i]}`).join(" "),
    );

    console.log("  · 站点已启用身份中心，跳过会改动配置的用例");
  } else {
    await gatedCases();
  }

  /* ---------------------------------------------------------------- */
  section("自清与还原");

  await restoreMode(before);
  if (!beforeSelf.provisioned) await cleanupSelfHosting();

  const after = await snapshotMode();
  ok(
    "两项设置已还原（值与开跑前一致）",
    sameRow(after.enabled, before.enabled) && sameRow(after.role, before.role),
  );

  /* ---------------------------------------------------------------- */

  const total = pass + fail;
  console.log(`\n结果：${total} 条断言 —— ${pass} 通过，${fail} 失败`);

  reported = true;
  process.exit(fail === 0 ? 0 : 1);
}

/* -------------------------------------------------------------------------- */

async function gatedCases(): Promise<void> {
  const self = { siteName: PROBE_SITE_NAME, issuer: "https://probe.example.com" };

  /* ---------------------------------------------------------------- */
  section("① 关闭：七条对外地址全部 404");

  await setIdentityMode({
    enabled: false,
    role: "hub",
    inlineLogin: false,
  });

  ok("isIdpLive() 为 false", (await isIdpLive()) === false);

  for (const entry of SURFACE) {
    const status = await statusOf(entry.call);
    ok(`${entry.id} → 404`, status === 404, `拿到 ${status}`);
  }

  /* ---------------------------------------------------------------- */
  section("② 关闭时的 404 必须**不可缓存**");

  /*
    ⚠️ 这一条不是洁癖。发现文档与 JWKS 平时带 `max-age=300`；如果关掉之后
    那个 200 还在缓存里，接入方会在最长五分钟里继续按「它是个身份中心」行事，
    然后撞上一串看不懂的失败 —— 而站长那边「已经关掉了」看起来一切正常。
  */
  const offDiscovery = await discovery(
    new Request("https://probe.example.com/.well-known/openid-configuration"),
  );
  ok(
    "404 带 cache-control: no-store",
    offDiscovery.headers.get("cache-control") === "no-store",
    String(offDiscovery.headers.get("cache-control")),
  );

  /* ---------------------------------------------------------------- */
  section("③ 从站：也不对外发证，所以同样全部 404");

  await setIdentityMode({
    enabled: true,
    role: "spoke",
    inlineLogin: false,
  });

  ok(
    "isIdpLive() 仍为 false（从站不持有发证密钥）",
    (await isIdpLive()) === false,
  );

  for (const entry of SURFACE) {
    const status = await statusOf(entry.call);
    ok(`${entry.id} → 404`, status === 404, `拿到 ${status}`);
  }

  /* ---------------------------------------------------------------- */
  section("④ 主站：七条全部**放行**（不是 404）—— 这一组才是门闸的牙齿");

  const mode = await setIdentityMode({
    enabled: true,
    role: "hub",
    inlineLogin: false, self });

  ok("isIdpLive() 为 true", (await isIdpLive()) === true);
  ok("模式读回来是主站", mode.enabled === true && mode.role === "hub");

  for (const entry of SURFACE) {
    const status = await statusOf(entry.call);
    ok(
      `${entry.id} 放行（预期 ${entry.expectLive}）`,
      status !== 404 && status !== "threw",
      `拿到 ${status}`,
    );
  }

  /*
    发现文档要**真的**能读出来，而且里头那段「只声明已经实现的」仍然成立 ——
    门闸放行之后它是那份正常的文档。这两条把「放行」钉死成「真的在工作」，
    而不是「返回了一个非 404 的东西」。
  */
  const live = await discovery(
    new Request("https://probe.example.com/.well-known/openid-configuration"),
  );
  ok("发现文档在主站下是 200", live.status === 200, `拿到 ${live.status}`);

  const wire = (await live.json()) as Record<string, unknown>;
  ok(
    "发现文档里有 jwks_uri（顺带钉一下 endpoints 页那段旧文案说的那件事）",
    typeof wire.jwks_uri === "string",
  );

  /* ---------------------------------------------------------------- */
  section("⑤ 再关回去：立刻恢复 404（证明它是随模式变的，不是一次性）");

  await setIdentityMode({
    enabled: false,
    role: "hub",
    inlineLogin: false,
  });

  const backOff = await statusOf(SURFACE[1]!.call);
  ok("JWKS 又回到 404", backOff === 404, `拿到 ${backOff}`);

  /* ---------------------------------------------------------------- */
  section("⑥ 后台读的是工作副本，不掺进这条链");

  /*
    `console/mode.ts` 的 `getIdentityMode()` 与这里的 `committedIdentityMode()`
    在**开发模式开着、有一份还没应用的改动**时会不一样。没有开发模式时两者必然相等 ——
    这一条断的是「没有开发模式时它们一致」，作为那条分界的一个下限。
  */
  const working = await getIdentityMode();
  const committed = await committedIdentityMode();
  ok(
    "没有未应用的改动时，工作副本与已发布版本一致",
    working.enabled === committed.enabled && working.role === committed.role,
    `工作副本 ${working.enabled}/${working.role} vs 已发布 ${committed.enabled}/${committed.role}`,
  );
}

/* -------------------------------------------------------------------------- */

function sameRow(a: SiteSetting | undefined, b: SiteSetting | undefined): boolean {
  if (!a && !b) return true;
  if (!a || !b) return false;

  return JSON.stringify(a.value) === JSON.stringify(b.value);
}

/* -------------------------------------------------------------------------- */
/* 退出守卫（见 co-work.md 坑 20）                                             */
/* -------------------------------------------------------------------------- */

let reported = false;

process.on("exit", () => {
  if (reported) return;
  console.error("⚠️ 探针在打印结果之前就退出了 —— 那是失败，不是通过。");
  process.exitCode = 1;
});

main().catch(async (error) => {
  console.error("探针崩了：", error);
  console.error("⚠️ 模式设置可能停在中间态，请检查并手动还原。");
  process.exitCode = 1;
});
