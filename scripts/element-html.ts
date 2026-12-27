import * as React from "react";

/**
 * 把一棵 React 元素树渲染成 HTML 字符串。**不依赖 `react-dom`。**
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么不用 `renderToStaticMarkup`
 * ══════════════════════════════════════════════════════════════════════════
 * 探针按仓库的跑法带 `NODE_OPTIONS=--conditions=react-server`，而在那个条件下
 * `react-dom/server` 解析到的是一个**故意抛错**的模块：
 *
 *   Error: react-dom/server is not supported in React Server Components.
 *
 * `server.node` / `server.browser` / `server.edge` 三个子路径试过，**全部**落到
 * 同一个抛错的模块上（`react-server` 这一条条件把它们一起接管了）。
 *
 * 于是「探针要渲一段 HTML 来断言」这件事，在有 React 运行时的前提下做不到。
 *
 * ── 走的这条路 ────────────────────────────────────────────────────────────
 * JSX 的**子元素是即时求值的** —— `<A><B/></A>` 里 `B` 那个元素在构造 `A` 的元素
 * 时就造好了，不需要 React 去渲染。所以只要不碰需要运行时的组件（有 hook 的那些），
 * 就能靠自己走这棵树把标记拼出来。
 *
 * 对 `RichContent` 这个形状正好够用：它是纯函数，自己产出的全是宿主元素；
 * 中间夹着的几个 provider（`ModalProvider` 之类）虽然需要运行时，但它们的
 * `props.children` **就是**下面那一层已经算好的元素 —— 跳过它们、继续往下走即可。
 *
 * ⚠️ **遇到需要运行时的组件，它自己的输出是拿不到的**（那要 React 去跑）。装饰节点的
 * 渲染件就是这一类，所以这里对它们只输出一个带类型名占位，不展开。探针要断言那些
 * 内容时，得换成断言「它被挂上去了」而不是「它渲染成什么」。
 */
export function elementToHtml(element: React.ReactNode): string {
  return walk(element);
}

function walk(node: React.ReactNode): string {
  if (node === null || node === undefined || typeof node === "boolean") return "";
  if (typeof node === "string") return escape(node);
  if (typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(walk).join("");

  const element = node as React.ReactElement<Record<string, unknown>>;
  const type = element.type;

  /*
    Fragment：没有自己的标记，直接穿过去。
  */
  if (type === React.Fragment) {
    return walk(element.props.children as React.ReactNode);
  }

  /*
    ⚠️ 函数组件**要调用**，不能只走它的 children。

    这一条先前写错了：那时以为「跳过函数、只走 children」就能穿过 provider。而
    `Block` 这类**自己产出宿主元素**的纯组件走不了 —— 它的 `children` 是内容，
    外层那个 `<p>` / `<h2>` / `<ul>` 是**它返回的**。跳过它，那些标记就整个消失，
    而剩下的文字看起来还挺像样（症状只是「少了段落标签」）。

    所以这里调用它。**需要运行时的组件会当场抛**（hook 在渲染之外调用直接报
    Invalid hook call），那就退回只走 children —— provider 正是这一类，而它们的
    children 本来就是上一层算好的。

    这个兜底是**探针专用的宽松**：它靠「抛了就退回」而不是靠识别哪些组件纯。
    真实渲染走 React，不经过这里。
  */
  if (typeof type === "function") {
    try {
      return walk((type as (props: unknown) => React.ReactNode)(element.props));
    } catch {
      return walk(element.props.children as React.ReactNode);
    }
  }

  if (typeof type === "object" && type !== null) {
    return walk(element.props.children as React.ReactNode);
  }

  if (typeof type === "string") {
    const { children, dangerouslySetInnerHTML, ...rest } = element.props;
    const attributes = Object.entries(rest)
      .filter(([, value]) => value !== undefined && value !== null && value !== false)
      .map(([name, value]) => {
        /* React 的属性名回到 HTML 的名字：这里只有 data-* / aria-* 与 className。 */
        const attr = name === "className" ? "class" : name;

        /*
          ⚠️ `style` 是一个**对象**（`{ color: "…" }`），直接 `String()` 会得到
          `[object Object]` —— 而那看起来像一条样式，只是内容是垃圾，断言里
          「有没有这条样式」会假通过或假失败。写成 CSS 声明串。
        */
        if (name === "style") {
          const css = Object.entries(value as Record<string, unknown>)
            .map(([prop, v]) => `${kebab(prop)}:${String(v)}`)
            .join(";");

          return ` style="${escape(css)}"`;
        }

        const text = value === true ? "" : `="${escape(String(value))}"`;

        return ` ${attr}${text}`;
      })
      .join("");

    /*
      ⚠️ `dangerouslySetInnerHTML` 的内容**不在 `children` 里** —— 它在
      `props.dangerouslySetInnerHTML.__html`。不单独取的话，公式这类走它输出的东西
      在断言里就是空的（KaTeX 正是这么输出的）。
    */
    const inner =
      dangerouslySetInnerHTML && typeof dangerouslySetInnerHTML === "object"
        ? String((dangerouslySetInnerHTML as { __html?: unknown }).__html ?? "")
        : walk(children as React.ReactNode);

    return `<${type}${attributes}>${inner}</${type}>`;
  }

  return "";
}

/** `backgroundColor` → `background-color`。React 的 style 键是驼峰。 */
function kebab(name: string): string {
  return name.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
}

/** 只转义断言用得上的三个字符，够把标记与文本分开。 */
function escape(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
