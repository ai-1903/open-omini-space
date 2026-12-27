import { createHash, timingSafeEqual } from "node:crypto";
import { readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";

import { RELEASES_DIR } from "./paths";

/**
 * 更新那一小段时间里的「全站 502」旗。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它管的是什么
 * ══════════════════════════════════════════════════════════════════════════
 *
 * 站主 2026-09-18 定：**黑屏更新时，除了发起更新的那个会话之外全站 502。**
 *
 * 那一段本来就有十几秒是断的（进程退出、容器重启），但那是**顺带**发生的事情，
 * 长短看容器起得多快。这一面旗把「站正在换版本」变成一件**说得出口**的事：
 *
 *   · 重启之前，旧进程还在服务的最后那一小段
 *   · 重启之后，新进程已经起来、而发起者还没刷新完的那一段
 *
 * 两段里除发起者之外的人都拿到 502 —— 而那正是「站点正在更新」对外的正确说法。
 * 让人看到一个一半新一半旧的站点，比让人看到一个明确的错误坏得多。
 *
 * ── 为什么旗放在文件里，不放在库里 ────────────────────────────────────────
 *
 * ⚠️ **写它的进程和读它的进程不是同一个。** 旗是在旧进程里立起来的，紧接着那个进程
 * 就退出了；读它的是重启之后的新进程，以及每个请求都要过的 `proxy.ts`。
 *
 * 放库里的话，`proxy.ts` 就得为每个请求查一次库 —— 而这一层是有明确约束的：
 * 它不读库（见那个文件头）。版本卷已经是一个**必然跨重启存在**的地方，旗就该住那儿。
 *
 * ── ⚠️ 这一层不能 import 任何连库的东西 ──────────────────────────────────
 *
 * 它被 `proxy.ts` import，而中间件是每个请求都要过的。所以这里只用
 * `node:fs` / `node:path` / `node:crypto` 和那一份常量。
 */

export type Maintenance = {
  /** 发起这次更新的那个会话令牌的 sha256。令牌本身不落盘，见下。 */
  session: string;
  /** 这一窗最晚开到什么时候。防的是一个被关掉的标签页把站点永远留在 502 上。 */
  until: string;
};

/**
 * 这一窗最多开多久。
 *
 * 正常情况下它只有十几秒 —— 发起者刷新一次就关掉了。这个上限防的是那种「人点了更新
 * 就把笔记本合上了」的情形：没有它，那次更新之后站点会**永久** 502，而重启容器也
 * 不管用（旗在卷里，重启还在）。
 */
export const MAX_MINUTES = 10;

const flagPath = () => path.join(RELEASES_DIR, "maintenance.json");

/**
 * 会话令牌的散列形式，与 `session-store.ts` 里那份一致。
 *
 * ⚠️ **落盘的是散列，不是令牌本身。** 一面旗活十分钟，而它写在版本卷里 ——
 * 那份卷可能被打包、被复制、被人 `docker run` 挂出来看。放明文等于把一枚**仍然有效**
 * 的后台会话凭据抄了一份到别处；放散列则拿到它什么也做不了，而比对照样成立。
 *
 * 用 sha256 而不是 scrypt，与 `session-store.ts` 同一个理由：令牌是 32 字节的高熵
 * 随机值，不存在字典攻击，而这里每个请求都要算一次。
 */
export function hashSessionToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/** 两个散列是不是同一个。长度先比，免得 `timingSafeEqual` 对不等长的输入抛错。 */
export function sameSession(a: string, b: string): boolean {
  const left = Buffer.from(a, "utf8");
  const right = Buffer.from(b, "utf8");

  return left.length === right.length && left.length > 0 && timingSafeEqual(left, right);
}

/**
 * 现在这一窗开着吗，开到什么时候。
 *
 * 读不出、解析不了、或者已经过期 —— 一律当「没开」。**过期时顺手把文件删掉**：
 * 不删的话，一次合上笔记本留下的旗会一直在那儿，而每个请求都要读它一次。
 */
export async function readMaintenance(): Promise<Maintenance | null> {
  let parsed: Partial<Maintenance>;

  try {
    parsed = JSON.parse(await readFile(flagPath(), "utf8")) as Partial<Maintenance>;
  } catch {
    return null;
  }

  if (typeof parsed.session !== "string" || typeof parsed.until !== "string") return null;

  if (!(Date.parse(parsed.until) > Date.now())) {
    await closeMaintenance();

    return null;
  }

  return { session: parsed.session, until: parsed.until };
}

/** 立起这一面旗。在**翻指针之前**调用 —— 见 `commitUpdateAction`。 */
export async function openMaintenance(sessionHash: string, minutes = MAX_MINUTES): Promise<void> {
  const until = new Date(Date.now() + minutes * 60 * 1000).toISOString();

  try {
    await writeFile(
      flagPath(),
      `${JSON.stringify({ session: sessionHash, until } satisfies Maintenance, null, 2)}\n`,
    );
  } catch {
    /*
      ⚠️ 写不进去**不阻断更新**。

      这一面旗的作用是「让别人看到一个明确的 502 而不是一个半新半旧的站」——
      它是一件体验上的事，而更新本身能不能装上是另一件。为了一面旗写不进去就
      拒绝更新，是把轻重搞反了。
    */
  }
}

/** 撤掉这一面旗。发起者刷新那一下调它。 */
export async function closeMaintenance(): Promise<void> {
  await rm(flagPath(), { force: true }).catch(() => {});
}
