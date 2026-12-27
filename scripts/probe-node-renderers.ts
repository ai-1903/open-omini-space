/**
 * 每个「作者插得进去」的节点，渲染件都装上了吗。
 *
 *   npx tsx scripts/probe-node-renderers.ts
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么需要它
 * ══════════════════════════════════════════════════════════════════════════
 * `@haklex/rich-headless` 那二十几个装饰节点的 `decorate()` **默认返回 `null`**，
 * 也就是一片空白。装上渲染件才有东西 —— 而「装」这一步是在
 * `node-renderers/index.tsx` 的一张表里**手工登记**的。
 *
 * 漏登记一个的症状是：
 *
 *   从工具栏插进去，没报错；节点确实在文档里，保存也没报错；
 *   编辑器里那一片是**空白**。
 *
 * 而空白既可以是「没插进去」也可以是「插进去了没画出来」—— 从界面上分不出是哪一种。
 * 2026-09-16 就是这么漏掉 `image` 的：从相册选择器插一张图，数据里有、屏幕上没有。
 *
 * 📌 所以这条探针不问「渲染得对不对」（那要浏览器），只问**装没装** —— 而
 * 「没装」正是那个不会被任何别的东西发现的失败。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 它要桩掉 CSS，而那不是为了好看
 * ══════════════════════════════════════════════════════════════════════════
 * 那张表所在的模块 import 了 `katex.tsx`，而它顶上有一句
 * `import "katex/dist/katex.min.css"` —— 那是给打包器看的，Node 直接读会当成
 * JavaScript 解析，报一个与真正原因毫无关系的语法错（「Invalid or unexpected
 * token」，指向一个 `.css` 文件的第一行）。
 *
 * 桩掉 `.css` 之后模块图就载得进来，而真正要验的东西与样式表无关。
 */

import * as headless from "@haklex/rich-headless";

(require as unknown as { extensions: Record<string, unknown> }).extensions[".css"] =
  () => {};

let pass = 0;
let fail = 0;

function ok(label: string, condition: boolean, detail = ""): void {
  if (condition) {
    pass += 1;
    console.log(`  ✓ ${label}`);
    return;
  }

  fail += 1;
  console.log(`  ✗ ${label}${detail === "" ? "" : `  ← ${detail}`}`);
}

/**
 * 作者**插得进去**的那些节点类型 → 它们的类。
 *
 * ⚠️ 这是一张**显式清单**，加一个新的插入入口时要回来加一行。
 *
 * 不做成「遍历 `allHeadlessNodes`、看谁的 decorate 还是默认值」是有意的：那里面
 * 有一批类型我们**根本不打算**渲染（上游留着备用的那些），它们保持空白是正常的。
 * 全量断言会把那些正常的也判成失败，而一条总是红的探针等于没有。
 */
const INSERTABLE: readonly (readonly [string, { prototype: object }])[] = [
  ["image", headless.ImageNode],
  ["gallery", headless.GalleryNode],
  ["file", headless.FileNode],
  ["chat", headless.ChatNode],
  ["link-card", headless.LinkCardNode],
  ["katex-inline", headless.KaTeXInlineNode],
  ["katex-block", headless.KaTeXBlockNode],
];

const decorateOf = (klass: { prototype: object }) =>
  (klass.prototype as { decorate?: unknown }).decorate;

async function main(): Promise<void> {
  /*
    ⚠️ 动态导入，不是顶上的静态 import。

    静态 import 会被提到文件最前面，赶在那个 CSS 桩之前执行 —— 于是它照样炸。
    动态导入在**调用时**才解析模块图，那时桩已经生效了。
  */
  const { ensureNodeRenderers } = await import(
    "../src/components/editor/node-renderers"
  );

  /* 装之前先记下原型上那个函数 —— 它由上游提供，是「没装」的判据。 */
  const before = new Map<string, unknown>();

  for (const [type, klass] of INSERTABLE) {
    before.set(type, decorateOf(klass));
  }

  ensureNodeRenderers();

  for (const [type, klass] of INSERTABLE) {
    ok(
      `${type} 的渲染件装上了`,
      decorateOf(klass) !== before.get(type),
      "它的 decorate 还是上游那个（返回 null，也就是一片空白）",
    );
  }

  /* ------------------------------------------------------------------------ */
  /* 幂等：两处都会调它                                                        */
  /* ------------------------------------------------------------------------ */
  {
    /*
      `ContentBody` 与编辑器各自在自己那一层调一次 —— 那个注释写着「两处都调用它
      是安全的，ensureNodeRenderers 幂等」。这一条钉住那句承诺。

      不幂等的话，第二次调用会把已经装好的换掉（或者抛错），而前台与编辑器恰好是
      两条不同的装载路径。
    */
    const snapshot = INSERTABLE.map(([, klass]) => decorateOf(klass));

    ensureNodeRenderers();

    ok(
      "再调一次不会把已经装好的换掉（两处都会调它）",
      INSERTABLE.every(([, klass], index) => decorateOf(klass) === snapshot[index]),
    );
  }

  /* ------------------------------------------------------------------------ */
  /* 装上之后确实会返回东西                                                    */
  /* ------------------------------------------------------------------------ */
  {
    /*
      ⚠️ 这一条才是「插进去看得见」的判据。

      只比函数引用变了还不够 —— 装上去的那个也可能返回 null。真正要的是「调用它
      拿到一个非 null 的东西」。
    */
    const image = Object.create(headless.ImageNode.prototype) as {
      exportJSON: () => unknown;
      getKey: () => string;
      decorate: () => unknown;
    };

    image.exportJSON = () => ({
      type: "image",
      version: 1,
      src: "https://example.com/a.png",
    });
    image.getKey = () => "probe-key";

    const rendered = image.decorate();

    ok(
      "图片节点真调一次 decorate，拿到的是东西而不是 null",
      rendered !== null && rendered !== undefined,
      String(rendered),
    );
  }
}

void main().then(
  () => {
    console.log("");

    if (fail > 0) {
      console.log(`失败 ${fail}，通过 ${pass}`);
      process.exit(1);
    }

    console.log(`全部通过（${pass} 条）`);
  },
  (error: unknown) => {
    console.error("探针本身出错：", error);
    process.exit(1);
  },
);
