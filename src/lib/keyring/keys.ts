/**
 * 密钥环的「本身密钥」原语 —— **纯函数，不碰数据库**。
 *
 * 这里放三样东西：
 *   1. **恢复密钥**的生成与规范化（站长要手抄的那一串）
 *   2. **两把 KEK 的派生** —— SYSTEM_KEY 一把、恢复密钥一把
 *   3. 钥匙材料的生成与比较
 *
 * ⚠️ 它们原来住在 `lib/settings/encryption.ts`。搬过来的理由是**不能有两份**：
 * 一旦设置那边和密钥环这边各自派生一把「SYSTEM_KEY 的 KEK」，两把的用途串只要
 * 差一个字符，包出来的东西就互相解不开 —— 而症状是「一半数据打不开」，
 * 与「钥匙不对」长得一模一样。
 *
 * ⚠️ **用途串改过一次**（`settings:dek-wrap:*` → `keyring:wrap:*`）。
 * 之所以能改，是因为站主 2026-09-12 澄清了「数据不保留、没有真正的 release」——
 * 否则这两个字符串是**上线后不可更改**的格式的一部分。
 * 现在它们定下来了，**以后不要再改**：改了等于此前包好的所有钥匙作废。
 */

import { hkdfSync, randomBytes, timingSafeEqual } from "node:crypto";

import { requireSystemKey } from "@/lib/identity/system-key";

/* -------------------------------------------------------------------------- */
/* 用途串与长度                                                                */
/* -------------------------------------------------------------------------- */

/**
 * 包钥匙用的两个 HKDF 用途串。
 *
 * ⚠️ **上线后不可更改。** 它们与 SYSTEM_KEY / 恢复密钥一起决定那两把 KEK，
 * 改了就等于此前包好的所有钥匙全部解不开 —— 而那后果是**站上所有被加密的值
 * 一起打不开**。需要新用途就加新字符串，别改这两个。
 */
const SYSTEM_WRAP_PURPOSE = "keyring:wrap:system:v1";
const RECOVERY_WRAP_PURPOSE = "keyring:wrap:recovery:v1";

/**
 * 内测反馈面板的会话 cookie 用的用途串。
 *
 * 另起一个而不借密钥环的 KEK，理由是两件事不该共用一把钥匙：cookie 里装的是
 * iCerya ID 的访问令牌，而一枚令牌可以直接取走对应账号的全部授权码。共用本身
 * 不出错，代价在下一次改动：上面两个用途串是「上线后不可更改」的，于是要换会话
 * 加密方式时，动到的是密钥环的 KEK，而后果是全站被加密的值一起打不开。
 *
 * 按本文件自己的规矩办：需要新用途就加新字符串，不改旧的。
 *
 * 同上，该串上线后不可更改，改了等于所有已登录的内测者一起被登出。
 */
const FEEDBACK_SESSION_PURPOSE = "feedback:session:v1";

/**
 * 盲索引（等值检索用的不可逆索引）的用途串。
 *
 * 盲索引要的是「同一个明文每次都得到同一个索引值」，所以用不了带随机 IV 的封装
 * —— 属另起一个用途串的理由：本文件里其其几把钥匙都服务于「把密文解开」，
 * 而该把只服务于「不把明文写进库里也能按其查」。
 *
 * 其与 data 钥匙刻意分开：轮换 data 钥匙时索引列不需要重算。若索引跟着 data 走，
 * 每轮换一次就要把存索引的表全表重写 —— 该是本仓库吃过一次亏的「多一个会存旧钥匙
 * 的域」（见 protected-field 注册表该条注释）。
 *
 * 代价写清楚：持有主密钥但无 data 钥匙的人，可以对候选明文做等值猜测（邮箱、
 * 17 位数字 ID 此类低熵值猜得动）。主密钥在 .env 里、启动必需，也就是「拿到运行
 * 环境的人」—— 此类人本来就能改代码、读内存。
 *
 * 同上，该串上线后不可更改，改了等于全站索引列一起失效（要靠回填重建）。
 */
const BLIND_INDEX_PURPOSE = "blind-index:v1";

/** 钥匙材料、KEK、AES-256-GCM 的密钥长度，都是 32 字节。 */
export const KEY_BYTES = 32;

/**
 * 恢复密钥的随机部分：**10 字节 = 80 bit**。
 *
 * ── 为什么不是 16 字节（128 bit）──────────────────────────────────────────
 * 站主 2026-09-12 要它「像 iCloud 那样，只有五组」。十六进制下 4 字符一组，
 * 五组就是 20 个字符，也就是 10 字节。128 bit 要 32 个字符，那是八组 ——
 * 两组之差，但八组的密钥在纸上更容易抄错行。
 *
 * ⚠️ **80 bit 是够的，这不是妥协出来的数字。** 一枚恢复密钥只会被拿去
 * **解包本机存着的那份钥匙**，而那条路径：一是要能先拿到库里的密文
 * （那已经意味着站点被攻破了），二是我们会限流。2^80 次 GCM 解包不是一个
 * 可达的量级 —— 换个说法：**这个系统的其它部分都远没有 80 bit 那么结实。**
 * 拿它去换「少三组、抄起来不容易错」，是划算的。
 */
const RECOVERY_BYTES = 10;

/** 恢复密钥的显示分组 —— 每 4 个十六进制字符一组。 */
const RECOVERY_GROUP = 4;

/* -------------------------------------------------------------------------- */
/* 恢复密钥                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * 生成一枚恢复密钥，形如 `A1B2-C3D4-E5F6-0718-293A`（五组）。
 *
 * ── 为什么是十六进制分组，而不是 base64url（像 SYSTEM_KEY 那样）──────────────
 *
 * 这一串是**要人手抄下来的**：写在纸上、存进密码管理器、或者贴进一个离线的地方。
 * `base64url` 里有大小写字母、`-` 和 `_`，抄写时错一个字符的表现是「恢复失败」，
 * 而那时人已经慌了，不会再逐字符比对。
 *
 * 十六进制只有 `0-9a-f` —— ⚠️ 它比看上去更适合手抄：那个字符集里**根本没有
 * `I`/`L`/`O`/`U`**，也就没有 `l` 与 `1`、`O` 与 `0` 这两组最经典的混淆。
 *（这也是没有改用 Crockford base32 的原因：它的卖点是删掉 I/L/O/U，
 *  而十六进制本来就一个都没有。为了每字符 5 bit 去引入一张映射表与一套
 *  「读到 O 就当 0」的容错规则，换回来的那 20 bit 在这里买不到什么。）
 */
export function generateRecoveryKey(): string {
  return formatRecoveryKey(randomBytes(RECOVERY_BYTES).toString("hex"));
}

/** 每 4 个字符插一个 `-`，并统一成小写。 */
function formatRecoveryKey(hex: string): string {
  const groups: string[] = [];

  for (let index = 0; index < hex.length; index += RECOVERY_GROUP) {
    groups.push(hex.slice(index, index + RECOVERY_GROUP));
  }

  return groups.join("-");
}

/**
 * 把站长抄回来的那串**规范化**成可以直接比对的形式。
 *
 * ⚠️ 它要容忍的输入比想象中多：分隔符可能是空格、可能是中文全角的 `－`；
 * 可能被整段粘贴成大写（很多密码管理器会）；可能行尾带一个换行。
 * 这些都不该让「恢复失败」发生 —— 而失败时人无法分辨是「抄错了」还是
 * 「我这边没处理干净」，那正是最难查的一类。
 *
 * 规则：去掉所有非十六进制字符，转小写。**不做长度校验** —— 那是调用点的事。
 */
export function normalizeRecoveryKey(input: string): string {
  return input.toLowerCase().replace(/[^0-9a-f]/g, "");
}

/** 一枚恢复密钥的原始字节数对应的十六进制长度。 */
const RECOVERY_HEX_LENGTH = RECOVERY_BYTES * 2;

/** 它看起来像一枚恢复密钥吗（长度对、字符对）。 */
export function isWellFormedRecoveryKey(input: string): boolean {
  return normalizeRecoveryKey(input).length === RECOVERY_HEX_LENGTH;
}

/**
 * 恢复密钥 → KEK。**它只用来包/解包钥匙，不直接加密任何数据。**
 *
 * ⚠️ 输入先规范化。忘了这一步的话，站长从密码管理器里粘出来的大写形式
 * 会派生出一把**完全不同**的 KEK，而错误表现是 GCM 认证失败 ——
 * 也就是「恢复密钥不对」，但那其实是我们没处理大小写。
 */
export function kekFromRecoveryKey(recoveryKey: string): Buffer {
  const normalized = normalizeRecoveryKey(recoveryKey);

  if (normalized.length !== RECOVERY_HEX_LENGTH) {
    throw new Error("恢复密钥的长度不对。");
  }

  return hkdfSync32(Buffer.from(normalized, "hex"), RECOVERY_WRAP_PURPOSE);
}

/**
 * SYSTEM_KEY → KEK。**标准保护下包钥匙的就是它。**
 *
 * ⚠️ 高级保护（蝴蝶锁开启）时，`data` 钥匙**不由它包** —— 那正是「高级」的含义：
 * 服务端手上的这把打不开数据，重启后必须有人交恢复密钥。
 */
export function kekFromSystemKey(): Buffer {
  return hkdfSync32(requireSystemKey(), SYSTEM_WRAP_PURPOSE);
}

/**
 * 从**指定的一份材料**（而不是 `.env` 里那一份）派生 KEK。
 *
 * ⚠️ 它是**主密钥轮换**专用的，别的场合不要用。
 *
 * 轮换的第 2 步是「用还没写进 `.env` 的那把新主密钥把密钥环重包一遍」——
 * 而 `kekFromSystemKey()` 只会读 `.env`，读到的还是**旧的**那一把。
 * 没有这个函数的话，轮换就只剩「先把 `.env` 改了再重包」这一条路 ——
 * 而那是一条**没有回滚**的路：`.env` 改错、或者重包跑到一半，站点当场起不来，
 * 而旧主密钥已经被覆盖掉了。
 *
 * ⚠️ 材料必须是**已经剥掉 `vN:` 前缀**的那一段（`ParsedSystemKey.material`）。
 * 把带前缀的整串喂进来会派生出另一把 KEK，而症状是「新包的那几行全都解不开」。
 */
export function kekFromSystemKeyMaterial(material: string): Buffer {
  return hkdfSync32(Buffer.from(material, "utf8"), SYSTEM_WRAP_PURPOSE);
}

/**
 * SYSTEM_KEY 派生出的内测反馈面板会话密钥。
 *
 * 本文件里唯一一把消费方不是密钥环自身的派生。上面几把都是拿钥匙去开钥匙，
 * 本函数则是拿钥匙去护一枚远端令牌。破例的理由是另一条路更差：让会话侧直接读
 * process.env.SYSTEM_KEY 自行派生，等于绕开 readSystemKey() 唯一出口，
 * 主密钥轮换当天该处会静默地继续用旧值，症状是「一部分会话解不开」。
 * system-key.ts 的注释把该禁忌写死过。
 */
export function feedbackSessionKey(): Buffer {
  return hkdfSync32(requireSystemKey(), FEEDBACK_SESSION_PURPOSE);
}

/**
 * 「使用 iCerya ID 激活」该链路的 flow 凭据用的用途串。
 *
 * 该枚凭据回答的是「本次轮询确实是刚刚发起激活的该浏览器」——其装不下任何别人的
 * 东西，也不参与解锁任何密钥。另起一串而不是借 `feedback:session`：两件事的寿命
 * （20 分钟 / 10 分钟）、用途、失效时机都不同，共用一个用途串之后，改其中一条的
 * 判据会同时动到另一条。
 *
 * 同上，该串上线后不可更改；改了等于所有正在等待激活的页面一起被判成 `flow_invalid`。
 */
const ACTIVATION_FLOW_PURPOSE_KEY = "activation:identity-flow:v1";

/**
 * SYSTEM_KEY 派生出的激活 flow 密钥。
 *
 * 与 `feedbackSessionKey()` 同一条做法：从唯一出口 `requireSystemKey()` 派生，
 * 不让调用方自身去读 `process.env` —— 如此主密钥轮换当天会静默地继续用旧值。
 */
export function activationFlowKey(): Buffer {
  return hkdfSync32(requireSystemKey(), ACTIVATION_FLOW_PURPOSE_KEY);
}

/**
 * DEAR AI 页会话 cookie 的用途串。
 *
 * 与 `feedback:session` 分开是同一族理由里的第三条：前者装的是内测面板的账号令牌，
 * 后者装的是 iCerya ID 的令牌，寿命（48 天 / 7 天）、退出按钮与失效时机都不同。
 * 共用一个用途串会让「退出 AI」与「退出内测面板」互相牵连。
 *
 * 同上，该串上线后不可更改；改了等于所有已登录 AI 的人一起被登出。
 */
const DEAR_AI_SESSION_PURPOSE_KEY = "dear-ai:session:v1";

/**
 * 由主密钥派生出的 DEAR AI 会话密钥。
 *
 * 与另外几把同一条做法：从唯一出口 `requireSystemKey()` 派生，不留给调用方读取
 * `process.env` 的余地 —— 否则主密钥轮换当天该处会静默继续使用旧值。
 */
export function dearAiSessionKey(): Buffer {
  return hkdfSync32(requireSystemKey(), DEAR_AI_SESSION_PURPOSE_KEY);
}

/**
 * 盲索引用的该把钥匙。不可逆：其只参与 HMAC，不参与任何解密。
 *
 * 与上面几把一样从主密钥按用途派生 —— 不新增密钥环代，因此索引列不参与数据钥匙
 * 的轮换（见 BLIND_INDEX_PURPOSE 该段）。
 */
export function blindIndexKey(): Buffer {
  return hkdfSync32(requireSystemKey(), BLIND_INDEX_PURPOSE);
}

/** HKDF-SHA256 的薄封装：这里所有派生都是同一个形状，只是 ikm 与用途不同。 */
function hkdfSync32(ikm: Buffer, purpose: string): Buffer {
  return Buffer.from(
    hkdfSync("sha256", ikm, Buffer.alloc(0), Buffer.from(purpose, "utf8"), KEY_BYTES),
  );
}

/* -------------------------------------------------------------------------- */
/* 钥匙材料                                                                    */
/* -------------------------------------------------------------------------- */

/** 生成一把新的本身密钥（数据钥匙、签名钥匙……形状都一样）。 */
export function generateKeyMaterial(): Buffer {
  return randomBytes(KEY_BYTES);
}

/**
 * 两把密钥相等吗 —— **定时安全**的比较。
 *
 * ⚠️ 不要把它降级成 `a === b`。它比较的是从站长输入派生出来的 KEK，
 * 而「哪一个字节开始不同」这件事在朴素比较下会从**耗时**里漏出去。
 * 在这里它更像一条纪律：这一层所有涉及用户输入凭据的比较都走它。
 */
export function keysEqual(a: Buffer, b: Buffer): boolean {
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export function paidDownloadTicketKey(): Buffer {
  return hkdfSync32(requireSystemKey(), "commerce:paid-download:v1");
}
