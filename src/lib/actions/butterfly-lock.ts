"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { redirect } from "next/navigation";

import { requireEditor } from "@/lib/auth/guard";
import { fail, ok, type ActionResult } from "@/lib/errors";
import { consumeRateLimit, rateLimitBucket } from "@/lib/identity/rate-limits";
import { canOpenWithRecoveryKey } from "@/lib/keyring";
import { ipBucketFromHeaders } from "@/lib/security/ip";
import { recordEvent } from "@/lib/services/security-events";
import {
  reencryptAllToCurrent,
  removeGenerationIfEmpty,
  rotateDataKey,
} from "@/lib/services/key-rotation";
import {
  disableAdvancedProtection,
  enableAdvancedProtection,
  hasPendingEncryption,
  migrationRequiresUnlock,
  readMigrationPendingMarker,
  runPendingEncryptionMigration,
  unlockWithRecoveryKey,
  writeMigrationPendingMarker,
} from "@/lib/services/settings-encryption";
import {
  clearMigrationGrant,
  hasMigrationGrant,
  issueMigrationGrant,
} from "@/lib/security/migration-grant";

/**
 * 「蝴蝶锁」的两个动作 —— **换钥匙的保管方式**。
 *
 * ⚠️ 「蝴蝶锁」是这个功能的**产品名**（站主 2026-09-12 定），面向用户的文案一律用它。
 * 代码里的标识符仍然叫 `encryption` —— 见 `registry.ts` 里 `SECTIONS.security`
 * 那一段的完整理由（键名是接口，改名等于把库里的值作废）。
 *
 * ⚠️ 两件事**不能**走通用设置表单，这也是这一页要有自定义面板的原因：
 *
 *   转成高级 —— 要生成一枚恢复密钥**当场交给站长**，而且只显示这一次。
 *              通用表单表达不了「保存之后多给你看一样东西」。
 *   转回标准 —— 要**先验证恢复密钥**。那是一个带副作用的确认动作，
 *              不是「改一个字段」。
 *
 * ⚠️ 解锁那个动作与前两个不同：它不换任何东西，只是把钥匙读进**本进程的内存**
 * （见 `unlockButterflyLockAction`）。前两个改的是库里的 `wrap_kind`，
 * 所以它们是「换保管方式」；解锁是「把站长的钥匙接进来」。
 *
 * ⚠️ 但它们的**性质**与上一版不同了：从前「开启」会让丢 SYSTEM_KEY 等于数据永久
 * 打不开、「关闭」会让所有已加密的值退回明文，两者都是**破坏性**的。现在数据一直
 * 加密着，两个方向动的都只是**钥匙的保管方式**；真正的分量在「转成高级之后，
 * 重启需要人工解锁」。所以它们仍然是独立入口，但不再藏在「保存设置」里是因为
 * **交付物**（那枚恢复密钥），而不是因为危险。
 */

/**
 * 蝴蝶锁那一页的地址。**换保护级别之后只需它失效。**
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 这里原来写的是 `revalidatePath("/", "layout")` —— 整棵树
 * ══════════════════════════════════════════════════════════════════════════
 *
 * 2026-09-12 站主实测撞了一次：点了「转回一般保护」，**后端成功**（库里那一行确实
 * 变回了 `system`），而浏览器上弹出一个错误。日志里是：
 *
 *     POST /dashboard/settings/security/encryption 200      ← 后端成功
 *     [browser] Failed to fetch RSC payload for http://localhost:6600/ …
 *     ○ Compiling /dashboard/settings/[group]/[section]     ← dev 正在重编译
 *
 * 链路是：整棵树失效 → 客户端立刻回头去取 RSC → 而那一刻 dev 服务器正在重编译
 * （因为**有人在同时改代码**），那次请求失败了。
 *
 * 📌 根因是「开发环境 + 并发改代码」，但它也说明**那条广播本来就没有必要**：
 *
 *   · 换保护级别只影响**这一页**显示的那两张卡（级别那个词变了）；
 *   · 它不影响前台的锁定状态 —— **锁定要重启才会出现**，而那时后台根本进不来，
 *     也就点不到这个按钮。所以前台那一棵树没有东西需要失效。
 *   · 布局层是动态渲染的（`dashboard/layout.tsx` 里有 `await connection()`），
 *     本来就不会被缓存住。
 *
 * 所以收窄到这一页。⚠️ 但**解锁那条 action 仍然是整棵树**（见那边）——
 * 解锁真的要改变前台的 401，那是另一回事。
 */
const SETTINGS_PATH = "/dashboard/settings/security/encryption";

/** 「数据库需要更新」页面。顶级路径，因此天生不受后台锁定门管辖。 */
const MIGRATION_PATH = "/butterlock/security-plus";

/**
 * 转成高级保护。返回值里带**明文恢复密钥** —— 那是它唯一一次离开服务端。
 *
 * ⚠️ 面板必须让站长确认「已经存下来了」再放他走。一次误点、一次刷新，
 * 那枚密钥就再也拿不回来了（库里只留着**用它包住的那份钥匙**，而打开那份
 * 需要这枚明文）。**它是唯一的交付方式。**
 */
export async function enableAdvancedProtectionAction(): Promise<
  ActionResult<{ recoveryKey: string }>
> {
  const auth = await requireEditor();
  if (!auth.ok) return auth;

  const result = await enableAdvancedProtection();

  if (result.ok) revalidatePath(SETTINGS_PATH);

  return result;
}

/** 转回标准保护。**必须给出正确的恢复密钥** —— 那一条在服务层强制。 */
export async function disableAdvancedProtectionAction(
  formData: FormData,
): Promise<ActionResult> {
  const auth = await requireEditor();
  if (!auth.ok) return auth;

  const recoveryKey = String(formData.get("recoveryKey") ?? "").trim();

  if (recoveryKey === "") {
    return fail("VALIDATION", "请填写恢复密钥。");
  }

  const result = await disableAdvancedProtection(recoveryKey);

  if (result.ok) revalidatePath(SETTINGS_PATH);

  return result;
}

/* -------------------------------------------------------------------------- */
/* 轮换（数据钥匙）                                                             */
/* -------------------------------------------------------------------------- */

/*
  ⚠️ 三个动作对应轮换的三个阶段，而它们的**分量完全不同**，所以是三个入口
  而不是一个「一键轮换」：

    换一代      O(1)，不动数据 —— 反悔就再换一代。
    重写值      O(数据量)，把老值搬到新钥匙上 —— 幂等，可以反复点。
    删掉一代    ⚠️ **唯一会丢东西的一步。** 删早了，挂在它上面的值永久打不开。

  把三件事捆成一个按钮，等于让站长在「只是换一代」的时候顺手把钥匙删了。
  而删除本身在服务层还有一道计数闸（见 `removeGenerationIfEmpty`）——
  界面这一层只是把那个闸露出来，不是它的替代品。
*/

/** 换到下一代数据钥匙。**库里的值一个字节都不动。** */
export async function rotateDataKeyAction(): Promise<ActionResult> {
  const auth = await requireEditor();
  if (!auth.ok) return auth;

  const result = await rotateDataKey();

  if (result.ok) revalidatePath(SETTINGS_PATH);

  return result.ok ? ok() : result;
}

/**
 * 把还挂在旧钥匙上的值逐个搬到当前那一代。
 *
 * ⚠️ 返回里带上「这次搬了几个」—— 站长点完之后最想知道的就是这个数字，
 * 而重新读一次整页会让那个数字看起来像是从来就在那儿。
 */
export async function reencryptStaleValuesAction(): Promise<
  ActionResult<{ rewritten: number }>
> {
  const auth = await requireEditor();
  if (!auth.ok) return auth;

  const result = await reencryptAllToCurrent();

  if (!result.ok) return result;

  revalidatePath(SETTINGS_PATH);

  return ok({ rewritten: result.data.rewritten });
}

/**
 * 删掉某一代退役的数据钥匙。
 *
 * ⚠️ `generation` 由表单传进来，而**那把尺子不在客户端** ——
 * 服务层会现算一次「这一代上还挂着几个值」，界面上的数字过期了也不影响判断。
 * 见 `removeGenerationIfEmpty` 里那段。
 */
export async function removeRetiredGenerationAction(
  formData: FormData,
): Promise<ActionResult> {
  const auth = await requireEditor();
  if (!auth.ok) return auth;

  const raw = String(formData.get("generation") ?? "");
  const generation = Number.parseInt(raw, 10);

  if (!Number.isInteger(generation) || generation < 1) {
    return fail("VALIDATION", "代数不对。");
  }

  const result = await removeGenerationIfEmpty(generation);

  if (result.ok) revalidatePath(SETTINGS_PATH);

  return result.ok ? ok() : result;
}

/**
 * 解锁尝试的限流额度（每小时、每个网段）。
 *
 * 10 次：一枚**正确**的恢复密钥不会让人试十次（抄错一两次就该去翻备份了），
 * 而 2^80 的空间里十次与一次没有分别 —— 这个数字挡的不是穷举，是**噪音**：
 * 有人拿着脚本一直打这个端点时，日志里不该被刷满，站长也不该被挤掉自己的重试。
 */
const UNLOCK_ATTEMPTS_PER_HOUR = 10;

/**
 * 解开蝴蝶锁。**它只解这一个进程**（见下）。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它改的是**进程**的状态，不是数据库里的东西
 * ══════════════════════════════════════════════════════════════════════════
 * `unlock()` 把解出来的钥匙放进 `lib/keyring` 的一份进程级内存里
 * （挂在 `globalThis` 上，见那个文件里为什么必须是 `globalThis`）。所以：
 *
 *   · **重启一次就要再输一次**（内存没了）；
 *   · 开发栈与正式栈**各自要解一次**（各是各的进程）；将来多副本也是各解一次。
 *
 * 那不是实现偷懒，是「钥匙不在机器上」这件事的必然代价。
 *
 * ── ⚠️ 一个 2026-09-12 更正过的事实 ─────────────────────────────────────
 * 这段注释原来写着「**在 Server Component 里调它会『成功』，而下一个请求又不认**」。
 * 那时状态是**模块作用域**的，而 Next 的开发服务器给每个路由入口各一份模块实例 ——
 * 于是那句话在 dev 下成立（而且在 dev 下**连 Server Action 里调也一样不认**，
 * 因为渲染用的是另一份模块）。
 *
 * 状态挪到 `globalThis` 之后，**那个理由不成立了**：同一个进程里各处看到的是同一份。
 *
 * ⚠️ 但它**仍然不该在渲染期间调** —— 换了一个理由，而且是个更普通的理由：
 * **渲染是只读的**。在渲染里改进程状态，等于把一个副作用藏进一个会被重试、会被并发、
 * 会被预渲染的路径里。它是「用户按了一下」这件事的产物，所以它归 action。
 */
export async function unlockButterflyLockAction(
  formData: FormData,
): Promise<ActionResult> {
  /*
    ══════════════════════════════════════════════════════════════════════════
      ⚠️ 它**刻意不做 `requireEditor`** —— 站主 2026-09-12 定的
    ══════════════════════════════════════════════════════════════════════════

    它更像 macOS 的「文件保险箱」：开机时验一次，而那一次**不需要你先能登进系统**。

    而且**必须**这样，否则会锁死：锁定时登录页要读验证码密钥（那是密文），
    而锁定的定义就是「读不出密文」—— 于是「站点被锁了一夜、管理员会话过期」
    会变成一块砖，只能去动数据库。管理员会话只有 12 小时，这不是个假设。

    所以**恢复密钥自己就是凭据**。它的强度撑得住这件事：80 bit 的熵，
    与一枚密码重置令牌同一量级，而且它是**唯一**能打开这批数据的东西 ——
    这一点在任何设计里都成立，多要一次登录并不会让它更安全。

    ⚠️ 代价说清楚：这一条路径**对未登录者可达**。挡住滥用的是下面那道限流
    （以及 2^80 次 GCM 解包不是一个可达的量级，见 `lib/keyring/keys.ts` 里
    那段恢复密钥为什么只要 80 bit 的论证）。
  */
  const forwarded = (await headers()).get("x-forwarded-for");
  const realIp = (await headers()).get("x-real-ip");
  const ipBucket = ipBucketFromHeaders(forwarded, realIp) ?? "unknown";

  const verdict = await consumeRateLimit({
    bucketKey: rateLimitBucket("butterfly.unlock", "ip", ipBucket),
    limit: UNLOCK_ATTEMPTS_PER_HOUR,
    windowMs: 60 * 60 * 1000,
  });

  if (!verdict.allowed) {
    void recordEvent({
      type: "rate.limited",
      ipBucket,
      feature: "settings.encryption",
      metadata: { action: "butterflyUnlock" },
    });

    return fail("FORBIDDEN", "尝试过于频繁，请稍后再试。");
  }

  /*
    ⚠️ 字段名是 `key` 而不是 `recoveryKey` —— 与那一页的伪装配套（见组件头部）。
    输入框上的 `name` 在页面源码里是看得见的，叫 `recoveryKey` 等于把伪装说破。
  */
  const recoveryKey = String(formData.get("key") ?? "").trim();

  if (recoveryKey === "") {
    return fail("VALIDATION", "请填写密码。");
  }

  const result = await unlockWithRecoveryKey(recoveryKey);

  if (!result.ok) {
    /*
      已经解锁、但库还没迁完的情形：管理员无凭据时会被更新页送回解锁页，若此处
      直接回失败，他就会卡在「不需要登录」与「更新页」之间来回。

      所以本支再证明一次持有恢复密钥（只读校验，不改任何状态），补发凭据后把人
      送回更新页。其是重新证明，不是绕过：校验不过时原样返回失败。
    */
    if (
      (await readMigrationPendingMarker()) === true &&
      (await canOpenWithRecoveryKey(recoveryKey))
    ) {
      await issueMigrationGrant();
      redirect(MIGRATION_PATH);
    }

    return result;
  }

  /*
    解锁成功之后执行一次判定器，把结论落成标记，并在有待迁时种下「刚解锁」凭据。

    判定器只有本支与后台门槛的一次性兜底两个调用点（理由见
    settings-encryption.ts 里该段：热路径上限是每个域一条 limit 1 查询，不该出现在
    每次渲染上）。

    整段吞掉失败：钥匙已经解开了、门也开了，判定或种 cookie 失败不该让站长以为
    解锁失败。代价是本次无引导到更新页，下次解锁或后台第一次访问会补上。
  */
  try {
    const pending = await hasPendingEncryption();

    await writeMigrationPendingMarker(pending);

    if (pending) await issueMigrationGrant();
  } catch (error) {
    console.warn("[butterfly] 解锁后的待迁判定失败，本次不引导更新页：", error);
  }

  /*
    ⚠️ 解锁成功之后**整棵树都要重画**：在此之前渲染出来的每一页（包括后台外壳
    自己）都是「读不出设置」的那个版本 —— 布局已经带着锁定的判断渲染过了。
  */
  revalidatePath("/", "layout");

  /*
    ══════════════════════════════════════════════════════════════════════════
      ⚠️ 回后台这一下由**服务端发起**（`redirect`），不交给客户端 `router.push`
    ══════════════════════════════════════════════════════════════════════════

    这不是风格问题。2026-09-12 站主实测：解锁**已经成功**（解锁地址都轮换掉了），
    但页面停在口令页不动。两个原因叠在一起：

      1. 那时候解锁状态是**模块作用域**的，而 Next 的开发服务器给每个路由入口
         各一份模块实例 —— 所以「解锁」发生在渲染时看不见的那一份里（已修，
         见 `lib/keyring` 里那段）；
      2. 客户端 `router.push("/dashboard")` 要赌两件事都对：`revalidatePath`
         把 Router Cache 里的旧布局清掉、以及紧接着那次软导航拿到的是新的那份。
         **赌输的样子正是「提示已解锁、页面不动」**，而刷新一次又好了 ——
         这类「刷新一下就好」最容易被当成偶发，然后一直留着。

    ⚠️ `redirect()` 会**抛**一个信号（所以它是这个函数的最后一个语句），
    由 Next 把它变成一次真正的导航。这一下让浏览器**重新走一遍请求**，
    上面那两个赌注都不需要了。

    ⚠️ 顺带解决了「临时页没被注销」那件事：解锁成功时地址已经换成新的一串
    （`rotateUnlockPath`），而浏览器被带到 `/dashboard` 之后，
    地址栏里那个旧地址自然就没了。
  */
  redirect("/dashboard");
}

/**
 * 把库里旧形态的值加密过来。「数据库需要更新」更新页的按钮调用该函数。
 *
 * -- 为什么要凭据 --
 *
 * 其是一个特权动作（会改库里的值），而锁定态下无后台会话 —— 解锁路径刻意不要求
 * 登录，否则会变成一块砖。所以凭据是「刚刚证明过持有恢复密钥」此事本身：
 * 解锁成功时种下，用过之后清掉，有效期 10 分钟（见 lib/security/migration-grant.ts
 * 的文件头：过期不会变成砖，更新页会把人送回解锁页重新证明一次）。
 *
 * -- 为什么不 redirect() --
 *
 * 客户端拿到 `redirectTo` 之后整页跳转（`window.location.assign`）。Server Action
 * 里的 `redirect()` 会把要清的 Set-Cookie 一起吞掉 —— 项目里已经踩过一次
 * （见 components/identity/consent-actions.tsx 的文件头）。所以此处只返回目标地址。
 *
 * -- 失败与凭据 --
 *
 * 失败时不清凭据：原因多半是某个域迁不动（原因进日志与返回值），管理员可以在
 * 有效期内直接重按。成功才清。
 */
export async function migratePendingEncryptionAction(): Promise<
  ActionResult<{ migrated: number; redirectTo: string }>
> {
  /*
    授权按保护级别分工，与更新页的守卫一致：

      · 高级保护 —— 「刚解锁」凭据。措辞不区分「无凭据」与「凭据过期」：两者对来访者
        要做的事相同（重新解锁一次），分开报会白送给定信息「凭据存在过多久」。
      · 标准保护 —— 管理员会话。标准保护下不存在解锁，凭据永远发不出来；
        此处若只认凭据，站点会永久停在更新页 —— 2026-10-17 线上事故即为此。
  */
  const granted = await hasMigrationGrant();

  if (!granted) {
    if (await migrationRequiresUnlock()) {
      return fail("FORBIDDEN", "更新未完成，请重试。");
    }

    const auth = await requireEditor("admin");

    if (!auth.ok) return fail("FORBIDDEN", "更新未完成，请重试。");
  }

  const outcome = await runPendingEncryptionMigration();

  if (!outcome.ok) return fail("FORBIDDEN", outcome.message);

  if (granted) await clearMigrationGrant();

  return ok({ migrated: outcome.migrated, redirectTo: "/dashboard" });
}

/* --- 只读校验：密钥是否抄对了 --- */

/**
 * 校验一枚恢复密钥能不能打开本站。只读，不改任何状态。
 *
 * -- 用途 --
 *
 * 「保存恢复密钥」一屏之后的再输一次确认：OOBE 第 11 步与后台「安全与加密」两处。
 * 目标是让站长在离开该屏之前发现「抄错了一个字符」，而不是在重启之后。
 *
 * 本入口不是一条解锁路径：底层 `canOpenWithRecoveryKey()` 试解一次就把结果丢掉，
 * 不往进程内存里放任何材料（`unlockButterflyLockAction` 才做该动作，而且该动作不满足
 * 只读）。两者混用会让「刚生成了密钥」悄悄变成「站点已经解锁」，从而把「重启后需要
 * 人工解锁」的真实边界抹掉。
 *
 * 绝不要改用关闭高级保护来实现校验：该做法会把保护级别转回标准，并当场让该枚密钥失效
 * —— 用户按错一次就等于把刚保存的钥匙毁掉。
 *
 * -- 入参与返回（契约，2026-10-15 冻结）--
 *
 *   verifyRecoveryKeyAction({ recoveryKey: string })
 *     返回 ActionResult<{ matches: boolean }>
 *
 *   会话或权限不通过：{ ok: false, code: "FORBIDDEN", message }（requireEditor 原样回执）
 *   校验通过：{ ok: true, data: { matches: true } }
 *   校验不通过：{ ok: true, data: { matches: false } }
 *
 * 「不对」走 `ok: true` 而不是 `fail(...)`：该结果是本次检查的预期结果之一，不是请求
 * 出了问题。界面因此只有一个分支要判（会话失效就去登录；否则看 matches）。空串、短串、
 * 格式不对同样是 `matches: false` —— 不区分「格式错」与「密钥错」，因为用户要做的事
 * 一样：重新核对一遍。
 *
 * -- 不泄露 --
 *
 * 返回值里只有布尔：不回显输入、不带任何派生材料。本函数也不写审计事件（用户抄错一次
 * 不是安全事件，写下来只会把真正的信号淹掉），更不把密钥写进日志。
 */
export async function verifyRecoveryKeyAction(input: {
  recoveryKey: string;
}): Promise<ActionResult<{ matches: boolean }>> {
  const auth = await requireEditor();
  if (!auth.ok) return auth;

  const matches = await canOpenWithRecoveryKey(
    typeof input?.recoveryKey === "string" ? input.recoveryKey : "",
  );

  return ok({ matches });
}
