import assert from "node:assert/strict";

import { getDescriptor } from "../src/lib/settings/registry";
import { formSchemaFor } from "../src/lib/settings/schema";
import { buildTemplateBundle } from "./gen-app-templates";

const css = getDescriptor("appearance.customCSS");
const js = getDescriptor("appearance.customJS");
assert.ok(css && js, "代码字段必须登记在设置注册表");
assert.equal(formSchemaFor(css)?.safeParse("main { color: red }").success, true);
assert.equal(formSchemaFor(css)?.safeParse("main {} </STYLE >").success, false);
assert.equal(formSchemaFor(css)?.safeParse("a".repeat(100_001)).success, false);
assert.equal(formSchemaFor(js)?.safeParse("").success, true);

const bundle = buildTemplateBundle();
assert.deepEqual(bundle.problems, []);
assert.deepEqual(
  bundle.bundle.find((app) => app.appId === "sitenotes")?.templates.map(({ id }) => id),
  ["sitenotes.index", "sitenotes.policy"],
);
console.log("扩展设置与插件模板校验通过");
