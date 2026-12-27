/**
 * 一个地址是不是私网/回环。
 *
 * ── 为什么单独一个文件 ────────────────────────────────────────────────────
 *
 * 这段判断原先在 `lib/activation/local-dev.ts` 里，而 `lib/linker/applicant-probe.ts`
 * 里另有一份**同名同义**的副本。第三处要用它的时候（`lib/site-host.ts` 判入站主机名）
 * 就到了该收拢的时候 —— 三段各写一份 CIDR 的代价不是多几个字符，是**改了一处漏了另两处**，
 * 而漏掉的那处不会有任何报错。
 *
 * ⚠️ `lib/linker/applicant-probe.ts` 里那份**暂时没动** —— 那属于另一个人的地盘，
 * 不值得为一次机械重命名去撞车。它应当在下次碰到时收敛到这里。
 */

/**
 * 私网与回环。落在这里面的地址算「本机来的」。
 *
 * ⚠️ **解析不出来时返回 false（当作公网）**。这是刻意的方向：调用方拿它做的判断
 * 大多是「要不要给这个来源放宽」，而放宽错了的代价比收紧错了大 —— 详见
 * `lib/activation/local-dev.ts` 里那段「宁可多吊销一次」的说明。
 *
 * 对于方向相反的调用方（比如「私网就放行」那条），**要自己在外面再兜一层**，
 * 别指望这里给出保守的答案。
 */
export function isPrivateAddress(ip: string): boolean {
  // IPv6 的回环与唯一本地地址 / 链路本地地址。
  if (ip === "::1" || ip === "::") {
    return true;
  }

  const lower = ip.toLowerCase();

  if (
    lower.startsWith("fc") ||
    lower.startsWith("fd") ||
    lower.startsWith("fe8") ||
    lower.startsWith("fe9") ||
    lower.startsWith("fea") ||
    lower.startsWith("feb")
  ) {
    return true;
  }

  // IPv4-mapped IPv6（::ffff:127.0.0.1）
  const v4 = lower.startsWith("::ffff:") ? lower.slice(7) : lower;
  const parts = v4.split(".");

  if (parts.length !== 4) {
    return false;
  }

  const octets = parts.map((part) => Number.parseInt(part, 10));

  if (octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return false;
  }

  const [a, b] = octets;

  return (
    a === 10 || // 10.0.0.0/8
    a === 127 || // 127.0.0.0/8
    (a === 172 && b >= 16 && b <= 31) || // 172.16.0.0/12
    (a === 192 && b === 168) || // 192.168.0.0/16
    (a === 169 && b === 254) // 169.254.0.0/16（链路本地）
  );
}
