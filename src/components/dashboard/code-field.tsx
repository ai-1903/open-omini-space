"use client";

import css from "highlight.js/lib/languages/css";
import javascript from "highlight.js/lib/languages/javascript";
import json from "highlight.js/lib/languages/json";
import yaml from "highlight.js/lib/languages/yaml";
import { createLowlight } from "lowlight";
import * as React from "react";

/**
 * 带语法高亮的文本输入框。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  做法：一层高亮图垫在一个透明文字的 textarea 底下
 * ══════════════════════════════════════════════════════════════════════════
 * `textarea` 没法给内部文字上色（它没有富文本能力），所以能实时高亮的编辑器都是这个
 * 结构：下面一层 `<pre>` 画出带颜色的代码，上面一个 `textarea` 只负责接收输入 —— 它的
 * 文字设成透明，只留下光标和选区。用户看到的是下面那层的颜色，打进去的字则进到上面那层。
 *
 * 这个做法有一个**前提**，也是它唯一容易出错的地方：两层必须逐像素对齐。字体、字号、
 * 行高、内边距、边框宽度、换行规则，任何一项不一致，高亮就会随着输入越错越远。下面两层
 * 的类名因此是刻意重复的（`font-mono text-[13px] leading-6` 与 `p-3` 各写了两遍）——
 * 抽成一个常量两个人用当然更「干净」，但那样一来，改的时候只要有一个人顺手在 textarea
 * 上加了条 `text-sm`，症状是「写着写着颜色就不对上了」，而原因看起来在完全无关的地方。
 * 重复在这里是可见的，抽出去反而是隐藏的。
 *
 * ── 为什么是 lowlight 而不是 highlight.js 直接输出 HTML ─────────────────
 * highlight.js 的公开 API 返回一段 HTML 字符串，要用它就得开
 * `dangerouslySetInnerHTML`。这个项目的正文渲染层明确拒绝过这条路（见 `markdown.tsx`），
 * 而 lowlight 是同一套语法引擎的另一个包装 —— 它返回的是一棵 hast 树，可以渲染成真正的
 * React 元素，一行 innerHTML 都不需要。代价是多一个依赖，换来的是「值区域永远不会把
 * 一段字符串当 HTML 解析」。
 *
 * ── 语言注册在模块加载时完成 ────────────────────────────────────────────
 * 只注册值区域用得到的四种，而不是 `common`（三十多种）。这个组件只在后台加载，但它仍然
 * 是客户端包的一部分，没理由为四种语言带上三十多种的语法定义。
 */

const lowlight = createLowlight();

lowlight.register({ json, yaml, css, javascript });

/** lowlight 产出的 hast 节点的最小形状。只写用得到的字段，不引第三方类型包。 */
type HastNode = {
  type: string;
  value?: string;
  properties?: Record<string, unknown>;
  children?: HastNode[];
};

/** 把 hast 的 `className` 取成一个类名字符串。hast 允许它写成数组或字符串。 */
function classNameOf(node: HastNode): string | undefined {
  const raw = node.properties?.className;
  if (Array.isArray(raw)) return raw.filter((c) => typeof c === "string").join(" ");
  if (typeof raw === "string") return raw;
  return undefined;
}

/**
 * hast 树 → React 元素。
 *
 * 文本节点包一层 Fragment 而不是直接返回字符串：数组里混着字符串和元素时 React 要求
 * 每一项都有 `key`，而裸字符串给不了。包起来之后 key 就落在 Fragment 上。
 *
 * 遇到不认识的节点类型返回 `null` 而不是抛错 —— hljs 偶尔会产出 `doctype` 一类的节点，
 * 为一个装饰性的东西让整张表单崩掉不值得。
 */
function renderNodes(nodes: HastNode[], depth = 0): React.ReactNode {
  return nodes.map((node, index) => {
    const key = `${depth}-${index}`;

    if (node.type === "text") {
      return <React.Fragment key={key}>{node.value ?? ""}</React.Fragment>;
    }

    if (node.type === "element" && node.children) {
      return (
        <span key={key} className={classNameOf(node)}>
          {renderNodes(node.children, depth + 1)}
        </span>
      );
    }

    return null;
  });
}

export function CodeField({
  id,
  name,
  value,
  onChange,
  language,
  rows = 8,
  label,
  placeholder,
  disabled = false,
}: {
  id: string;
  /**
   * 表单字段名。**只读展示时不给** —— 那时它不在任何 `<form>` 里，报一个名字上去
   * 只会让人以为这个值会被提交。
   */
  name?: string;
  value: string;
  onChange: (next: string) => void;
  /** `null` 表示按纯文本处理，不做高亮。 */
  language: string | null;
  rows?: number;
  /** 给读屏软件的名字。这一层没有可见的 `<label>` 与它配对时用它。 */
  label: string;
  placeholder?: string;
  disabled?: boolean;
}) {
  const preRef = React.useRef<HTMLPreElement>(null);
  const areaRef = React.useRef<HTMLTextAreaElement>(null);

  const highlighted = React.useMemo(() => {
    if (language === null || value === "") return null;

    try {
      return renderNodes(
        (lowlight.highlight(language, value) as unknown as { children: HastNode[] })
          .children,
      );
    } catch {
      /*
        兜底：高亮失败就退回不带颜色的纯文本。

        「值」是站主要保存的东西，而高亮只是看着舒服。为了一个语法定义里的边界情况把
        输入框整个变成错误边界，是把装饰性的东西摆在了功能前面。
      */
      return null;
    }
  }, [language, value]);

  /*
    两层各自滚动的话，滚动位置必须同步 —— 否则滚一下文字就错位了。

    只在高亮层存在时才需要（纯文本模式下面只有一个普通的 textarea）。用 `overflow-hidden`
    的 `<pre>` 也能被程序化地设置 `scrollTop`，所以不需要给它显示滚动条。
  */
  function syncScroll() {
    const area = areaRef.current;
    const pre = preRef.current;
    if (!area || !pre) return;

    pre.scrollTop = area.scrollTop;
    pre.scrollLeft = area.scrollLeft;
  }

  const shared =
    "p-3 font-mono text-[13px] leading-6 break-words whitespace-pre-wrap";

  return (
    <div
      data-slot="code-field"
      className={`relative rounded-lg border border-input bg-card shadow-[0_1px_2px_rgba(0,0,0,0.05)] transition-colors focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50 dark:bg-input/30 dark:shadow-none ${
        disabled ? "cursor-not-allowed bg-muted/40 opacity-70" : ""
      }`}
    >
      {highlighted ? (
        <pre
          ref={preRef}
          aria-hidden
          className={`pointer-events-none absolute inset-0 overflow-hidden ${shared}`}
        >
          {highlighted}
          {/*
            末尾补一个换行。textarea 的内容以换行结尾时，光标会停在多出来的那一空行上，
            而 `<pre>` 不会凭空多出这一行 —— 不补的话，最后一行的高亮会比输入的字高
            一行，越靠后越明显。
          */}
          {"\n"}
        </pre>
      ) : null}

      <textarea
        ref={areaRef}
        id={id}
        name={name}
        value={value}
        rows={rows}
        spellCheck={false}
        autoComplete="off"
        autoCapitalize="off"
        aria-label={label}
        placeholder={placeholder}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
        onScroll={highlighted ? syncScroll : undefined}
        /*
          有高亮层时文字透明，只留光标 —— 颜色由下面那层画。没有高亮层时正常显示，
          否则会得到一个「打进去什么都看不见」的输入框。
        */
        style={highlighted ? { caretColor: "var(--foreground)" } : undefined}
        className={`relative block w-full resize-y bg-transparent outline-none ${shared} ${
          highlighted ? "text-transparent" : "text-foreground"
        } placeholder:text-muted-foreground/60`}
      />
    </div>
  );
}
