/**
 * 三家验证提供方的服务端校验探针。
 *
 *   NODE_OPTIONS=--conditions=react-server npx tsx scripts/probe-security-verifiers.ts
 *
 * 需要那个条件是因为 `verifiers.ts` 在 `server-only` 后面（它 import 了 `node:crypto`）。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  换掉的是 `fetch`，不是 `verify`
 * ══════════════════════════════════════════════════════════════════════════
 * 这个文件把全局 `fetch` 换成一个假的传输层，然后调用**真的** `verify()`。这样验到的
 * 是实际会跑的那段代码：字段映射、签名计算、查询串拼接、状态码判断、超时信号 —— 而
 * 不是另一个「我以为它会这么做」的复述。
 *
 * 如果反过来去注入一个假的 verifier，那这一整个文件测的就不是任何会发布的代码了。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  这里最值得写下来的几条
 * ══════════════════════════════════════════════════════════════════════════
 *
 *   1. **非 2xx 与网络失败必须是 `unavailable`，不能是 `rejected`。** 混掉的话，
 *      Cloudflare 抽风时每个用户都会被告知「你验证没通过」，而真正的原因在别处。
 *   2. **密钥缺失是 `unavailable`。** 站主勾了提供方但忘了填环境变量时，把所有人判成
 *      失败会让每个人都以为是自己有问题。
 *   3. **极验的四个字段与签名字段。** 它是三家里最容易掉队的：提交的不是一个 token
 *      而是一个对象，而且服务端要自己算 HMAC。症状是「另外两家都通了，它一直失败」。
 *   4. **极验的 `captcha_id` 走查询串、其余两家不走。**
 */

import { createHmac } from "node:crypto";

import {
  VERIFIERS,
  verify,
  type VerifyArgs,
} from "../src/lib/security/verifiers";
import { CAPTCHA_PROVIDERS } from "../src/lib/security/providers";

/* -------------------------------------------------------------------------- */
/* 断言                                                                        */
/* -------------------------------------------------------------------------- */

let pass = 0;
let fail = 0;

/*
  ══════════════════════════════════════════════════════════════════════════
    进程提前退出必须是一次失败，而不是一次「安静的成功」
  ══════════════════════════════════════════════════════════════════════════
  这个守卫是踩出来的。第一版里超时那一条用一个永不 settle 的 promise 模拟挂起的
  `fetch`，而 `AbortSignal.timeout()` 的定时器在 Node 里是 **unref 的** —— 它不阻止
  事件循环退出。于是事件循环一空，Node 就以退出码 0 结束了进程：**后面的断言一条都
  没跑，摘要也没打印，而退出码看起来是「通过」**。

  这类失败在任何异步探针里都可能发生。所以这里主动盯着：摘要没打印就退出，一律算
  失败。挂在 `exit` 上而不是包一层 try，是因为它能抓住所有路径（包括忘了 catch 的）。
*/
let reported = false;

process.on("exit", () => {
  if (reported) return;
  console.error(
    "\n⚠️ 探针在打印结果之前就退出了 —— 这通常意味着某个 await 永远不会 settle，" +
      "而事件循环空了（Node 会因此以 0 退出）。**那是失败，不是通过。**",
  );
  process.exitCode = 1;
});

function check(label: string, actual: unknown, expected: unknown): void {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);

  if (a === e) {
    pass += 1;
    console.log(`  PASS  ${label}`);
  } else {
    fail += 1;
    console.log(`  FAIL  ${label}\n          期望 ${e}\n          实际 ${a}`);
  }
}

function ok(label: string, condition: boolean, detail = ""): void {
  check(label, condition, true);
  if (!condition && detail) console.log(`          ${detail}`);
}

function section(name: string): void {
  console.log(`\n── ${name}`);
}

/* -------------------------------------------------------------------------- */
/* 假的传输层                                                                  */
/* -------------------------------------------------------------------------- */

type Captured = {
  url: string;
  body: URLSearchParams;
  signal: AbortSignal | undefined;
  contentType: string | null;
};

const realFetch = globalThis.fetch;
let captured: Captured | null = null;
let calls = 0;

/** 换掉 fetch。`handler` 拿到捕获到的请求，返回一个 `Response` 或抛错。 */
function stubFetch(handler: (request: Captured) => Promise<Response> | Response): void {
  calls = 0;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    calls += 1;

    captured = {
      url: String(input),
      body: new URLSearchParams(String(init?.body ?? "")),
      signal: init?.signal ?? undefined,
      contentType: new Headers(init?.headers).get("content-type"),
    };

    return handler(captured);
  }) as typeof fetch;
}

function restoreFetch(): void {
  globalThis.fetch = realFetch;
}

const json = (payload: unknown, status = 200): Response =>
  new Response(JSON.stringify(payload), {
    status,
    headers: { "content-type": "application/json" },
  });

/* -------------------------------------------------------------------------- */
/* 夹具                                                                        */
/* -------------------------------------------------------------------------- */

const SECRET = "test-secret";
const SITE_KEY = "test-site-key";

function args(over: Partial<VerifyArgs> = {}): VerifyArgs {
  return {
    token: { "cf-turnstile-response": "tok" },
    secret: SECRET,
    siteKey: SITE_KEY,
    remoteIp: "203.0.113.9",
    ...over,
  };
}

/* -------------------------------------------------------------------------- */
/* 用例                                                                        */
/* -------------------------------------------------------------------------- */

async function main(): Promise<void> {
  /* ---------------------------------------------------------------- */
  section("目录自身的完整性");

  ok(
    "三家的 id、widget、公钥键、密钥键都齐全",
    CAPTCHA_PROVIDERS.every(
      (p) =>
        p.id &&
        p.widget &&
        p.secretSetting &&
        p.siteKeySetting &&
        p.verifyEndpoint,
    ),
  );
  ok(
    "每家都有各自的密钥设置键（不会两家共用一个）",
    new Set(CAPTCHA_PROVIDERS.map((p) => p.secretSetting)).size ===
      CAPTCHA_PROVIDERS.length,
  );
  ok(
    "每家的超时都是一个有界的值（不会挂死）",
    CAPTCHA_PROVIDERS.every((p) => p.timeoutMs > 0 && p.timeoutMs <= 15_000),
  );
  ok(
    "极验要签名字段，另外两家不要",
    CAPTCHA_PROVIDERS.filter((p) => p.signToken !== null).map((p) => p.id).join(",") ===
      "geetest",
  );
  ok(
    "只有极验用查询串传公开密钥",
    CAPTCHA_PROVIDERS.filter((p) => p.siteKeyQueryParam !== null)
      .map((p) => p.id)
      .join(",") === "geetest",
  );
  ok(
    "只有极验不接受 remoteip",
    CAPTCHA_PROVIDERS.filter((p) => p.remoteIpField === null)
      .map((p) => p.id)
      .join(",") === "geetest",
  );

  /* ---------------------------------------------------------------- */
  section("Turnstile：通过");

  stubFetch(() => json({ success: true, action: "comment", hostname: "localhost" }));
  const passed = await verify("turnstile", args());

  check("结论是 passed", passed.status, "passed");
  check("打到了 Turnstile 的校验端点", captured?.url, CAPTCHA_PROVIDERS[0].verifyEndpoint);
  check("内容是表单编码", captured?.contentType, "application/x-www-form-urlencoded");
  check(
    "客户端字段名被映射成 response",
    captured?.body.get("response"),
    "tok",
  );
  check("密钥在请求体里", captured?.body.get("secret"), SECRET);
  check("回了 remoteip", captured?.body.get("remoteip"), "203.0.113.9");
  check("用了 POST", calls, 1);

  /* ---------------------------------------------------------------- */
  section("Turnstile：不通过");

  stubFetch(() => json({ success: false, "error-codes": ["invalid-input-response"] }));
  const rejected = await verify("turnstile", args());

  check("结论是 rejected（不是 unavailable）", rejected.status, "rejected");
  ok(
    "原因里带上了对方的错误码（给日志看）",
    rejected.status === "rejected" && rejected.reason.includes("invalid-input-response"),
    rejected.status === "rejected" ? rejected.reason : "",
  );

  /* ---------------------------------------------------------------- */
  section("⚠️ 提供方出问题是 unavailable，不是 rejected");

  stubFetch(() => json({ error: "boom" }, 500));
  check("HTTP 500 → unavailable", (await verify("turnstile", args())).status, "unavailable");

  stubFetch(() => json({ error: "nope" }, 429));
  check("HTTP 429 → unavailable", (await verify("turnstile", args())).status, "unavailable");

  stubFetch(() => {
    throw new TypeError("fetch failed");
  });
  check(
    "网络失败 → unavailable",
    (await verify("turnstile", args())).status,
    "unavailable",
  );

  stubFetch(() => new Response("<html>gateway timeout</html>", { status: 200 }));
  check(
    "响应不是 JSON → unavailable",
    (await verify("turnstile", args())).status,
    "unavailable",
  );

  /*
    密钥没配。

    这是一个真实会发生的部署错误：站主在设置里勾上了 Turnstile，却没往 .env 里填
    密钥。此时**绝不能**判成 rejected —— 那会让每一个访客都以为是自己验证没通过，
    而真正的原因在后台。
  */
  stubFetch(() => json({ success: true }));
  const noSecret = await verify("turnstile", args({ secret: "" }));
  check("密钥缺失 → unavailable", noSecret.status, "unavailable");
  check("密钥缺失时**根本没发请求**", calls, 0);

  /* ---------------------------------------------------------------- */
  section("Turnstile：提交残缺");

  stubFetch(() => json({ success: true }));
  const noToken = await verify("turnstile", args({ token: {} }));
  check("客户端没给 token → rejected（让用户重试）", noToken.status, "rejected");
  check("提交残缺时也不发请求", calls, 0);

  /* ---------------------------------------------------------------- */
  section("超时信号");

  stubFetch(() => json({ success: true }));
  await verify("turnstile", args());
  ok(
    "默认路径会把一个 AbortSignal 交给 fetch（超时由它管）",
    captured?.signal instanceof AbortSignal,
    `实际 ${typeof captured?.signal}`,
  );

  /*
    模拟一个挂起不回的 `fetch`：它监听信号，一旦中止就抛 —— 这正是真实 `fetch`
    在超时时的行为。于是走的还是 `verify` 里真实的那段 catch。

    ⚠️ 这里用 `AbortController` + `setTimeout` **而不是** `AbortSignal.timeout()`。
    后者的定时器在 Node 里是 unref 的，它不阻止事件循环退出 —— 于是「等一个永不
    settle 的 promise」会让进程在定时器触发之前就空着退出，这个用例**静默地跑不到**。
    见文件开头那个 `reported` 守卫。普通 `setTimeout` 是 ref 的，能撑住事件循环。
  */
  stubFetch(
    (request) =>
      new Promise<Response>((_, reject) => {
        request.signal?.addEventListener("abort", () =>
          reject(new DOMException("aborted", "AbortError")),
        );
      }),
  );

  const controller = new AbortController();
  setTimeout(() => controller.abort(), 30);

  const timedOut = await verify("turnstile", args({ signal: controller.signal }));
  check("超时（信号中止）→ unavailable", timedOut.status, "unavailable");
  ok(
    "超时的原因写进了 reason，便于日志排查",
    timedOut.status === "unavailable" && timedOut.reason.length > 0,
  );

  /* ---------------------------------------------------------------- */
  section("reCAPTCHA：字段映射与 remoteip");

  stubFetch(() => json({ success: true }));
  const rc = await verify("recaptcha", args({ token: { "g-recaptcha-response": "rc-tok" } }));

  check("结论是 passed", rc.status, "passed");
  check(
    "打到了 reCAPTCHA 的端点",
    captured?.url,
    "https://www.google.com/recaptcha/api/siteverify",
  );
  check("它自己的字段名被映射成 response", captured?.body.get("response"), "rc-tok");
  check("回了 remoteip", captured?.body.get("remoteip"), "203.0.113.9");

  /* ---------------------------------------------------------------- */
  section("GeeTest：四个字段、签名、查询串");

  stubFetch(() => json({ result: "success", reason: "ok" }));
  const gtToken = {
    lot_number: "lot-123",
    captcha_output: "out",
    pass_token: "pass",
    gen_time: "1700000000",
  };
  const gt = await verify("geetest", args({ token: gtToken }));

  check("结论是 passed", gt.status, "passed");
  ok(
    "captcha_id 走查询串",
    captured?.url.startsWith("https://gcaptcha4.geetest.com/validate?captcha_id=") === true,
    `实际 ${captured?.url}`,
  );
  check("查询串里是公开密钥", captured?.url.includes(SITE_KEY), true);

  for (const field of ["lot_number", "captcha_output", "pass_token", "gen_time"]) {
    check(
      `四个字段之一原样传过去了：${field}`,
      captured?.body.get(field),
      gtToken[field as keyof typeof gtToken],
    );
  }

  /*
    签名的算法是 `HMAC-SHA256(captcha_key, lot_number)` 的十六进制。

    这里用 `node:crypto` 独立算一遍再比对 —— 不是把 `verifiers.ts` 的写法抄过来，
    而是照着协议重算。抄的话，实现写错、探针跟着错，两边一起错还看起来是绿的。
  */
  const expectedSign = createHmac("sha256", SECRET).update("lot-123").digest("hex");
  check("sign_token 是 HMAC-SHA256(captcha_key, lot_number)", captured?.body.get("sign_token"), expectedSign);
  ok("签名是 64 位十六进制", /^[0-9a-f]{64}$/.test(String(captured?.body.get("sign_token"))));

  check("极验**不**回 remoteip（它不接受）", captured?.body.get("remoteip"), null);

  /* ---------------------------------------------------------------- */
  section("GeeTest：判定用的是 result 而不是 success");

  stubFetch(() => json({ result: "fail", reason: "fail" }));
  check("result=fail → rejected", (await verify("geetest", args({ token: gtToken }))).status, "rejected");

  /*
    给极验的响应体里塞一个 `success: true` —— 如果实现用错了判定字段，这一条会通过，
    而线上极验**根本不返回 success**，于是所有验证都会被当成失败。
  */
  stubFetch(() => json({ success: true, result: "fail", reason: "fail" }));
  check(
    "极验的响应里就算有 success 也不认（判定字段是 result）",
    (await verify("geetest", args({ token: gtToken }))).status,
    "rejected",
  );

  /* ---------------------------------------------------------------- */
  section("GeeTest：签名缺了原料");

  stubFetch(() => json({ result: "success" }));
  const noLot = await verify(
    "geetest",
    args({ token: { captcha_output: "o", pass_token: "p", gen_time: "1" } }),
  );
  check("缺 lot_number（签名要用它）→ rejected", noLot.status, "rejected");
  check("那时也不发请求", calls, 0);

  /* ---------------------------------------------------------------- */
  section("认不出的提供方");

  stubFetch(() => json({ success: true }));
  const unknown = await verify("no-such-provider", args());
  check("返回 unavailable 而不是抛错", unknown.status, "unavailable");
  check("也不发请求", calls, 0);

  /* ---------------------------------------------------------------- */
  section("登记表与密钥读取");

  check(
    "三家的实现都登记了（漏一个会编译不过，这里再确认运行时也在）",
    Object.keys(VERIFIERS).sort(),
    ["geetest", "recaptcha", "turnstile"],
  );
  check(
    "每个实现都是函数",
    Object.values(VERIFIERS).every((fn) => typeof fn === "function"),
    true,
  );

  /*
    以前这里断言的是 `secretFor()`（从环境变量读密钥）。

    那个函数**已经不在了** —— 密钥改成设置里的一个只写字段，所以「去哪读」归
    `challenge-runner.ts`（它批量读公钥与密钥）。这个探针测的是 `verify()` 本身，
    密钥由调用方传进来，所以那两条断言在这里已经没有对应的东西可测。

    「密钥为空时判 unavailable」那一条仍在上面 —— 它才是真正重要的那条不变式。
  */

  restoreFetch();
}

main()
  .then(() => {
    restoreFetch();
    reported = true;
    console.log(`\n结果：${pass} 通过，${fail} 失败`);
    process.exit(fail === 0 ? 0 : 1);
  })
  .catch((error) => {
    restoreFetch();
    reported = true;
    console.error("\n探针崩溃：", error);
    process.exit(1);
  });
