import { SaxesParser } from "saxes";

const SVG_NAMESPACE = "http://www.w3.org/2000/svg";
const MAX_LENGTH = 32_000;
const MAX_DEPTH = 64;

const allowedTags = new Set([
  "svg", "g", "defs", "linearGradient", "radialGradient", "stop", "clipPath",
  "mask", "pattern", "filter", "feGaussianBlur", "feColorMatrix", "feBlend",
  "feOffset", "feMerge", "feMergeNode", "path", "rect", "circle", "ellipse",
  "line", "polyline", "polygon", "text", "tspan", "title",
]);

const drawingTags = new Set([
  "path", "rect", "circle", "ellipse", "line", "polyline", "polygon",
]);
const textTags = new Set(["text", "tspan", "title"]);

const allowedAttributes = new Set([
  "id", "viewBox", "width", "height", "preserveAspectRatio", "x", "y", "x1", "x2",
  "y1", "y2", "cx", "cy", "r", "rx", "ry", "fx", "fy", "fr", "d", "points",
  "pathLength", "transform", "fill", "fill-opacity", "fill-rule", "stroke",
  "stroke-width", "stroke-opacity", "stroke-linecap", "stroke-linejoin",
  "stroke-miterlimit", "stroke-dasharray", "stroke-dashoffset", "opacity",
  "vector-effect", "gradientUnits", "gradientTransform", "spreadMethod", "offset",
  "stop-color", "stop-opacity", "clip-path", "clip-rule", "clipPathUnits", "mask",
  "maskUnits", "maskContentUnits", "patternUnits", "patternContentUnits",
  "patternTransform", "filter", "filterUnits", "primitiveUnits", "stdDeviation",
  "edgeMode", "type", "values", "mode", "in", "in2", "result", "dx", "dy",
  "color-interpolation-filters", "text-anchor", "dominant-baseline", "textLength",
  "lengthAdjust", "rotate", "font-size", "font-weight", "font-style", "letter-spacing",
]);

const referenceAttributes = new Set(["fill", "stroke", "filter", "clip-path", "mask"]);
const localReference = /^url\(\s*(["']?)(#[a-zA-Z_][\w.:-]*)\1\s*\)$/i;
const unsafeAttribute = /(?:javascript|vbscript|data|https?)\s*:|\/\/|[\\\u0000-\u001f\u007f]|\/\*/i;

function escapeText(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function sanitizeAttribute(name: string, value: string): string | null {
  if (!allowedAttributes.has(name) || unsafeAttribute.test(value)) return null;

  if (/url\s*\(/i.test(value)) {
    const reference = referenceAttributes.has(name) && localReference.exec(value.trim());
    return reference ? `url(${reference[2]})` : null;
  }

  return value;
}

/** 清洗后重新序列化，解析和输出均不依赖浏览器 DOM。 */
export function sanitizeHeroSvg(raw: string): string | null {
  if (typeof raw !== "string" || raw.length > MAX_LENGTH) return null;
  const source = raw.trim();
  if (!/^<svg(?=[\s>])/.test(source) || !/<\/svg\s*>$/.test(source)) return null;

  const parser = new SaxesParser({ xmlns: true });
  const output: string[] = [];
  const stack: (string | null)[] = [];
  let hasDrawing = false;
  let hasRoot = false;

  parser.on("opentag", (tag) => {
    if (stack.length >= MAX_DEPTH) throw new Error("SVG nesting limit");

    const isRoot = stack.length === 0;
    const parent = stack.at(-1);
    const svgTag = tag.prefix === "" && (tag.uri === "" || tag.uri === SVG_NAMESPACE);
    if (isRoot && (!svgTag || tag.name !== "svg")) throw new Error("Invalid SVG root");

    // title 是 HTML 解析器的集成点，只保留文字。
    if (!svgTag || !allowedTags.has(tag.name) || parent === null || parent === "title") {
      stack.push(null);
      return;
    }

    if (isRoot) hasRoot = true;
    if (drawingTags.has(tag.name)) hasDrawing = true;
    stack.push(tag.name);
    output.push(`<${tag.name}`);
    if (isRoot) output.push(` xmlns="${SVG_NAMESPACE}"`);

    for (const attribute of Object.values(tag.attributes)) {
      if (attribute.uri !== "" || attribute.prefix !== "") continue;
      const value = sanitizeAttribute(attribute.name, attribute.value);
      if (value !== null) output.push(` ${attribute.name}="${escapeText(value).replace(/"/g, "&quot;")}"`);
    }
    output.push(">");
  });

  parser.on("closetag", () => {
    const tag = stack.pop();
    if (tag) output.push(`</${tag}>`);
  });

  const appendText = (value: string) => {
    const parent = stack.at(-1);
    if (!parent || !textTags.has(parent)) return;
    if (parent !== "title" && value.trim()) hasDrawing = true;
    output.push(escapeText(value));
  };
  parser.on("text", appendText);
  parser.on("cdata", appendText);
  parser.on("doctype", () => { throw new Error("SVG document type is unsupported"); });

  try {
    parser.write(source).close();
    return hasRoot && hasDrawing ? output.join("") : null;
  } catch {
    return null;
  }
}
