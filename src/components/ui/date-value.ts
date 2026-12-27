/**
 * 日期值的字符串约定与转换。
 *
 * 取值形状固定为 `YYYY-MM-DD`，解析与格式化都按本地时区进行，避免 `new Date(str)`
 * 把日期当成 UTC 午夜后在本机时区跨日。本模块不依赖 DOM，可与选择器分开测试。
 */

/** 取值格式：`YYYY-MM-DD`。 */
export type DateValue = string

const VALUE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/

/** 把 `YYYY-MM-DD` 解析成本地零点的日期；形状不对给 `null`。 */
export function parseDateValue(value: string): Date | null {
  const match = VALUE_PATTERN.exec(value.trim())
  if (!match) return null

  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])]
  const date = new Date(year, month - 1, day)

  /*
    月、日越界时 Date 会把值滚到下一个月，例如 13 月与实际日期不同。只有三个字段
    与输入一致时才算有效日期。
  */
  if (
    Number.isNaN(date.getTime())
    || date.getFullYear() !== year
    || date.getMonth() !== month - 1
    || date.getDate() !== day
  ) {
    return null
  }

  return date
}

/** 把日期写成 `YYYY-MM-DD`。 */
export function formatDateValue(date: Date): DateValue {
  const month = String(date.getMonth() + 1).padStart(2, "0")
  const day = String(date.getDate()).padStart(2, "0")

  return `${String(date.getFullYear()).padStart(4, "0")}-${month}-${day}`
}

/** 今天，按本地时区取零点。 */
export function todayDateValue(): Date {
  const now = new Date()

  return new Date(now.getFullYear(), now.getMonth(), now.getDate())
}

/** 日期时间取值格式：`YYYY-MM-DDTHH:mm`（本地时间，不带时区）。 */
export type DateTimeValue = string

const DATETIME_PATTERN = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/

export type DateTimeParts = {
  /** 本地零点的日期。 */
  date: Date
  hours: number
  minutes: number
}

/**
 * 把 `YYYY-MM-DDTHH:mm` 解析成本地日期与时分；秒部分允许存在但会丢弃。
 * 形状不对或日期越界时给 `null`。
 */
export function parseDateTimeValue(value: string): DateTimeParts | null {
  const match = DATETIME_PATTERN.exec(value.trim())
  if (!match) return null

  const date = parseDateValue(`${match[1]}-${match[2]}-${match[3]}`)
  if (date === null) return null

  const hours = Number(match[4])
  const minutes = Number(match[5])

  if (hours > 23 || minutes > 59) return null

  return { date, hours, minutes }
}

/** 把日期与时分写成 `YYYY-MM-DDTHH:mm`。 */
export function formatDateTimeValue(
  date: Date,
  hours: number,
  minutes: number,
): DateTimeValue {
  const pad = (value: number) => String(value).padStart(2, "0")

  return `${formatDateValue(date)}T${pad(hours)}:${pad(minutes)}`
}
