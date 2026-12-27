/**
 * 票券条码的内容：把票面元信息规范化后做稳定散列。
 *
 * 纯函数，不读数据库、不读环境变量、不依赖当前时间：同一张票在任何进程、任何渲染
 * 路径下得到同一个值。散列用 FNV-1a 64 位（BigInt 计算），不引入异步边界，服务端
 * 与浏览器结果一致。
 *
 * 交通类型决定条码制式：飞机用 PDF417（二维，容量大）；火车与船用 Code128（一维，
 * 票根窄条容易扫）；自驾无承运信息，不生成。无法识别的非空类型按未知回退
 * Code128 —— 生成一个可扫的条码，比静默地什么都不画更容易被发现问题。
 */

/** 条码制式。 */
export type TicketBarcodeKind = "pdf417" | "code128"

export type TicketBarcode = {
  kind: TicketBarcodeKind
  /** 条码内容。当前为票面元信息的散列值，大写十六进制，带固定前缀。 */
  value: string
}

/** 生成条码所需的票面字段；缺省或 null 表示该项无信息。 */
export type TicketBarcodeFields = {
  transportKind?: string | null
  carrier?: string | null
  code?: string | null
  departure?: string | null
  arrival?: string | null
  departAt?: string | null
  arriveAt?: string | null
}

/** 规范化后的交通类别。`unknown` 表示有值但认不出。 */
export type TicketTransportClass =
  | "flight"
  | "train"
  | "ship"
  | "driving"
  | "unknown"

const FLIGHT_ALIASES = new Set([
  "flight",
  "plane",
  "airplane",
  "air",
  "航班",
  "飞机",
])

const TRAIN_ALIASES = new Set([
  "train",
  "rail",
  "railway",
  "火车",
  "高铁",
  "动车",
])

const SHIP_ALIASES = new Set([
  "ship",
  "ferry",
  "boat",
  "vessel",
  "cruise",
  "船",
  "轮船",
  "邮轮",
])

const DRIVING_ALIASES = new Set([
  "driving",
  "drive",
  "car",
  "road",
  "roadtrip",
  "self-drive",
  "selfdrive",
  "自驾",
])

/**
 * 把交通类型收敛为四类加未知。
 *
 * 数据库枚举当前只有 train / flight；船与自驾是票面语义上的扩展，按别名接受，
 * 将来枚举扩充时不必改此处。空值返回 `null`（无票面信息，不生成条码）。
 */
export function ticketTransportClass(
  transportKind: string | null | undefined,
): TicketTransportClass | null {
  if (transportKind === null || transportKind === undefined) return null

  const normalized = transportKind.normalize("NFKC").trim().toLowerCase()
  if (normalized === "") return null

  if (FLIGHT_ALIASES.has(normalized)) return "flight"
  if (TRAIN_ALIASES.has(normalized)) return "train"
  if (SHIP_ALIASES.has(normalized)) return "ship"
  if (DRIVING_ALIASES.has(normalized)) return "driving"

  return "unknown"
}

/** 某类交通用的条码制式；自驾返回 `null`。 */
function barcodeKindFor(
  transport: TicketTransportClass | null,
): TicketBarcodeKind | null {
  if (transport === null || transport === "driving") return null
  if (transport === "flight") return "pdf417"

  return "code128"
}

/**
 * 文本规范化：全半角统一、去首尾空白、连续空白压成一个空格、转小写。
 *
 * 转小写让「同一个航班号只差大小写」得到同一个散列值；时间串保持原样，避免按本地
 * 时区解析后跨进程不一致。
 */
function normalizeText(value: string | null | undefined): string {
  if (value === null || value === undefined) return ""

  return value
    .normalize("NFKC")
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase()
}

/** FNV-1a 32 位单趟。结果为无符号整数。 */
function fnv1a32(text: string, basis: number): number {
  let hash = basis >>> 0

  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }

  return hash >>> 0
}

/**
 * 票面元信息的稳定散列：两趟 FNV-1a 32 位（不同基点）拼成 16 位十六进制。
 *
 * 不用 64 位 BigInt：项目编译目标是 ES2017，BigInt 字面量不可用；也不引 Web Crypto
 * —— 摘要接口是异步的，会把条码生成变成带着 Promise 的渲染路径。两趟不同基点足以
 * 让相同字段得到相同值、字段变化得到不同值，标识用途不追求密码学强度。
 *
 * 按 UTF-16 码元混合，结果与运行环境无关。
 */
export function hashTicketMetadata(fields: TicketBarcodeFields): string {
  const canonical = [
    `transport=${normalizeText(fields.transportKind)}`,
    `carrier=${normalizeText(fields.carrier)}`,
    `code=${normalizeText(fields.code)}`,
    `departure=${normalizeText(fields.departure)}`,
    `arrival=${normalizeText(fields.arrival)}`,
    `departAt=${normalizeText(fields.departAt)}`,
    `arriveAt=${normalizeText(fields.arriveAt)}`,
  ].join("\u001f")

  const high = fnv1a32(canonical, 0x811c9dc5)
  const low = fnv1a32(canonical, 0x01000193)

  return [high, low]
    .map((part) => part.toString(16).padStart(8, "0").toUpperCase())
    .join("")
}

/**
 * 一张票的条码内容。无交通信息或为自驾时返回 `null`。
 */
export function ticketBarcode(fields: TicketBarcodeFields): TicketBarcode | null {
  const transport = ticketTransportClass(fields.transportKind)
  const kind = barcodeKindFor(transport)

  if (kind === null) return null

  return {
    kind,
    value: `TKT${hashTicketMetadata(fields)}`,
  }
}
