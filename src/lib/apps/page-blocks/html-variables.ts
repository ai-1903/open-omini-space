import { needsCjkLatinSpace } from "@/lib/text-spacing";

import type { PageHtmlBlock } from "./contract";

const VARIABLE = /\{\{\s*([\p{L}_][\p{L}\p{N}_]{0,63})\s*\}\}/gu;

export function parseHtmlVariables(value: unknown): Record<string, string> | undefined | null {
  if (value === undefined) return undefined;
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;

  const entries: Array<[string, string]> = [];
  for (const [name, text] of Object.entries(value)) {
    if (!/^[\p{L}_][\p{L}\p{N}_]{0,63}$/u.test(name) || typeof text !== "string") return null;
    entries.push([name, text]);
  }
  return Object.fromEntries(entries);
}

export function readHtmlVariable(variables: PageHtmlBlock["variables"], name: string): string {
  return variables && Object.hasOwn(variables, name) ? variables[name] ?? "" : "";
}

function visitHtmlText(html: string, visit: (node: Text) => void): string {
  if (!html.includes("{{")) return html;

  const template = document.createElement("template");
  template.innerHTML = html;
  const walker = document.createTreeWalker(template.content, NodeFilter.SHOW_TEXT);
  let changed = false;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.parentElement?.closest("script, style, noscript, xmp, iframe, noembed, noframes, plaintext")) continue;
    const before = node.nodeValue;
    visit(node as Text);
    changed ||= node.nodeValue !== before;
  }
  return changed ? template.innerHTML : html;
}

export function findHtmlVariables(block: Pick<PageHtmlBlock, "html" | "js">): string[] {
  const names = new Set<string>();
  function collect(source: string): void {
    for (const [, name] of source.matchAll(VARIABLE)) names.add(name);
  }
  visitHtmlText(block.html, (node) => collect(node.data));
  collect(block.js);
  return [...names];
}

function boundarySpace(left: string, right: string): string {
  return needsCjkLatinSpace(left, right) ? " " : "";
}

export function renderHtmlVariables(html: string, variables: PageHtmlBlock["variables"]): string {
  return visitHtmlText(html, (node) => {
    let result = "";
    let end = 0;
    for (const match of node.data.matchAll(VARIABLE)) {
      const [placeholder, name] = match;
      const literal = node.data.slice(end, match.index);
      result += (end ? boundarySpace(result, literal) : "") + literal;
      const value = readHtmlVariable(variables, name);
      result += boundarySpace(result, value) + value;
      end = match.index + placeholder.length;
    }
    if (end) {
      const tail = node.data.slice(end);
      node.data = result + boundarySpace(result, tail) + tail;
    }
  });
}

export function bindJsVariables(js: string, variables: PageHtmlBlock["variables"]) {
  const values = new Map<string, number>();
  const occupied = new Set(js.match(/__blockVariables[0-9]+/g));
  let index = 0;
  while (occupied.has(`__blockVariables${index}`)) index++;
  const binding = `__blockVariables${index}`;

  const source = js.replace(VARIABLE, (_, name: string) => {
    if (!values.has(name)) values.set(name, values.size);
    return `(${binding}[${values.get(name)}])`;
  });

  if (!values.size) return { source, declaration: "" };
  const data = JSON.stringify([...values.keys()].map((name) => readHtmlVariable(variables, name)));
  // 变量值只进入独立的数据声明，且不能结束外层 script 元素。
  return { source, declaration: `const ${binding} = ${data.replace(/</g, "\\u003c")};` };
}
