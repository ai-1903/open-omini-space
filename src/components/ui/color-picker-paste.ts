import { oklchToRgb } from "./color-picker-math";

export type ColorPasteContext = "hex" | "rgb" | "lch" | "alpha";

export type SmartColorPasteResult =
  | {
      ok: true;
      r: number;
      g: number;
      b: number;
      a?: number;
      isAdvanced: boolean;
      formatLabel: string;
    }
  | {
      ok: false;
      isAdvanced: boolean;
      reason: string;
    };

const clamp = (value: number, low: number, high: number) =>
  Math.min(high, Math.max(low, value));

function parseHexToken(token: string): { r: number; g: number; b: number; a?: number } | null {
  const match = /^#?([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(token.trim());
  if (!match) return null;

  let hex = match[1];
  if (hex.length === 3 || hex.length === 4) {
    hex = hex
      .split("")
      .map((part) => part + part)
      .join("");
  }

  return {
    r: Number.parseInt(hex.slice(0, 2), 16),
    g: Number.parseInt(hex.slice(2, 4), 16),
    b: Number.parseInt(hex.slice(4, 6), 16),
    a: hex.length === 8 ? Number.parseInt(hex.slice(6, 8), 16) / 255 : undefined,
  };
}

function findEmbeddedHex(raw: string): { r: number; g: number; b: number; a?: number } | null {
  const hashFirst = raw.match(/#([0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4})\b/i);
  if (hashFirst) {
    const parsed = parseHexToken(hashFirst[0]);
    if (parsed) return parsed;
  }

  const bareHex = raw.match(/\b([0-9a-f]{8}|[0-9a-f]{6})\b/i);
  if (bareHex && /[a-f]/i.test(bareHex[1])) {
    const parsed = parseHexToken(bareHex[1]);
    if (parsed) return parsed;
  }

  return null;
}

function parseAlphaToken(value: number, hasPercent: boolean): number {
  if (hasPercent || value > 1) return clamp(value / 100, 0, 1);
  return clamp(value, 0, 1);
}

type NumToken = { raw: string; value: number; hasPercent: boolean };

function extractNumericSequences(raw: string): NumToken[][] {
  const lines = raw.split(/\r?\n/);
  const sequences: NumToken[][] = [];

  for (const line of lines) {
    const matches = Array.from(line.matchAll(/(\d+(?:\.\d+)?)(%?)/g));
    if (matches.length >= 3) {
      sequences.push(
        matches.map((m) => ({
          raw: m[0],
          value: Number(m[1]),
          hasPercent: m[2] === "%",
        })),
      );
    }
  }

  const allMatches = Array.from(raw.matchAll(/(\d+(?:\.\d+)?)(%?)/g));
  if (allMatches.length >= 3) {
    sequences.push(
      allMatches.map((m) => ({
        raw: m[0],
        value: Number(m[1]),
        hasPercent: m[2] === "%",
      })),
    );
  }

  return sequences;
}

function isLikelyFractionalOklch(tokens: NumToken[]): boolean {
  if (tokens.length < 3) return false;
  const [t0, t1, t2] = tokens;
  const hasDecimal = !Number.isInteger(t0.value) || !Number.isInteger(t1.value) || !Number.isInteger(t2.value);
  return hasDecimal && t0.value <= 1 && t1.value <= 0.6 && !t1.hasPercent && !t2.hasPercent && t2.value <= 360;
}

function parseRgbTuple(tokens: NumToken[]): { r: number; g: number; b: number; a?: number } | null {
  for (let i = 0; i <= tokens.length - 3; i++) {
    const slice = tokens.slice(i, i + 4);
    if (isLikelyFractionalOklch(slice)) continue;
    const [t0, t1, t2] = slice;
    if (t0.hasPercent || t1.hasPercent || t2.hasPercent) continue;
    if (
      t0.value >= 0 && t0.value <= 255 &&
      t1.value >= 0 && t1.value <= 255 &&
      t2.value >= 0 && t2.value <= 255
    ) {
      const t3 = tokens[i + 3];
      const a =
        t3 && (t3.hasPercent ? t3.value >= 0 && t3.value <= 100 : t3.value >= 0 && t3.value <= 1)
          ? parseAlphaToken(t3.value, t3.hasPercent)
          : undefined;
      return { r: t0.value, g: t1.value, b: t2.value, a };
    }
  }
  return null;
}

function parseLchTuple(tokens: NumToken[]): { r: number; g: number; b: number; a?: number } | null {
  for (let i = 0; i <= tokens.length - 3; i++) {
    const [t0, t1, t2] = [tokens[i], tokens[i + 1], tokens[i + 2]];
    if (t1.hasPercent || t2.hasPercent) continue;
    const lNorm = t0.hasPercent
      ? t0.value / 100
      : t0.value > 1 && t0.value <= 100
        ? t0.value / 100
        : t0.value;
    if (lNorm < 0 || lNorm > 1) continue;
    if (t1.value < 0 || t1.value > 0.6) continue;
    if (t2.value < 0 || t2.value > 360) continue;

    const mapped = oklchToRgb({ l: lNorm, c: t1.value, h: t2.value });
    const t3 = tokens[i + 3];
    const a =
      t3 && (t3.hasPercent ? t3.value >= 0 && t3.value <= 100 : t3.value >= 0 && t3.value <= 1)
        ? parseAlphaToken(t3.value, t3.hasPercent)
        : undefined;
    return {
      r: clamp(Math.round(mapped.rgb.r), 0, 255),
      g: clamp(Math.round(mapped.rgb.g), 0, 255),
      b: clamp(Math.round(mapped.rgb.b), 0, 255),
      a,
    };
  }
  return null;
}

/**
 * 解析颜色输入框中的粘贴内容，支持带换行/说明杂质的文本、无 # 十六进制与跨格式粘贴。
 */
export function parseSmartColorPaste(
  raw: string,
  context: ColorPasteContext,
): SmartColorPasteResult {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: false, isAdvanced: false, reason: "剪贴板为空。" };
  }

  // 单个数字直接粘贴到单通道（例如 R / G / B / L / C / H / A）时走常规编辑
  if (context !== "hex" && /^\d+(?:\.\d+)?%?$/.test(trimmed)) {
    return { ok: false, isAdvanced: false, reason: "" };
  }

  // 纯十六进制直接粘贴到 HEX 框时不弹额外 Toast（含无 # 的 6 位/8 位十六进制）
  if (context === "hex") {
    const plainHex = parseHexToken(trimmed);
    if (plainHex) {
      return {
        ok: true,
        ...plainHex,
        isAdvanced: false,
        formatLabel: "十六进制色值",
      };
    }
  }

  const hasNoise = /[\r\n]/.test(raw) || /[^0-9a-fA-F#.,%\s()/:;-]/.test(trimmed);

  // 显式函数声明优先（rgb(...) / rgba(...) / oklch(...)）
  const funcOklch = /oklch\(\s*([\d.]+%?)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:\s*\/\s*([\d.]+%?))?\s*\)/i.exec(raw);
  if (funcOklch) {
    const lHasPct = funcOklch[1].endsWith("%");
    const lNum = Number.parseFloat(funcOklch[1]);
    const cNum = Number.parseFloat(funcOklch[2]);
    const hNum = Number.parseFloat(funcOklch[3]);
    const tuple = parseLchTuple([
      { raw: funcOklch[1], value: lNum, hasPercent: lHasPct },
      { raw: funcOklch[2], value: cNum, hasPercent: false },
      { raw: funcOklch[3], value: hNum, hasPercent: false },
      ...(funcOklch[4]
        ? [{
            raw: funcOklch[4],
            value: Number.parseFloat(funcOklch[4]),
            hasPercent: funcOklch[4].endsWith("%"),
          }]
        : []),
    ]);
    if (tuple) {
      return { ok: true, ...tuple, isAdvanced: true, formatLabel: "OKLCH 色值" };
    }
  }

  const funcRgb = /rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,\s/]+([\d.]+%?))?\s*\)/i.exec(raw);
  if (funcRgb) {
    const tuple = parseRgbTuple([
      { raw: funcRgb[1], value: Number(funcRgb[1]), hasPercent: false },
      { raw: funcRgb[2], value: Number(funcRgb[2]), hasPercent: false },
      { raw: funcRgb[3], value: Number(funcRgb[3]), hasPercent: false },
      ...(funcRgb[4]
        ? [{
            raw: funcRgb[4],
            value: Number.parseFloat(funcRgb[4]),
            hasPercent: funcRgb[4].endsWith("%"),
          }]
        : []),
    ]);
    if (tuple) {
      return { ok: true, ...tuple, isAdvanced: true, formatLabel: "RGB 色值" };
    }
  }

  // 在 RGB / LCH 框中直接粘贴或内嵌了十六进制色值
  const directOrEmbeddedHex = parseHexToken(trimmed) ?? findEmbeddedHex(raw);
  if (directOrEmbeddedHex && (context !== "hex" || hasNoise)) {
    return {
      ok: true,
      ...directOrEmbeddedHex,
      isAdvanced: true,
      formatLabel: "十六进制色值",
    };
  }

  // 在文本行中识别三通道数字元组（如 "234 19 0" 或 "0.6016 0.205 24.26" 或 "60.16% 0.205 24.26"）
  const sequences = extractNumericSequences(raw);
  const tryOrder: Array<"rgb" | "lch"> =
    context === "lch" ? ["lch", "rgb"] : ["rgb", "lch"];

  for (const kind of tryOrder) {
    for (const seq of sequences) {
      const parsed = kind === "lch" ? parseLchTuple(seq) : parseRgbTuple(seq);
      if (parsed) {
        return {
          ok: true,
          ...parsed,
          isAdvanced: true,
          formatLabel: kind === "lch" ? "OKLCH 三通道色值" : "RGB 三通道色值",
        };
      }
    }
  }

  const isAdvanced =
    hasNoise || trimmed.length > 8 || /[\s,/:]/.test(trimmed);
  return {
    ok: false,
    isAdvanced,
    reason: "未检测到有效的 HEX、RGB 或 OKLCH 色值。",
  };
}
