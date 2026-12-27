import { COUNTRIES } from "./countries";

/*
  向导的客户端要用的两份清单。

  ⚠️ 为什么时区清单在**这里**算，而不是从服务端传下去

  `Intl.supportedValuesOf("timeZone")` 在服务端与浏览器上都是**同一个来源**
  （运行时自带的 IANA 数据），所以两边算出来是一样的 —— 没必要把 418 条
  字符串塞进 RSC 载荷传一遍。

  ⚠️ 但 `COUNTRIES` 是我们自己维护的数据（`./countries.ts`），它必须只有一份。
  这里只是转发，**不要再抄一遍**。
*/

export { COUNTRIES as COUNTRY_ENTRIES } from "./countries";

/** 运行时认识的 IANA 时区。取不到就退回空列表（界面会退化成纯手输）。 */
export const TIME_ZONES: readonly string[] = (() => {
  try {
    return Intl.supportedValuesOf("timeZone");
  } catch {
    // 老运行时不支持 `supportedValuesOf`。手输那条路仍然可用。
    return [];
  }
})();

/** 按国家代码取主时区，取不到返回 `null`。 */
export function timeZoneForCountry(code: string): string | null {
  const normalized = code.trim().toUpperCase();
  if (normalized.length === 0) return null;

  return COUNTRIES.find((entry) => entry.code === normalized)?.timeZone ?? null;
}
