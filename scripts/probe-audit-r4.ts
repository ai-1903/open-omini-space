/**
 * 工程审查 R4 批次的判据：E09（泛型设置读取的结构校验）。
 *
 * 运行：
 *
 *   NODE_OPTIONS=--conditions=react-server tsx scripts/probe-audit-r4.ts
 *
 * 不连库：直接调用纯函数 `resolveValue`，注册表描述项从真实注册表取。
 */
import { getDescriptor } from "@/lib/settings/registry";
import { resolveValue } from "@/lib/services/settings";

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

function assertArrayShape() {
  section("E09 对象/数组形状按注册表 schema 校验");

  const descriptor = getDescriptor("posts.autoExpireCategories");
  const fallback: string[] = [];

  check("数组型设置项有注册表描述符", descriptor !== undefined, String(descriptor?.control));

  check(
    "合法数组原样返回",
    JSON.stringify(resolveValue(["a", "b"], fallback, undefined, descriptor)) === JSON.stringify(["a", "b"]),
  );
  check(
    "普通对象不得顶替数组（类型都是 object）",
    Array.isArray(resolveValue({ unexpected: true }, fallback, undefined, descriptor)),
    JSON.stringify(resolveValue({ unexpected: true }, fallback, undefined, descriptor)),
  );
  check(
    "对象值在无描述符时也不得顶替数组",
    Array.isArray(resolveValue({ unexpected: true }, fallback)),
    JSON.stringify(resolveValue({ unexpected: true }, fallback)),
  );
  check(
    "数组元素类型不符时回退",
    Array.isArray(resolveValue([1, 2], fallback, undefined, descriptor)),
    JSON.stringify(resolveValue([1, 2], fallback, undefined, descriptor)),
  );
  check(
    "合法的无描述符数组原样返回",
    JSON.stringify(resolveValue(["a"], fallback)) === JSON.stringify(["a"]),
  );
  check(
    "兜底值为 null 时对象值不通过",
    resolveValue({ nested: true }, null) === null,
    JSON.stringify(resolveValue({ nested: true }, null)),
  );
}

function assertScalarSchema() {
  section("E09 标量按注册表 schema 校验");

  const select = getDescriptor("search.historyLimit");
  check("选择型设置项有注册表描述符", select !== undefined, String(select?.control));
  const selectFallback: string = "8";

  check(
    "合法选项原样返回",
    (resolveValue("20", selectFallback, undefined, select) as string) === "20",
    JSON.stringify(resolveValue("20", selectFallback, undefined, select)),
  );
  check(
    "非法选项回退到兜底值",
    (resolveValue("not-an-option", selectFallback, undefined, select) as string) === selectFallback,
    JSON.stringify(resolveValue("not-an-option", selectFallback, undefined, select)),
  );
  check(
    "类型不符的值回退到兜底值",
    (resolveValue(20, selectFallback, undefined, select) as string) === selectFallback,
    JSON.stringify(resolveValue(20, selectFallback, undefined, select)),
  );

  const number = getDescriptor("search.rateIpLimit");
  check("数字型设置项有注册表描述符", number !== undefined, String(number?.control));
  check(
    "合法数字原样返回",
    typeof resolveValue(5, 10, undefined, number) === "number",
  );

  check(
    "显式 parse 仍然优先于注册表校验",
    resolveValue("abcd", 0, (value) => (typeof value === "string" ? value.length : undefined), select) === 4,
  );
  check(
    "值缺失时返回兜底值",
    resolveValue(null, fallbackOf("x"), undefined, select) === "x",
  );
}

function fallbackOf(value: string): string {
  return value;
}

function assertControlsPreserved() {
  section("对照：既有类型回退语义不变");

  const textFallback: string = "fallback";

  check("字符串值配字符串兜底仍返回字符串", (resolveValue("text", textFallback) as string) === "text");
  check("数字值配字符串兜底仍回退", (resolveValue(42, textFallback) as string) === textFallback);
  check("布尔值配布尔兜底仍返回布尔", (resolveValue(true, false as boolean) as boolean) === true);
  check("对象值配对象兜底仍返回对象", typeof resolveValue({ a: 1 }, {}) === "object");
}

async function main() {
  assertArrayShape();
  assertScalarSchema();
  assertControlsPreserved();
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
    console.log(`\nR4 判据：${passed} 条通过，${failures.length} 条失败。`);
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
