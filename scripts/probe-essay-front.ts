/**
 * pnpm exec tsx scripts/probe-essay-front.ts
 * 仅使用内存夹具，无网络、数据库或文件写入，无需清理。任一断言失败即非零退出。
 */
import assert from "node:assert/strict";

import { essayPageQuery, essayWindow, parseEssayCursor } from "../src/lib/data/essay-pagination";
import {
  finishInlineUnlock,
  readEssayBody,
  verifyEssayGate,
  type VerifiedEssay,
} from "../src/lib/data/essay-read";
import { essayCoverFromContent } from "../src/lib/essay-cover";
import { groupByYear } from "../src/lib/essay-years";
import { FALLBACK_TIME_CONTEXT } from "../src/lib/time";
import { essayTopicInputSchema } from "../src/lib/validation/essays";

const instant = "2025-12-31T16:00:00.123456Z";
const rows = Array.from({ length: 205 }, (_, i) => ({
  row: { id: `00000000-0000-4000-8000-${String(205 - i).padStart(12, "0")}` },
  cursorTime: instant,
}));

for (const feature of [true, false]) {
  for (const size of [0, 1, 50, 51, 100, 101, 205]) {
    const source = rows.slice(0, size);
    const seen: string[] = [];
    let token: string | null = null;
    do {
      const { query, includeLatest } = essayPageQuery(token, 50, feature);
      assert.equal(includeLatest, feature && seen.length === 0);
      assert.equal(query.limit, includeLatest ? 51 : 50);
      const cursor = parseEssayCursor(query.cursor);
      if (token) {
        assert.equal(cursor?.publishedAt, instant);
        assert.equal(cursor?.id, seen.at(-1));
      }
      const remaining = source.filter(({ row }) => !cursor || row.id < cursor.id);
      const result = essayWindow(remaining.slice(0, query.limit + 1), query.limit);
      seen.push(...result.page.map(({ row }) => row.id));
      assert.ok(seen.length <= size);
      assert.equal(result.nextCursor !== null, seen.length < size);
      token = result.nextCursor;
    } while (token);
    assert.deepEqual(seen, source.map(({ row }) => row.id));
  }
}

for (const invalid of [
  "!", "x".repeat(257), ["abc"],
  Buffer.from(JSON.stringify({ id: "bad", publishedAt: instant })).toString("base64url"),
  Buffer.from(JSON.stringify({
    id: rows[0].row.id, publishedAt: "2025-02-30T00:00:00.000Z",
  })).toString("base64url"),
]) {
  assert.equal(essayPageQuery(invalid, 10, true).query.cursor, undefined);
}

const dates = [
  { publishedAt: "2025-12-31T16:00:00.000Z" },
  { publishedAt: "2025-12-31T15:59:59.999Z" },
];
const shanghai = { ...FALLBACK_TIME_CONTEXT, zone: "Asia/Shanghai" };
assert.deepEqual(groupByYear(dates, shanghai).map(g => g.year), [2026, 2025]);
assert.deepEqual(groupByYear(dates, FALLBACK_TIME_CONTEXT), [{ year: 2025, items: dates }]);

const topic = { name: "专题", slug: "essay-test", introduce: "", icon: "", description: "" };
assert.equal(essayTopicInputSchema.safeParse(topic).success, false);
const created = essayTopicInputSchema.parse({ ...topic, introduceFormat: "markdown" });
const edited = essayTopicInputSchema.parse({ ...created, introduce: "**简介**" });
assert.equal(edited.introduce, "**简介**");
assert.equal(essayTopicInputSchema.safeParse({ ...edited, introduceFormat: "lexical" }).success, false);

// 封面提取：严格 URL 校验、跳代码块、首图非法回退、Lexical 遍历边界。
assert.equal(
  essayCoverFromContent("![a](https://cdn.example.com/a.jpg)", "markdown"),
  "https://cdn.example.com/a.jpg",
);
assert.equal(
  essayCoverFromContent("![a](/images/a.jpg?x=1#top)", "markdown"),
  "/images/a.jpg?x=1#top",
);
for (const bad of [
  "javascript:alert(1)",
  "data:image/png;base64,AAAA",
  "ftp://example.com/a.png",
  "//evil.example/x.png",
  "https://example.com\\@evil.com/x.png",
  "/\\evil.com/x.png",
  "/ok\u0000.jpg",
  "images/a.jpg",
  "https://",
]) {
  assert.equal(
    essayCoverFromContent(`![bad](${bad})`, "markdown"),
    null,
    `应拒绝图片地址：${bad}`,
  );
}
assert.equal(
  essayCoverFromContent(
    "![bad](javascript:alert) ![ok](/images/ok.jpg)",
    "markdown",
  ),
  "/images/ok.jpg",
);
assert.equal(
  essayCoverFromContent(
    "```\n![code](/images/code.jpg)\n```\n![ok](/images/real.jpg)",
    "markdown",
  ),
  "/images/real.jpg",
);
assert.equal(
  essayCoverFromContent(
    "`![inline](/images/inline.jpg)` ![ok](/images/real.jpg)",
    "markdown",
  ),
  "/images/real.jpg",
);

const lexicalDoc = (children: unknown[]) =>
  JSON.stringify({ root: { children } });

assert.equal(
  essayCoverFromContent(
    lexicalDoc([
      {
        type: "paragraph",
        children: [{ type: "image", src: "https://cdn.example.com/a.jpg" }],
      },
    ]),
    "lexical",
  ),
  "https://cdn.example.com/a.jpg",
);
assert.equal(
  essayCoverFromContent(
    lexicalDoc([
      { type: "image", src: "javascript:alert(1)" },
      { type: "gallery", images: [{ url: "/images/gallery.jpg" }] },
    ]),
    "lexical",
  ),
  "/images/gallery.jpg",
);
assert.equal(
  essayCoverFromContent(
    lexicalDoc([{ type: "link-card", image: "/images/card.jpg", children: [] }]),
    "lexical",
  ),
  null,
);
assert.equal(
  essayCoverFromContent(
    JSON.stringify({
      root: { children: [] },
      extra: { type: "image", src: "/images/extra.jpg" },
    }),
    "lexical",
  ),
  null,
);
assert.equal(essayCoverFromContent("{not json", "lexical"), null);

let deepImage: Record<string, unknown> = {
  type: "image",
  src: "/images/too-deep.jpg",
};
for (let depth = 0; depth < 40; depth += 1) {
  deepImage = { type: "paragraph", children: [deepImage] };
}
assert.equal(essayCoverFromContent(lexicalDoc([deepImage]), "lexical"), null);

const wide: { type: string; src?: string; children?: unknown[] }[] =
  Array.from({ length: 2005 }, () => ({ type: "paragraph", children: [] }));
wide.push({ type: "image", src: "/images/late.jpg" });
assert.equal(essayCoverFromContent(lexicalDoc(wide), "lexical"), null);

// 用计数器替代正文查询，验证授权顺序。SQL 投影仍需在隔离库验收。
async function probeRead() {
  const key = { id: rows[0].row.id, slug: "locked", isPrivate: true, version: "v1" };
  let calls = 0;
  const load = async (actual: unknown) => {
    calls++;
    assert.deepEqual(actual, key);
    return "body";
  };
  assert.equal(await readEssayBody(key, async () => false, load), null);
  assert.equal(await readEssayBody({ ...key, version: null }, async () => true, load), null);
  await assert.rejects(readEssayBody(key, async () => {
    throw new Error("gate unavailable");
  }, load), /gate unavailable/);
  assert.equal(calls, 0);
  const body = await readEssayBody(key, async (header, version) => {
    assert.equal(header.id, key.id);
    assert.equal(version, key.version);
    return true;
  }, load);
  assert.equal(body, "body");
  assert.equal(calls, 1);
}

// 验密、正文存储和凭据签发均为边界替身，不连接数据库或操作 cookie。
async function probeInlineUnlock() {
  const gate = { id: rows[0].row.id, passwordHash: "fixture" };
  const key = { id: gate.id, slug: "locked", version: "v1" };
  const authenticate = (password: string) => verifyEssayGate(
    key.slug,
    password,
    gate,
    async (plain, hash) => plain === "correct" && hash === gate.passwordHash,
    () => key.version,
  );
  let currentVersion = "v1";
  const events: string[] = [];
  const load = async (actual: VerifiedEssay) => {
    assert.deepEqual(actual, key);
    events.push("load");
    if (actual.version !== currentVersion) return null;
    return {
      content: "private fixture",
      contentFormat: "markdown" as const,
      privatePasswordHash: "must never leave",
      version: currentVersion,
    };
  };
  const grant = async (id: string, version: string) => {
    assert.equal(id, key.id);
    assert.equal(version, key.version);
    events.push("grant");
  };

  const wrong = await finishInlineUnlock(await authenticate("wrong"), load, grant);
  assert.equal(wrong.ok, false);
  assert.equal("data" in wrong, false);
  assert.equal("content" in wrong, false);
  assert.deepEqual(events, []);

  const verified = await authenticate("correct");
  const success = await finishInlineUnlock(verified, load, grant);
  assert.deepEqual(success, {
    ok: true,
    data: {
      id: key.id,
      slug: key.slug,
      content: "private fixture",
      contentFormat: "markdown",
    },
  });
  assert.deepEqual(events, ["load", "grant"]);

  currentVersion = "v2";
  const stale = await finishInlineUnlock(verified, load, grant);
  assert.deepEqual(stale, wrong);
  assert.deepEqual(events, ["load", "grant", "load"]);
}

probeRead().then(probeInlineUnlock).then(() => {
  console.log("随笔分页、封面解析、正文授权顺序、就地解锁、跨年分组和专题校验通过");
}).catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
