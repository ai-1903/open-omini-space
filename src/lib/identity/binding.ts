import "server-only";

import { and, eq } from "drizzle-orm";

import { db } from "@/lib/db";
import { identityLinks } from "@/lib/db/schema";
import {
  BINDING_GRACE_DAYS_KEY,
  BINDING_GRACE_DAYS_MAX,
  BINDING_GRACE_DAYS_MIN,
} from "@/lib/settings/custom-keys";
import {
  getCommittedSettingValue,
  getDomainSettingValue,
} from "@/lib/services/settings";
import {
  clearBindingDeadline,
  getBindingDeadline,
  getUserIdentityAnchor,
  listUserIdentityAnchors,
  setBindingDeadlineIfUnset,
} from "@/lib/services/users";

import { getFederation } from "./federation";
import { committedIdentityMode } from "./mode";
import { selfIssuer } from "./self-hosting";

/*
  账号绑定：老账号被要求「尽快绑定到统一身份中心」的那套判定。

  ══════════════════════════════════════════════════════════════════════════
  ⚠️ 这个文件**不碰 `users` 表**，尽管它满篇都在讲用户
  ══════════════════════════════════════════════════════════════════════════

  站主定的边界是「全部的用户数据应当通过用户中心自己的对外 API 模块访问」，
  而 `pnpm check:identity` 把它落成了硬规则：`users` 表只能从
  `lib/services/users.ts` 和 `lib/auth/` 里查。

  ⚠️ **这条规则把身份中心自己也管住了**（守卫的注释里专门写了这不是笔误）。
  我写这个文件的第一版就是直接 `select … from users`，会让 `check:identity`
  当场变红 —— 而它红了才是对的：身份中心与用户中心是两个主体，即便它们跑在
  同一个进程里，中间也该有一道**写得出来的**接口。

  所以读写截止时间那两下都在 `lib/services/users.ts` 里，这里只管业务判断。

  ══════════════════════════════════════════════════════════════════════════
  它是**从站专属**的流程
  ══════════════════════════════════════════════════════════════════════════
  主站模式下，本站就是身份源，没有「绑到别处」这回事；关闭模式下更谈不上。
  所以判定的第一件事就是问「本站现在是不是从站」——

  ⚠️ 这也意味着**它是可逆的**：站长从从站切回主站，所有人的截止时间立刻失效
  （那一支直接返回 `not_required`），不需要回填任何数据。这是刻意的：
  如果切回主站之后那些截止时间还在生效，站长会被自己昨天的开关坑到。

  ══════════════════════════════════════════════════════════════════════════
  计时从「开启之后本人第一次登录」起算
  ══════════════════════════════════════════════════════════════════════════

  站主原话：**「如果开启后用户从未重新登录则不计时，用于给用户知情权和缓冲期」**。

  这条很要紧：它意味着**不能**在开启的那一刻给所有人写截止时间。一个三个月没
  登录的人，不该回来时发现缓冲期早就过完了 —— 他压根没机会知道这件事。

  所以截止时间是在**他本人下一次登录时**才写的（`ensureBindingDeadline`），
  而那正是「知情权」这三个字的实现方式：从他第一次看到提示那一刻开始算。

  ══════════════════════════════════════════════════════════════════════════
  「缓冲多久」与「要不要缓冲」是两件事，走两条不同的路
  ══════════════════════════════════════════════════════════════════════════

  站主 2026-09-12 定下这个分层，两条路各自都有理由：

  **① 要不要留缓冲期 —— `identity.binding.graceEnabled`**
     普通的注册表设置项（有页面、有开关、进设置侧边栏
     「统一身份中心 → 账号绑定」）。关掉它 = 从站模式下未绑定的账号
     **立刻**需要绑定，没有知情期。这是一项**策略**，所以它该有个开关。

  **② 缓冲多久 —— `system.unifiedId.bindingGraceDays`**
     ⚠️ **不在设置页里**，是一个像 Chrome Flag 那样的自定义配置项，要在
     「开发者选项 → 自定义配置项」里手填。默认 30，单位固定为天，允许 0–999。

     为什么不给它一个开关控件：站主原话是「暂时不注册设置的 GUI」——
     它是一个**调参用的旋钮**，日常不该出现在站长的设置页上。它进了
     `lib/settings/custom-keys.ts` 那张表，所以在保存时会校验注册域、暴露域
     与取值范围，而不是像纯手填的键那样填错了也没人管。

  **③ 每个人到期的那个时刻 —— `users.binding_deadline`**
     落库的是**算出来的时刻**，不是天数本身。这个选择解决了一个具体问题：
     改天数只影响之后新定的人，已经在倒计时的那些一天都不会变。要是每次现算，
     一次调参就会同时改变所有人的剩余天数，包括那些早就看到过提示的人。

  ⚠️ 三条里任何一条读不到，都退回代码里的默认（有缓冲、30 天）——
  判定逻辑只认那个时刻，不关心它是怎么算出来的。
*/

/**
 * 默认缓冲天数 —— 那个 Flag **没配、或不合法**时用它。
 *
 * ⚠️ 单位固定为**天**（站主明确要求）。不要改成接受"小时""周"之类的参数 ——
 * 一个带单位的数字参数迟早会有人传错单位，而错了的表现是「缓冲期短了 24 倍」，
 * 那要等到有人被提前锁住才会有人发现。
 */
export const DEFAULT_BINDING_GRACE_DAYS = 30;

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * 现在生效的缓冲天数 —— 读那个 Flag，读不到或读不合法就用默认值。
 *
 * ⚠️ **这里要再判一次合法性**，尽管 `saveCustomSettingAction` 已经拦过一道。
 * 那一道德管的是「从那一页存进来的」，管不了手工改库、更早的历史数据、
 * 以及 `getDomainSettingValue` 因为暴露域不符而**返回兜底值**的情形
 * （那一种从调用点看就是「没配」，两者必须给出同一个结果）。
 *
 * ⚠️ 读的是**已发布版本**（`getDomainSettingValue` 内部走快照）：这是运行时判定，
 * 开发模式里还没「应用」的改动不该影响线上的人。
 *
 * ⚠️ 读的域是 `system` —— 这个 Flag 的注册域与暴露域都是它（见
 * `custom-keys.ts`）。越权或配错时拿回的是 `DEFAULT_BINDING_GRACE_DAYS`。
 */
async function resolveGraceDays(): Promise<number> {
  const value = await getDomainSettingValue(
    "system",
    BINDING_GRACE_DAYS_KEY,
    DEFAULT_BINDING_GRACE_DAYS,
  );

  // 与 `custom-keys.ts` 里那条 validate 同一套判据，改一处要改两处。
  if (
    typeof value !== "number" ||
    !Number.isInteger(value) ||
    value < BINDING_GRACE_DAYS_MIN ||
    value > BINDING_GRACE_DAYS_MAX
  ) {
    return DEFAULT_BINDING_GRACE_DAYS;
  }

  return value;
}

/**
 * 现在要不要留缓冲期。
 *
 * 读的是**注册表设置项**（`identity.binding.graceEnabled`），已发布版本。
 * 没配过时 `getCommittedSettingValue` 会给注册表里那个默认值（`true`）。
 */
async function isGraceEnabled(): Promise<boolean> {
  return getCommittedSettingValue("identity.binding.graceEnabled", true);
}

export type BindingState =
  /** 不需要绑定 —— 没开从站，或者他早就绑好了。 */
  | { kind: "not_required" }
  /** 宽限期内。`daysLeft` 已经向上取整（剩 0.3 天会显示 1）。 */
  | { kind: "grace"; deadline: Date; daysLeft: number }
  /** 已过期。**前台那个不可关闭的弹窗就是为它准备的。** */
  | { kind: "expired"; deadline: Date };

/**
 * 这个人现在**该绑到哪台身份中心**。`null` = 没有「绑定」这回事。
 *
 * ══════════════════════════════════════════════════════════════════════════
 * ⚠️ 2026-09-13 之前这个问题的答案**只可能是远端**，于是主站模式下恒为「不用绑」
 * ══════════════════════════════════════════════════════════════════════════
 * 那时的判据是 `getFederation()`（它只返回 `is_self = false` 那条），所以
 * **开了主站模式之后**：缓冲期不弹、关掉缓冲期也不弹强制绑定、`/account`
 * 没有入口 —— 站主报的三个症状全是这一句来的。
 *
 * 站主 2026-09-13 定的语义：**主站模式下「绑定」的对象是本站自己**。
 * 这不是新机制 —— 「绑定」的含义正好是*走一次自调用登录、在 `identity_links`
 * 里建起 `(issuer, sso_id)` 那一行*，而那件事 `linkSelfIdentity()` 本来就在做。
 *
 * ⚠️ 身份中心**关着**的时候仍然是「不绑」。那是「本站没有这个功能」，
 * 与「有但还没绑」是两件事。
 */
export async function getBindingTarget(): Promise<string | null> {
  const mode = await committedIdentityMode();

  if (!mode.enabled) return null;

  if (mode.role === "spoke") {
    const federation = await getFederation();
    return federation?.issuer ?? null;
  }

  /*
    主站：绑到本站自己。

    ⚠️ 这里的值必须与 `linkSelfIdentity()` 写进 `identity_links` 的**逐字一致**
    （那个写的是回调时现算的 `provider.issuer`）。对不上的话「绑过了」永远
    判不出来，而症状是**绑完还在一直要求绑**。所以 `provisionSelfHosting`
    里「地址换了要跟着改」那一段会把这一列一起刷新。
  */
  return selfIssuer();
}

/** 一条绑定记录（`identity_links` 的一行），只带用户中心要显示的那几列。 */
export type BindingLink = {
  /** 绑到的那台身份中心（与 `getBindingTarget()` 的返回值逐字可比）。 */
  issuer: string;
  /** 对面那台给的 `sub`。本站自己不显示它，排查时有用。 */
  subject: string;
  /** 最近一次用这个身份登录的时刻。`null` = 只建过链、还没用它登过。 */
  lastLoginAt: Date | null;
};

/**
 * 这个人**绑过哪一台**。没有就 `null`。
 *
 * ⚠️ 它按 `user_id` 取**第一条**，不按当前目标过滤 —— 与 `isBoundTo` 不同。
 *
 * 那个区别是有意的：`isBoundTo(userId, issuer)` 回答「绑到**这一台**了吗」，
 * 是判定用的；这个函数回答「**他绑过什么**」，是展示用的。用户中心要能在
 * 「绑的是旧的那台、而现在该绑新那台」时把这件事说出来 —— 只返回布尔的话，
 * 界面上那两种状态长得一模一样。
 *
 * 一台站今天只会有一条（换目标时旧的那条会被新流程覆盖），所以不必取列表。
 */
export async function getBindingLink(
  userId: string,
): Promise<BindingLink | null> {
  const [row] = await db
    .select({
      issuer: identityLinks.remoteIssuer,
      subject: identityLinks.remoteSubject,
      lastLoginAt: identityLinks.lastLoginAt,
    })
    .from(identityLinks)
    .where(eq(identityLinks.userId, userId))
    .limit(1);

  return row ?? null;
}

/**
 * 解绑 —— 删掉这个人**全部**的绑定记录。
 *
 * ⚠️ **主站模式下解绑会立刻把人送回强制绑定**（`bindingTarget()` 那时仍然
 * 返回本站自己，而 `isBoundTo` 不再成立）。所以界面上必须把这句话说出来 ——
 * 否则用户点完发现「又要我绑」，会以为按钮坏了。见
 * `components/account/account-identity.tsx`。
 *
 * 删而不是标记：`identity_links` 那唯一索引建在 `(issuer, subject)` 上，
 * 留一行作废的会让「这个 sub 对应谁」有两个答案，而 JIT 那条路正是按它认人的
 * （`findOrCreateLocalUser` 的第一步）。这是与 `identity_interkeys` 相反的
 * 选择 —— 那一张要留痕（「哪天断开过要查得出来」），这一张不要，因为它描述的是
 * 一条**当下成立**的关联。
 *
 * 返回删了几条，供调用方判断「本来有没有绑」。
 */
export async function unlinkIdentity(userId: string): Promise<number> {
  const removed = await db
    .delete(identityLinks)
    .where(eq(identityLinks.userId, userId))
    .returning({ id: identityLinks.id });

  return removed.length;
}

/**
 * 这个人现在处于哪一种状态。
 *
 * ⚠️ **它不写库**（只读）—— 渲染一个页面不该有副作用。写那一半在
 * `ensureBindingDeadline()`，由登录流程显式调用。
 */
export async function getBindingState(userId: string): Promise<BindingState> {
  // 1. 现在有「绑定」这回事吗？没有就直接结束 —— 见文件头那条「可逆」。
  const target = await getBindingTarget();
  if (!target) return { kind: "not_required" };

  // 2. 他绑过了吗？判据是 `identity_links` 里有没有指向**那一台**的行。
  //    换了目标（换主站、或从从站切到主站），旧绑定不该继续算数 ——
  //    那正是把 issuer 也写进条件的原因。
  if (await isBoundTo(userId, target)) {
    return { kind: "not_required" };
  }

  // 3. 站长把缓冲期关掉了 —— 没绑就是没绑，没有知情期这一说。
  const deadline = await getBindingDeadline(userId);
  const graceEnabled = await isGraceEnabled();

  if (!graceEnabled) {
    /*
      ⚠️ 这里返回的 `deadline` 是**此刻**，而不是某一列里的值。

      形状上要给出一个时刻（`expired` 那一支带着它），语义上「什么时候该绑好」
      的答案是「现在」。要是关掉缓冲期之后还去读那一列（可能是个几个月前的
      时间），调用方就会拿到一个**看起来有来历、其实没意义**的时刻。

      那一列**不清** —— 站长把开关再打开时，已经起算的人应该继续用他们原来的
      倒计时，而不是从头给 30 天。不清就是「先留住」。
    */
    return { kind: "expired", deadline: new Date() };
  }

  // 4. 还没起算 —— 那是「他还没登录过」，按宽限期算（实际写不写见 ensure）。
  if (!deadline) {
    /*
      从没登录过（或者这一列刚加上）。

      ⚠️ 这里给的是一个**展示值**，不落库 —— 落笔在登录流程里。这么分是因为
      「看一眼这个页面」和「他本人登录了」是两件事，而计时只认后者。
    */
    const days = await resolveGraceDays();

    return {
      kind: "grace",
      deadline: new Date(Date.now() + days * DAY_MS),
      daysLeft: days,
    };
  }

  if (deadline.getTime() <= Date.now()) {
    return { kind: "expired", deadline };
  }

  return {
    kind: "grace",
    deadline,
    // 向上取整：剩半天显示「还有 1 天」比「还有 0 天」更贴近用户的感受，
    // 也避免「还有 0 天」与「已过期」在界面上长得一模一样。
    daysLeft: Math.max(1, Math.ceil((deadline.getTime() - Date.now()) / DAY_MS)),
  };
}

/**
 * 登录之后调用：如果这是「开启之后他的第一次登录」，就把截止时间定下来。
 *
 * ── 为什么必须由**登录流程**显式调用 ────────────────────────────────────
 * 因为计时只看登录，不看访问。一个已经登录着的用户刷新一百次页面，不该
 * 因此少掉一天 —— 那会让「知情权」变成「谁刷得勤谁先被锁」。
 *
 * ⚠️ **它是幂等的**：已经有截止时间就一个字不改（那由
 * `setBindingDeadlineIfUnset` 的 `WHERE … IS NULL` 保证，见那边的注释）。
 */
export async function ensureBindingDeadline(userId: string): Promise<void> {
  // 与 `getBindingState` 用**同一个**判据 —— 两处各判一遍就会漂移，
  // 而漂移的症状是「页面说要绑、登录时却不定截止时间」，两边都不报错。
  const target = await getBindingTarget();
  if (!target) return;

  // 已经定过就不再动：这次登录不该改变倒计时。
  if ((await getBindingDeadline(userId)) !== null) return;

  // 已经绑好了的人不需要截止时间。
  if (await isBoundTo(userId, target)) return;

  /*
    ⚠️ 缓冲期关着的时候**不写**。

    写了的话，站长关掉开关、某个人登录、站长又把开关打开 —— 那个人会拿着
    「关闭期间那几毫秒算出来的时刻」继续倒计时，而那与「重新打开之后从下一次
    登录起算」是两个不同的结果。不写就干净：关闭期间登录的人，没有任何痕迹，
    打开之后他下一次登录照常起算。
  */
  if (!(await isGraceEnabled())) return;

  await setBindingDeadlineIfUnset(
    userId,
    new Date(Date.now() + (await resolveGraceDays()) * DAY_MS),
  );
}

/**
 * 绑定**成功**之后调用。
 *
 * 站主说「具体怎么拦截和拒绝的不用你考虑」—— 那指的是前台的展示，服务端这一半
 * 还是得有人写。绑定动作本身走的是标准的联邦登录（`/api/identity/federation/
 * login`），成功之后在回调里调这个函数收尾。
 */
export async function markBound(userId: string): Promise<void> {
  await clearBindingDeadline(userId);
}

/**
 * 这个人绑到指定 issuer 了吗。
 *
 * ⚠️ **它不判 issuer 是不是本站配的那台** —— 由调用方给。这样切主站之后旧绑定
 * 自动不算数，而这条规则只写在调用处一次。
 */
async function isBoundTo(userId: string, issuer: string): Promise<boolean> {
  const [link] = await db
    .select({ id: identityLinks.id })
    .from(identityLinks)
    .where(
      and(
        eq(identityLinks.userId, userId),
        eq(identityLinks.remoteIssuer, issuer),
      ),
    )
    .limit(1);

  return link !== undefined;
}

/* */
/* 主站：自动绑定到本站自身 */
/* */

/**
 * 主站模式下，把该用户自动绑到本站自身。
 *
 *
 * 该步补的是哪一段
 *
 * 主站模式下「绑定」的对象是本站自身（见 `getBindingTarget()` 上面该段），而判定
 * 「绑过了」的唯一证据是 `identity_links` 里有一行 `(selfIssuer, 该用户的 ssoId)`。
 * 该行此前只有走一次自调用 OIDC 登录才会写（`linkSelfIdentity()`）。
 *
 * 于是主站模式下有两个后果：
 *
 * · 从从站切回主站的存量账号，绑定状态是「未绑」，缓冲期到期后前台一直要求绑定；
 *   · 而绑定动作就是「用本站登录一次同一台站」—— 对一个已经登录着本站的人来说，
 * 该步无任何信息交换，只有一个绕回自身的来回。
 *
 * 所以登录成功时顺带把该行写下来：本站已经确认过该人的身份了（刚验完
 * 口令/第二因素，会话就是证据），不需要再走一趟 OAuth 才承认同一件事。
 *
 * ── 只在主站、且自身 issuer 配好时才做
 * 从站要绑的是远端，该条链接必须由远端 OIDC 回调写（该链接带着远端的 `sub`）；
 * 此处写不了、也不该写。身份中心关着时更无「绑定」此回事。
 *
 * ── 为什么失败不能阻断登录
 * 该是调用方（`createSession()`）的 catch 在管。该层只做「能写就写」：写不进去
 * 的后果是「绑定状态没更新」，而登录进不来是用户看得见的故障 —— 两者不对等。
 *
 * 返回是否新建了一行（已有、不适用、写失败都返回 false）。
 */
export async function ensureSelfIdentityLink(userId: string): Promise<boolean> {
  const mode = await committedIdentityMode();

  if (!mode.enabled || mode.role !== "hub") return false;

  /*
 该值必须与 `linkSelfIdentity()` 写进 `identity_links` 的逐字一致
 （该处写的是回调时现算的 `provider.issuer`）。对不上的话「绑过了」永远判不出来，
    而症状是「绑完还在一直要求绑」—— 见 `getBindingTarget()` 里同一句。
  */
  const issuer = await selfIssuer();
  if (issuer === null) return false;

 // 已经绑过（或至少有指向本站的一行）就不动。该步保证函数幂等，也避免
  // 每次登录都做一次注定冲突的插入。
  if (await isBoundTo(userId, issuer)) return false;

  /*
 `remoteSubject` 取的是 `users.sso_id` —— 本站给该人分配的跨站身份锚点，
 也正是自调用 ID Token 里 `sub` 的值（见 `findUserBySsoId()` 上面该段）。两者
 必须同源：拿 uid 或 username 写进来的话，自调用登录该刻会再插一条不同的行，
    于是同一个本地用户对应两个 subject。
  */
  const anchor = await getUserIdentityAnchor(userId);
  if (anchor === null) return false;

  const inserted = await db
    .insert(identityLinks)
    .values({
      userId,
      remoteIssuer: issuer,
      remoteSubject: anchor.ssoId,
      /*
 `lastLoginAt` 留空：该函数只说「该条绑定存在」，不声明「用该
 身份登录过」—— 自动建链与真的走一次自调用登录是两件事。后者由回调自身写。
      */
    })
    /*
 冲突目标写全 `(issuer, subject)`：该正是唯一索引 `identity_links_remote_unique`
 的列。两条并发登录请求都会走到此处 —— 后到的请求插不进去、也不报错。
    */
    .onConflictDoNothing({
      target: [identityLinks.remoteIssuer, identityLinks.remoteSubject],
    })
    .returning({ id: identityLinks.id });

  if (inserted.length === 0) return false;

  /*
 建好了就把绑定截止时间清掉。不清也能用（`getBindingState()` 在「绑过了」该支
 直接返回 `not_required`，根本不会读该列），但留着一条已经无意义的倒计时，
 会让以后读该列的人以为「该用户仍在宽限期里」。
  */
  await clearBindingDeadline(userId);

  return true;
}

/** 存量回填的结果。见 `backfillSelfIdentityLinks()`。 */
export type SelfIdentityBackfillResult = {
 /** 此次能不能回填。`false` 时下面的计数都是 0，`reason` 说明原因。 */
  eligible: boolean;
  reason: "identity-disabled" | "role-not-hub" | "issuer-missing" | null;
  /** 当前的自身 issuer（主站且配好时非空）。 */
  issuer: string | null;
  /** 扫到的候选用户数。 */
  scanned: number;
 /** 其中尚未绑到本站的人数。 */
  missing: number;
  /** 真正写进去了几行（dry-run 时为 0）。 */
  created: number;
};

/**
 * 存量用户的自我绑定回填 —— 给登录钩子补一次历史欠账。
 *
 *
 * 为什么需要其
 *
 * `ensureSelfIdentityLink()` 接在登录成功该刻。但打开主站模式之前就已经登录着
 * 的人不会立刻再登录一次 —— 而他们正是缓冲期该条判定最先影响到的人。该回填把
 * 「已经存在的账号」一次性补齐，让自动绑定对存量的效果与对新的效果一致。
 *
 * ── 可重复执行
 * 判据完全来自库里的现状（谁的 `identity_links` 里无本站该行），不依赖任何
 * 内存标记或进度文件。执行第二次时 `missing` 为 0、`created` 为 0。
 *
 * 默认 dry-run：脚本层不带 `--apply` 时只数不写。理由与其其回填脚本一样 ——
 * 一条会写库的命令，误执行一次的代价不该由「记得加参数」来承担。
 *
 * 只处理主站（`role === "hub"`）。从站的链接要由远端 OIDC 回调写，凭空补一行
 * 会把「远端给的身份」伪造成「本站分配的 ssoId」。
 */
export async function backfillSelfIdentityLinks(options: {
  apply: boolean;
}): Promise<SelfIdentityBackfillResult> {
  const empty: SelfIdentityBackfillResult = {
    eligible: false,
    reason: null,
    issuer: null,
    scanned: 0,
    missing: 0,
    created: 0,
  };

  const mode = await committedIdentityMode();
  if (!mode.enabled) return { ...empty, reason: "identity-disabled" };
  if (mode.role !== "hub") return { ...empty, reason: "role-not-hub" };

  const issuer = await selfIssuer();
  if (issuer === null) return { ...empty, reason: "issuer-missing" };

  const anchors = await listUserIdentityAnchors();

  /*
 一次查出已经绑到本站的上述用户，而不是逐个人查一次 `isBoundTo()`。
 个人站点几十个人两种写法都行，但此处的目标是「回填」，运行的次数多于浏览 ——
 一次查询换掉 N 次往返，写起来也无更复杂。

 只按 issuer 过滤，不比对 subject：与 `isBoundTo()` 同一口径（该条判定的
 含义是「该用户绑到该台了吗」，不关心 subject 是谁）。指向本站的旧行即使
 subject 不同，也不算「还没绑」—— 该类行是自调用登录写下的，不该再插一条。
  */
  const linked = await db
    .select({ userId: identityLinks.userId })
    .from(identityLinks)
    .where(eq(identityLinks.remoteIssuer, issuer));

  const linkedUserIds = new Set(linked.map((row) => row.userId));
  const missing = anchors.filter((anchor) => !linkedUserIds.has(anchor.userId));

  let created = 0;

  if (options.apply && missing.length > 0) {
    /*
      分批插入：一条 INSERT 塞几百行会让单条语句过大，而个人站点也到不了需要
      `unnest` 的规模。200 是一个不挑数据库参数的保守值。
    */
    const CHUNK = 200;

    for (let index = 0; index < missing.length; index += CHUNK) {
      const chunk = missing.slice(index, index + CHUNK);

      const inserted = await db
        .insert(identityLinks)
        .values(
          chunk.map((anchor) => ({
            userId: anchor.userId,
            remoteIssuer: issuer,
            remoteSubject: anchor.ssoId,
          })),
        )
        .onConflictDoNothing({
          target: [identityLinks.remoteIssuer, identityLinks.remoteSubject],
        })
        .returning({ id: identityLinks.id });

      created += inserted.length;
    }
  }

  return {
    eligible: true,
    reason: null,
    issuer,
    scanned: anchors.length,
    missing: missing.length,
    created,
  };
}
