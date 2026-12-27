/** 专栏输入契约探针。只执行纯校验，无网络、数据库或文件写入。 */
import assert from "node:assert/strict";

import { articleColumnInput, articleColumnPage, articleColumnTitleQuery } from "../src/lib/validation/article-columns";

const articleId = "8af9094e-5f42-442a-87c7-cb908326525b";
const secondId = "e5b99975-bba0-4e2a-8512-39ae10842293";
const draft = {
  title: "测试专栏",
  slug: "test-column",
  description: "",
  coverUrl: null,
  status: "draft",
  articleIds: [secondId, articleId],
};
const assertValid = (value: unknown) => assert.equal(articleColumnInput.safeParse(value).success, true);
const assertInvalid = (value: unknown) => assert.equal(articleColumnInput.safeParse(value).success, false);

assertValid(draft);
assertValid({ ...draft, id: secondId, revision: 1 });
assert.deepEqual(articleColumnInput.parse(draft).articleIds, [secondId, articleId]);
assertInvalid({ ...draft, id: secondId });
assertInvalid({ ...draft, revision: 1 });
assertInvalid({ ...draft, id: secondId, revision: 0 });
assertInvalid({ ...draft, articleIds: [articleId, articleId.toUpperCase()] });
assertInvalid({ ...draft, articleIds: ["bad-id"] });
assertInvalid({ ...draft, articleIds: Array(201).fill(articleId) });
assertInvalid({ ...draft, slug: "../private" });
assertInvalid({ ...draft, coverUrl: "http://example.com/cover.png" });
assertValid({ ...draft, status: "published", coverUrl: "https://example.com/cover.png" });
assert.equal(articleColumnPage.safeParse(1).success, true);
assert.equal(articleColumnPage.safeParse(10_001).success, false);
assertInvalid({ ...draft, title: "bad\u0000title" });
assert.equal(articleColumnTitleQuery.safeParse("bad\u0000title").success, false);
console.log("Article column input contract: 16 checks passed.");
