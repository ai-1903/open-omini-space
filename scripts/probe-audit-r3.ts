/**
 * 工程审查 R3 批次的判据：E03、E10。
 *
 * 运行：
 *
 *   NODE_OPTIONS=--conditions=react-server tsx scripts/probe-audit-r3.ts
 *
 * 不连库；E03 用本地响应替身，E10 用 127.0.0.1 上的临时 HTTP 服务与系统临时目录，
 * 不访问外部网络。临时文件与临时服务在结束时清理。
 */
import { createHash } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { existsSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { verify } from "@/lib/security/verifiers";
import { download } from "@/lib/update/release";

let passed = 0;
const failures: string[] = [];

function check(label: string, condition: boolean, detail = "") {
  if (condition) {
    passed += 1;
    console.log(`  ok    ${label}`);
    return;
  }

  failures.push(`${label}${detail === "" ? "" : ` — ${detail}`}`);
  console.log(`  FAIL  ${label}${detail === "" ? "" : ` — ${detail}`}`);
}

function section(title: string) {
  console.log(`\n${title}`);
}

/* E03                                                                        */

type FetchDouble = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

/**
 * 用本地响应替身调用真实的 `verify`。
 *
 * `fetch` 是全局函数，本地临时替换并在结束后恢复；不发送网络请求。
 */
async function verifyWith(response: () => Response, providerId = "turnstile") {
  const original = globalThis.fetch;

  globalThis.fetch = (async () => response()) as FetchDouble;

  try {
    return await verify(providerId, {
      token: { "cf-turnstile-response": "probe-token" },
      secret: "probe-secret",
      siteKey: "",
      remoteIp: null,
      signal: AbortSignal.timeout(1000),
    });
  } finally {
    globalThis.fetch = original;
  }
}

async function assertVerifierProtocolFailures() {
  section("E03 验证服务 JSON null 等非对象返回受控失败");

  const cases: { label: string; body: string; expect: "unavailable" | "rejected" | "passed" }[] = [
    { label: "JSON null", body: "null", expect: "unavailable" },
    { label: "JSON 数组", body: "[]", expect: "unavailable" },
    { label: "JSON 标量", body: '"ok"', expect: "unavailable" },
    { label: "空对象（缺判定字段）", body: "{}", expect: "unavailable" },
    { label: "判定字段类型不符", body: '{"success":"true"}', expect: "unavailable" },
    { label: "不是 JSON", body: "not-a-json", expect: "unavailable" },
    { label: "合法拒绝", body: '{"success":false}', expect: "rejected" },
    { label: "合法通过", body: '{"success":true}', expect: "passed" },
  ];

  for (const item of cases) {
    let outcome: Awaited<ReturnType<typeof verify>> | null = null;
    let thrown: unknown = null;

    try {
      outcome = await verifyWith(() => new Response(item.body, {
        status: 200,
        headers: { "content-type": "application/json" },
      }));
    } catch (error) {
      thrown = error;
    }

    check(
      `${item.label}：返回 ${item.expect}，不抛出`,
      thrown === null && outcome !== null && outcome.status === item.expect,
      thrown === null ? `实际 ${outcome?.status ?? "(无结果)"}` : `抛出 ${String(thrown)}`,
    );
  }

  let outcome: Awaited<ReturnType<typeof verify>> | null = null;
  let thrown: unknown = null;

  try {
    outcome = await verifyWith(() => new Response("null", { status: 500 }));
  } catch (error) {
    thrown = error;
  }

  check(
    "HTTP 非 2xx：返回 unavailable，不抛出",
    thrown === null && outcome !== null && outcome.status === "unavailable",
    `实际 ${outcome?.status ?? String(thrown)}`,
  );
}

/* E10                                                                        */

type ProbeServer = {
  url: string;
  close: () => Promise<void>;
};

async function startServer(handler: (request: IncomingMessage, response: ServerResponse) => void): Promise<ProbeServer> {
  const server = createServer(handler);
  const sockets = new Set<import("node:net").Socket>();

  server.on("connection", (socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
  });

  await new Promise<void>((resolvePromise) => server.listen(0, "127.0.0.1", resolvePromise));
  const address = server.address();

  if (address === null || typeof address === "string") throw new Error("临时服务未取到端口");

  return {
    url: `http://127.0.0.1:${address.port}/package.tar.gz`,
    close: async () => {
      for (const socket of sockets) socket.destroy();
      await new Promise<void>((resolvePromise) => server.close(() => resolvePromise()));
    },
  };
}

function sha256(content: Buffer): string {
  return createHash("sha256").update(content).digest("hex");
}

async function withTempDir<T>(run: (dir: string) => Promise<T>): Promise<T> {
  const dir = mkdtempSync(path.join(tmpdir(), "probe-download-"));

  try {
    return await run(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

async function assertDownloadLimitsOnStream() {
  section("E10 未知长度的下载在实际字节超限时中止并清理");

  await withTempDir(async (dir) => {
    const server = await startServer((_request, response) => {
      // 不写 content-length：走 chunked，长度对客户端未知。
      response.writeHead(200, { "content-type": "application/octet-stream" });
      response.write(Buffer.from([1, 2, 3]));
      response.write(Buffer.from([4, 5, 6]));
      response.end();
    });

    try {
      const target = path.join(dir, "over-limit.tar.gz");
      const result = await download(server.url, target, undefined, { maxBytes: 4 });

      check("未知长度且超限时判失败", result.ok === false, JSON.stringify(result));
      check(
        "失败原因点明大小上限",
        result.ok === false && result.reason.includes("上限"),
        result.ok ? "" : result.reason,
      );
      check("超限失败后本次临时文件已清理", !existsSync(target));
    } finally {
      await server.close();
    }
  });

  await withTempDir(async (dir) => {
    // 超过进度步长（512 KB）才能观察到按量上报。
    const small = Buffer.alloc(600 * 1024, 7);
    const server = await startServer((_request, response) => {
      response.writeHead(200, { "content-type": "application/octet-stream" });
      response.end(small);
    });

    try {
      const target = path.join(dir, "small.tar.gz");
      const progress: number[] = [];
      const result = await download(server.url, target, (received) => progress.push(received), { maxBytes: 2 * 1024 * 1024 });

      check("未知长度但未超限时成功", result.ok === true, JSON.stringify(result));
      check("成功时字节数与内容一致", result.ok && result.bytes === small.length);
      check("成功时摘要正确", result.ok && result.sha256 === sha256(small));
      check("成功时文件保留且大小正确", existsSync(target) && statSync(target).size === small.length);
      check("进度回调收到字节数", progress.length > 0, String(progress.length));
    } finally {
      await server.close();
    }
  });

  await withTempDir(async (dir) => {
    const server = await startServer((_request, response) => {
      response.writeHead(200, {
        "content-type": "application/octet-stream",
        "content-length": "10",
      });
      response.end(Buffer.from([1, 2, 3]));
    });

    try {
      const target = path.join(dir, "declared-limit.tar.gz");
      const result = await download(server.url, target, undefined, { maxBytes: 4 });

      check(
        "声明大小超限时提前拒绝",
        result.ok === false && result.reason.includes("声明的大小超过上限"),
        JSON.stringify(result),
      );
      check("声明超限失败后未留下文件", !existsSync(target));
    } finally {
      await server.close();
    }
  });

  await withTempDir(async (dir) => {
    const server = await startServer((_request, response) => {
      response.writeHead(200, {
        "content-type": "application/octet-stream",
        "content-length": "10",
      });
      response.end(Buffer.from([1, 2, 3]));
    });

    try {
      const target = path.join(dir, "truncated.tar.gz");
      const result = await download(server.url, target, undefined, { maxBytes: 1024 });

      check(
        "声明长度与实际不符时判失败",
        result.ok === false,
        JSON.stringify(result),
      );
      check("截断失败后临时文件已清理", !existsSync(target));
    } finally {
      await server.close();
    }
  });

  await withTempDir(async (dir) => {
    const server = await startServer((_request, response) => {
      response.writeHead(200, { "content-type": "application/octet-stream" });
      // 发一点就停住：客户端应当按注入的超时中止。
      response.write(Buffer.from([1, 2]));
    });

    try {
      const target = path.join(dir, "timeout.tar.gz");
      const result = await download(server.url, target, undefined, { maxBytes: 1024, timeoutMs: 200 });

      check("超时中止下载", result.ok === false && result.reason.includes("超时"), JSON.stringify(result));
      check("超时后临时文件已清理", !existsSync(target));
    } finally {
      await server.close();
    }
  });

  await withTempDir(async (dir) => {
    const server = await startServer((_request, response) => {
      response.writeHead(200, { "content-type": "application/octet-stream" });
      response.end(Buffer.from([1, 2, 3]));
    });

    try {
      const target = path.join(dir, "missing-dir", "package.tar.gz");
      const result = await download(server.url, target, undefined, { maxBytes: 1024 });

      check("写盘失败时返回失败而不是抛出", result.ok === false, JSON.stringify(result));
      check("写盘失败后无残留文件", !existsSync(target));
    } finally {
      await server.close();
    }
  });
}

async function main() {
  await assertVerifierProtocolFailures();
  await assertDownloadLimitsOnStream();
}

let reported = false;

process.on("exit", () => {
  if (reported) return;
  console.error("探针在打印结果之前就退出了，按失败处理。");
  process.exitCode = 1;
});

main()
  .then(() => {
    reported = true;
    console.log(`\nR3 判据：${passed} 条通过，${failures.length} 条失败。`);
    if (failures.length > 0) {
      for (const failure of failures) console.log(`  FAIL  ${failure}`);
      process.exitCode = 1;
    }
  })
  .catch((error) => {
    reported = true;
    console.error("判据脚本内部出错：", error);
    process.exitCode = 1;
  });
