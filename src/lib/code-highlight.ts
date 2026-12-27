import { $createCodeHighlightNode, DEFAULT_CODE_LANGUAGE, type CodeNode } from "@lexical/code";
import arduino from "highlight.js/lib/languages/arduino";
import bash from "highlight.js/lib/languages/bash";
import c from "highlight.js/lib/languages/c";
import clojure from "highlight.js/lib/languages/clojure";
import cmake from "highlight.js/lib/languages/cmake";
import cpp from "highlight.js/lib/languages/cpp";
import crystal from "highlight.js/lib/languages/crystal";
import csharp from "highlight.js/lib/languages/csharp";
import css from "highlight.js/lib/languages/css";
import dart from "highlight.js/lib/languages/dart";
import diff from "highlight.js/lib/languages/diff";
import dockerfile from "highlight.js/lib/languages/dockerfile";
import dos from "highlight.js/lib/languages/dos";
import elixir from "highlight.js/lib/languages/elixir";
import elm from "highlight.js/lib/languages/elm";
import erlang from "highlight.js/lib/languages/erlang";
import fortran from "highlight.js/lib/languages/fortran";
import fsharp from "highlight.js/lib/languages/fsharp";
import go from "highlight.js/lib/languages/go";
import graphql from "highlight.js/lib/languages/graphql";
import groovy from "highlight.js/lib/languages/groovy";
import haskell from "highlight.js/lib/languages/haskell";
import http from "highlight.js/lib/languages/http";
import ini from "highlight.js/lib/languages/ini";
import java from "highlight.js/lib/languages/java";
import javascript from "highlight.js/lib/languages/javascript";
import json from "highlight.js/lib/languages/json";
import julia from "highlight.js/lib/languages/julia";
import kotlin from "highlight.js/lib/languages/kotlin";
import latex from "highlight.js/lib/languages/latex";
import less from "highlight.js/lib/languages/less";
import lua from "highlight.js/lib/languages/lua";
import makefile from "highlight.js/lib/languages/makefile";
import markdown from "highlight.js/lib/languages/markdown";
import matlab from "highlight.js/lib/languages/matlab";
import nginx from "highlight.js/lib/languages/nginx";
import nim from "highlight.js/lib/languages/nim";
import nix from "highlight.js/lib/languages/nix";
import objectivec from "highlight.js/lib/languages/objectivec";
import ocaml from "highlight.js/lib/languages/ocaml";
import perl from "highlight.js/lib/languages/perl";
import php from "highlight.js/lib/languages/php";
import plaintext from "highlight.js/lib/languages/plaintext";
import powershell from "highlight.js/lib/languages/powershell";
import protobuf from "highlight.js/lib/languages/protobuf";
import python from "highlight.js/lib/languages/python";
import r from "highlight.js/lib/languages/r";
import ruby from "highlight.js/lib/languages/ruby";
import rust from "highlight.js/lib/languages/rust";
import scala from "highlight.js/lib/languages/scala";
import scss from "highlight.js/lib/languages/scss";
import sql from "highlight.js/lib/languages/sql";
import swift from "highlight.js/lib/languages/swift";
import typescript from "highlight.js/lib/languages/typescript";
import vbnet from "highlight.js/lib/languages/vbnet";
import xml from "highlight.js/lib/languages/xml";
import yaml from "highlight.js/lib/languages/yaml";
import type { LanguageFn } from "highlight.js";
import { createLowlight } from "lowlight";
import {
  $createLineBreakNode,
  $createTabNode,
  tokenizeRawText,
  type LexicalNode,
} from "lexical";
import * as React from "react";

import epl from "./code-languages/epl";

/**
 * 站点统一的代码高亮与语言注册中心。
 *
 * 后台编辑器、前台 Lexical 渲染、Markdown 渲染与后台值输入框共用同一套
 * highlight.js 语法定义与 lowlight 引擎，避免不同路径出现配色差异。
 */

const GRAMMARS: Readonly<Record<string, LanguageFn>> = {
  arduino,
  bash,
  c,
  clojure,
  cmake,
  cpp,
  crystal,
  csharp,
  css,
  dart,
  diff,
  dockerfile,
  dos,
  elixir,
  elm,
  epl,
  erlang,
  fortran,
  fsharp,
  go,
  graphql,
  groovy,
  haskell,
  http,
  ini,
  java,
  javascript,
  json,
  julia,
  kotlin,
  latex,
  less,
  lua,
  makefile,
  markdown,
  matlab,
  nginx,
  nim,
  nix,
  objectivec,
  ocaml,
  perl,
  php,
  plaintext,
  powershell,
  protobuf,
  python,
  r,
  ruby,
  rust,
  scala,
  scss,
  sql,
  swift,
  typescript,
  vbnet,
  xml,
  yaml,
};

type LanguageDefinition = {
  readonly value: string;
  readonly label: string;
  /** 下游 lowlight 语法键；省略时与 value 相同。 */
  readonly highlightLanguage?: string;
  readonly aliases?: readonly string[];
};

const LANGUAGE_DEFINITIONS: readonly LanguageDefinition[] = [
  { value: "arduino", label: "Arduino", aliases: ["ino"] },
  { value: "bash", label: "Bash / Shell", aliases: ["sh", "shell", "zsh"] },
  { value: "batch", label: "Batch", highlightLanguage: "dos", aliases: ["bat", "cmd", "dos"] },
  { value: "c", label: "C", aliases: ["h"] },
  { value: "csharp", label: "C#", aliases: ["cs", "c#"] },
  { value: "cpp", label: "C++", aliases: ["cc", "c++", "hpp", "hh", "hxx", "cxx"] },
  { value: "cmake", label: "CMake", aliases: ["cmake.in"] },
  { value: "css", label: "CSS" },
  { value: "clojure", label: "Clojure", aliases: ["clj", "edn"] },
  { value: "crystal", label: "Crystal", aliases: ["cr"] },
  { value: "dart", label: "Dart" },
  { value: "diff", label: "Diff", aliases: ["patch"] },
  { value: "dockerfile", label: "Dockerfile", aliases: ["docker"] },
  { value: "epl", label: "EPL (易语言)", aliases: ["eyuyan", "易语言"] },
  { value: "elixir", label: "Elixir", aliases: ["ex", "exs"] },
  { value: "elm", label: "Elm" },
  { value: "erlang", label: "Erlang", aliases: ["erl"] },
  { value: "fsharp", label: "F#", aliases: ["fs", "f#"] },
  { value: "fortran", label: "Fortran", aliases: ["f90", "f95"] },
  { value: "go", label: "Go", aliases: ["golang"] },
  { value: "graphql", label: "GraphQL", aliases: ["gql"] },
  { value: "groovy", label: "Groovy" },
  { value: "xml", label: "HTML / XML", aliases: ["html", "xhtml", "svg", "xsl", "xsd", "rss", "atom", "plist"] },
  { value: "http", label: "HTTP", aliases: ["https"] },
  { value: "haskell", label: "Haskell", aliases: ["hs"] },
  { value: "ini", label: "INI / TOML", aliases: ["toml", "properties", "conf"] },
  { value: "java", label: "Java", aliases: ["jsp"] },
  { value: "javascript", label: "JavaScript", aliases: ["js", "mjs", "cjs"] },
  { value: "json", label: "JSON", aliases: ["jsonc", "json5"] },
  { value: "jsx", label: "JSX", highlightLanguage: "javascript" },
  { value: "julia", label: "Julia" },
  { value: "kotlin", label: "Kotlin", aliases: ["kt", "kts", "ktm", "ktx"] },
  { value: "latex", label: "LaTeX", aliases: ["tex"] },
  { value: "less", label: "Less" },
  { value: "lua", label: "Lua", aliases: ["pluto"] },
  { value: "makefile", label: "Makefile", aliases: ["mk", "mak", "make"] },
  { value: "markdown", label: "Markdown", aliases: ["md", "mkdown", "mkd"] },
  { value: "matlab", label: "MATLAB" },
  { value: "nginx", label: "Nginx", aliases: ["nginxconf"] },
  { value: "nim", label: "Nim" },
  { value: "nix", label: "Nix", aliases: ["nixos"] },
  { value: "ocaml", label: "OCaml", aliases: ["ml"] },
  { value: "objectivec", label: "Objective-C", aliases: ["objc", "obj-c", "mm", "m"] },
  { value: "php", label: "PHP" },
  { value: "perl", label: "Perl", aliases: ["pl", "pm"] },
  { value: "plaintext", label: "Plain Text", aliases: ["plain", "text", "txt"] },
  { value: "powershell", label: "PowerShell", aliases: ["ps", "ps1", "pwsh"] },
  { value: "protobuf", label: "Protobuf", aliases: ["proto"] },
  { value: "python", label: "Python", aliases: ["py", "gyp", "ipython"] },
  { value: "r", label: "R" },
  { value: "ruby", label: "Ruby", aliases: ["rb", "gemspec", "podspec", "thor"] },
  { value: "rust", label: "Rust", aliases: ["rs"] },
  { value: "scala", label: "Scala" },
  { value: "scss", label: "SCSS" },
  { value: "sql", label: "SQL" },
  { value: "swift", label: "Swift" },
  { value: "tsx", label: "TSX", highlightLanguage: "typescript" },
  { value: "typescript", label: "TypeScript", aliases: ["ts", "mts", "cts"] },
  { value: "vbnet", label: "VB.NET", aliases: ["vb"] },
  { value: "yaml", label: "YAML", aliases: ["yml"] },
];

const lowlight = createLowlight();

lowlight.register(GRAMMARS);
lowlight.registerAlias({
  bash: ["shell"],
  plaintext: ["plain"],
});

for (const definition of LANGUAGE_DEFINITIONS) {
  if (definition.aliases === undefined || definition.aliases.length === 0) continue;
  lowlight.registerAlias(highlightLanguageOf(definition), [...definition.aliases]);
}

function highlightLanguageOf(definition: LanguageDefinition): string {
  return definition.highlightLanguage ?? definition.value;
}

function normalizeLanguageKey(language: string): string {
  return language.trim().toLowerCase().replace(/^language-/, "");
}

const VALUE_TO_HIGHLIGHT = new Map<string, string>();
const VALUE_TO_LABEL = new Map<string, string>();
const ALIAS_TO_HIGHLIGHT = new Map<string, string>();
const ALIAS_TO_LABEL = new Map<string, string>();

for (const definition of LANGUAGE_DEFINITIONS) {
  const key = normalizeLanguageKey(definition.value);
  VALUE_TO_HIGHLIGHT.set(key, highlightLanguageOf(definition));
  VALUE_TO_LABEL.set(key, definition.label);
}

for (const definition of LANGUAGE_DEFINITIONS) {
  for (const alias of definition.aliases ?? []) {
    const key = normalizeLanguageKey(alias);
    if (VALUE_TO_HIGHLIGHT.has(key) || ALIAS_TO_HIGHLIGHT.has(key)) continue;
    ALIAS_TO_HIGHLIGHT.set(key, highlightLanguageOf(definition));
    ALIAS_TO_LABEL.set(key, definition.label);
  }
}

function resolveHighlightLanguage(language: string): string {
  const key = normalizeLanguageKey(language);
  return VALUE_TO_HIGHLIGHT.get(key) ?? ALIAS_TO_HIGHLIGHT.get(key) ?? key;
}

function isPlainLanguage(language: string): boolean {
  return (
    language === "" ||
    language === "plain" ||
    language === "plaintext" ||
    language === "text" ||
    language === "txt"
  );
}

/**
 * 语言下拉选项，按 label 忽略大小写后严格 A–Z 排序。
 */
export const CODE_LANGUAGE_OPTIONS: readonly [value: string, label: string][] = [
  ...LANGUAGE_DEFINITIONS,
]
  .sort((left, right) => {
    const leftKey = left.label.toLowerCase();
    const rightKey = right.label.toLowerCase();
    if (leftKey < rightKey) return -1;
    if (leftKey > rightKey) return 1;
    return 0;
  })
  .map((definition): [string, string] => [definition.value, definition.label]);

/**
 * 任意语言值或别名映射为界面可读名称。
 */
export function getCodeLanguageFriendlyName(language: string): string {
  const key = normalizeLanguageKey(language);
  if (key === "") return language;
  return VALUE_TO_LABEL.get(key) ?? ALIAS_TO_LABEL.get(key) ?? language;
}

/**
 * 从 Markdown 代码块的 className 提取语言标识。
 */
export function languageFromCodeClassName(className?: string | null): string {
  const match = /(?:^|\s)language-([^\s]+)/.exec(className ?? "");
  return match ? match[1] : "";
}

/**
 * 供 Lexical 节点主题使用的 hljs 类名表。
 *
 * 节点 highlightType 使用 hljs 基础类名，主题直接把该类名映射到自身，
 * 与前台 span 及 globals.css 的 .hljs-* 规则保持一致。
 */
export const HLJS_THEME_CLASSES: readonly string[] = [
  "hljs-keyword",
  "hljs-doctag",
  "hljs-formula",
  "hljs-string",
  "hljs-regexp",
  "hljs-addition",
  "hljs-deletion",
  "hljs-number",
  "hljs-symbol",
  "hljs-bullet",
  "hljs-selector-attr",
  "hljs-selector-pseudo",
  "hljs-link",
  "hljs-comment",
  "hljs-quote",
  "hljs-meta",
  "hljs-preprocessor",
  "hljs-annotation",
  "hljs-attr",
  "hljs-attribute",
  "hljs-selector-class",
  "hljs-selector-id",
  "hljs-title",
  "hljs-section",
  "hljs-selector-tag",
  "hljs-type",
  "hljs-variable",
  "hljs-template-variable",
  "hljs-params",
  "hljs-built_in",
  "hljs-literal",
  "hljs-punctuation",
  "hljs-tag",
  "hljs-name",
  "hljs-property",
  "hljs-operator",
  "hljs-subst",
  "hljs-template-tag",
  "hljs-emphasis",
  "hljs-strong",
];

export const CODE_HIGHLIGHT_THEME: Record<string, string> = Object.fromEntries(
  HLJS_THEME_CLASSES.map((className) => [className, className]),
);

type HastNode = {
  type: string;
  value?: string;
  properties?: Record<string, unknown>;
  children?: HastNode[];
};

function classNameOf(node: HastNode): string | undefined {
  const raw = node.properties?.className;
  if (Array.isArray(raw)) {
    return raw.filter((value): value is string => typeof value === "string").join(" ");
  }
  if (typeof raw === "string") return raw;
  return undefined;
}

function hljsClassOf(node: HastNode): string | undefined {
  const className = classNameOf(node);
  if (className === undefined) return undefined;
  return className.split(/\s+/).find((name) => name.startsWith("hljs-"));
}

function renderHastNodes(nodes: readonly HastNode[], keyPrefix: string): React.ReactNode[] {
  return nodes.map((node, index) => {
    const key = `${keyPrefix}-${index}`;

    if (node.type === "text") {
      return React.createElement(React.Fragment, { key }, node.value ?? "");
    }

    if (node.type === "element") {
      const children = renderHastNodes(node.children ?? [], key);
      return React.createElement(
        "span",
        { key, className: classNameOf(node) },
        ...children,
      );
    }

    return null;
  });
}

/**
 * 把源码渲染为带 hljs-* 类名的 React span 树，不产生任何 HTML 字符串。
 */
export function highlightCodeToNodes(
  source: string,
  language: string,
): React.ReactNode {
  const key = normalizeLanguageKey(language);

  if (source === "" || key === "" || isPlainLanguage(key)) return source;

  const resolved = resolveHighlightLanguage(key);
  if (isPlainLanguage(resolved)) return source;

  try {
    const root = lowlight.highlight(resolved, source) as unknown as {
      children?: HastNode[];
    };
    const children = root.children ?? [];
    if (children.length === 0) return source;
    return renderHastNodes(children, "hljs");
  } catch {
    return source;
  }
}

export type LowlightToken = {
  type: string;
  alias: string | string[];
  content: string | LowlightToken | (string | LowlightToken)[];
};

export type LowlightLexicalTokenizer = {
  defaultLanguage: string | null;
  tokenize(code: string, language?: string): (string | LowlightToken)[];
  $tokenize(codeNode: CodeNode, language?: string): LexicalNode[];
};

function hastToTokens(nodes: readonly HastNode[]): (string | LowlightToken)[] {
  const tokens: (string | LowlightToken)[] = [];

  for (const node of nodes) {
    if (node.type === "text") {
      const value = node.value ?? "";
      if (value !== "") tokens.push(value);
      continue;
    }

    if (node.type === "element") {
      const classList = (classNameOf(node) ?? "").split(/\s+/).filter(Boolean);
      const type =
        classList.find((name) => name.startsWith("hljs-")) ??
        classList[0] ??
        "hljs-plain";
      const contentTokens = hastToTokens(node.children ?? []);
      const content =
        contentTokens.length === 1 && typeof contentTokens[0] === "string"
          ? contentTokens[0]
          : contentTokens;

      tokens.push({
        type,
        alias: classList.filter((name) => !name.startsWith("hljs-")),
        content,
      });
    }
  }

  return tokens;
}

function appendPlainText(source: string, nodes: LexicalNode[]): void {
  tokenizeRawText(source, {
    linebreak: () => nodes.push($createLineBreakNode()),
    tab: () => nodes.push($createTabNode()),
    text: (part) => nodes.push($createCodeHighlightNode(part)),
  });
}

function appendHastAsLexical(
  hastNodes: readonly HastNode[],
  inheritedType: string | undefined,
  nodes: LexicalNode[],
): void {
  for (const node of hastNodes) {
    if (node.type === "text") {
      const value = node.value ?? "";
      if (value === "") continue;
      tokenizeRawText(value, {
        linebreak: () => nodes.push($createLineBreakNode()),
        tab: () => nodes.push($createTabNode()),
        text: (part) => nodes.push($createCodeHighlightNode(part, inheritedType)),
      });
      continue;
    }

    if (node.type === "element") {
      appendHastAsLexical(
        node.children ?? [],
        hljsClassOf(node) ?? inheritedType,
        nodes,
      );
    }
  }
}

/**
 * 构造供 Lexical CodeHighlightNode 使用的 lowlight 分词器。
 */
export function createLowlightLexicalTokenizer(): LowlightLexicalTokenizer {
  const defaultLanguage = DEFAULT_CODE_LANGUAGE;

  return {
    defaultLanguage,

    tokenize(code, language) {
      const key = normalizeLanguageKey(language || defaultLanguage || "");
      const resolved = resolveHighlightLanguage(key);

      if (code === "" || key === "" || isPlainLanguage(key) || isPlainLanguage(resolved)) {
        return [code];
      }

      try {
        const root = lowlight.highlight(resolved, code) as unknown as {
          children?: HastNode[];
        };
        return hastToTokens(root.children ?? []);
      } catch {
        return [code];
      }
    },

    $tokenize(codeNode, language) {
      const source = codeNode.getTextContent();
      const key = normalizeLanguageKey(language || defaultLanguage || "");
      const resolved = resolveHighlightLanguage(key);
      const nodes: LexicalNode[] = [];

      if (source === "" || key === "" || isPlainLanguage(key) || isPlainLanguage(resolved)) {
        appendPlainText(source, nodes);
        return nodes;
      }

      try {
        const root = lowlight.highlight(resolved, source) as unknown as {
          children?: HastNode[];
        };
        appendHastAsLexical(root.children ?? [], undefined, nodes);
        if (nodes.length === 0) appendPlainText(source, nodes);
      } catch {
        nodes.length = 0;
        appendPlainText(source, nodes);
      }

      return nodes;
    },
  };
}
