/**
 * 文本长度按 **UTF-8 字节数** 计的那一套。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么把这两个函数单独放一处
 * ══════════════════════════════════════════════════════════════════════════
 * 它们原先只在 Linker 的判定规则里。Live Text 的字段上限同样按字节算 —— 而
 * 「按字节算」这件事一旦在第二个地方重写一遍，两份实现就会各自演化：改了一处的
 * 上限或数法，另一处照旧，而两边对同一个字符串给出的结论不同时，没有任何地方
 * 会报错。表现是「界面上说没超，提交被拒」，或者是它的反面。
 *
 * 📌 这一层不认识数据库、不认识 HTTP，也不属于任何一个功能模块 —— 所以它放在
 * 功能的上一层，谁都可以引，而功能之间仍然互不 import。
 *
 * ⚠️ 会被客户端组件引到，所以不能 import `server-only`。
 */

/**
 * 一段文本的 UTF-8 字节数。
 *
 * ⚠️ **不用 `str.length`。** 那数的是 UTF-16 码元：一个汉字算 1，一个 emoji 算 2。
 * 而落进库、发出去的是 UTF-8 —— 一个汉字 3 字节、一个 emoji 4 字节。两套数法下
 * 「上限 50」指的是不一样的东西，而界面上数出来的与库里存进去的对不上时，
 * 没人会先怀疑是数法的问题。
 */
export function utf8ByteLength(value: string): number {
  /*
    先试 `Buffer`：服务端有它，一次分配就够。
    浏览器里没有 `Buffer` 也没有 `TextEncoder` 时才退到手工计数 —— 那个分支现在
    不会被走到（Node 与全部现代浏览器都有 `TextEncoder`），留着是因为这个函数
    会被客户端组件引到，而「某个打包环境没有 `Buffer`」是一句会当场炸掉的假设。
  */
  if (typeof Buffer !== "undefined") {
    return Buffer.byteLength(value, "utf8");
  }

  if (typeof TextEncoder !== "undefined") {
    return new TextEncoder().encode(value).length;
  }

  // 退路：码点 > 0xFFFF 的按 4 字节，其余按 UTF-8 的段位算。
  let bytes = 0;

  for (const character of value) {
    const point = character.codePointAt(0) ?? 0;
    if (point <= 0x7f) bytes += 1;
    else if (point <= 0x7ff) bytes += 2;
    else if (point <= 0xffff) bytes += 3;
    else bytes += 4;
  }

  return bytes;
}

/** 人眼看到的字符数 —— 用于下面那句报错里那个「约」。 */
export function countCharacters(value: string): number {
  return [...value].length;
}

/** 长度超限时返回一句给人看的话，没超时返回 `null`。 */
export function checkByteLength(
  value: string,
  max: number,
  noun: string,
): string | null {
  const bytes = utf8ByteLength(value);

  if (bytes <= max) return null;

  /*
    ⚠️ 报的是**字节数**，不是字数。站主写了一个 20 字的中文名称、被告知「超过 50
    字节」时，第一反应是「20 不到 50」。所以这句话必须同时给出两个数 —— 否则
    这条报错看起来像系统算错了。
  */
  return `${noun}不能超过 ${max} 字节（当前 ${bytes} 字节，约 ${countCharacters(value)} 个字符）。`;
}
