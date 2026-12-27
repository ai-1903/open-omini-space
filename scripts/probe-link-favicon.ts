/**
 * 外链前面的小图标要有样式，而且不能是 display: block。
 *
 * 为什么单独守本条。
 *
 * link-icon-scope 用脚本往每个外链里插一个 img，类名是硬编码的字符串，不走 React，
 * 也不进 Tailwind 的扫描范围。于是「类名写对了但 CSS 里没有对应规则」一事没有任何
 * 东西会报错：img 拿到的是浏览器与框架的默认样式。
 *
 * 而 Tailwind 的 preflight 把 img 设成 display: block。图标因此独占一行，链接文字被
 * 挤到下一行，正文里一处行内链接看起来像三行。
 *
 * 事故已经发生过一次：1aa0b31 重写提示区与横幅的版式时，把 .link-favicon 一条规则
 * 连带删掉了（两段挨着），此后图标一直没有样式，直到 2026-09-19 站主发现。
 *
 * 所以此处守三件事：脚本里写的类名、CSS 里有对应规则、该规则把 display 设成行内。
 * 类名从脚本源码里现取，不在此处抄一份 —— 抄了的话改动类名时两侧一起写错也能过。
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

let bad = 0;

function check(label: string, pass: boolean, detail = "") {
  if (!pass) bad += 1;
  console.log(`  ${pass ? "✓" : "✗"} ${label}${pass || detail === "" ? "" : `  ${detail}`}`);
}

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

/** 从脚本源码里取注入元素被赋予的类名。 */
function classNameOf(source: string): string | null {
  const matched = /\.className\s*=\s*["']([^"']+)["']/.exec(source);

  return matched === null ? null : matched[1];
}

/*
 * 先证明此取法抓得住，也测得出来。
 * 拿一段合成的源码喂进去：取到类名算通过，取不到说明正则已经对不上真实写法了。
 */
check(
  "自检：类名能取到",
  classNameOf('image.className = "some-icon";') === "some-icon",
);
check("自检：没有赋值时返回 null", classNameOf("const image = 1;") === null);

const scope = readFileSync(join(root, "src/components/site/link-icon-scope.tsx"), "utf8");
const css = readFileSync(join(root, "src/styles/content.css"), "utf8");

const name = classNameOf(scope);
check("从 link-icon-scope 取到了类名", name !== null, String(name));

if (name === null) {
  console.log(`\n${bad} 项不过\n`);
  process.exitCode = 1;
} else {
  const rule = new RegExp(`\\.${name}\\s*\\{([^}]*)\\}`, "s").exec(css);

  check(`content.css 里有 .${name} 的规则`, rule !== null, name);

  if (rule !== null) {
    const body = rule[1];
    const display = /display\s*:\s*([a-z-]+)/.exec(body)?.[1] ?? "";

    /*
     * 判据是「不是 block」，而不是「等于 inline-block」。
     * inline-flex 一类同样能把图标放回行里，收窄到某一个取值没有额外的保障。
     */
    check(`.${name} 的 display 不是 block`, display !== "" && display !== "block", display || "未声明");
    check(`.${name} 的尺寸已写死`, /inline-size\s*:/.test(body) && /block-size\s*:/.test(body));
    check(`.${name} 的垂直对齐已写死`, /vertical-align\s*:/.test(body));
  }
}

console.log(`\n${bad === 0 ? "全绿" : `${bad} 项不过`}\n`);

if (bad > 0) process.exitCode = 1;
