"use server";

import { revalidatePath } from "next/cache";

import { requireEditor } from "@/lib/auth/guard";
import { IDENTITY_NAME } from "@/lib/brand";
import { fail, type ActionResult } from "@/lib/errors";
import { setIdentityMode } from "@/lib/identity/console/mode";
import { connectFederation } from "@/lib/identity/federation";
import { stepNumber } from "@/lib/oobe/routing";
import type { OobeStepId } from "@/lib/oobe/steps";
import { getDescriptor } from "@/lib/settings/registry";
import { valueSchemaFor } from "@/lib/settings/schema";
import { saveOobeProgress } from "@/lib/services/oobe";
import {
  normalizeSiteUrl,
  setSiteUrl,
} from "@/lib/services/setup";
import { getCommittedSettingValue, upsertSetting } from "@/lib/services/settings";
import { hasAdmin } from "@/lib/services/users";

/*
  管理员创建前的安装操作由 requireOobe 守卫。创建管理员并建立会话后，
  站点设置和初始化收尾由 requireEditor 守卫。
*/

/** 向导的门：**只在一个还没有管理员的站点上放行**。 */
async function requireOobe(): Promise<ActionResult<null>> {
  if (await hasAdmin()) {
    return fail(
      "FORBIDDEN",
      "本站点已经创建过管理员账号，本步骤不可重复执行。",
    );
  }

  return { ok: true, data: null };
}

/** 只有进度保存跨越管理员创建前后的两道门。 */
async function requireOobeOrEditor(): Promise<boolean> {
  if ((await requireOobe()).ok) return true;

  return (await requireEditor()).ok;
}

/**
 * 按注册表写一条设置。
 *
 * ⚠️ 元数据（分类 / 说明 / 暴露域）**照注册表带过去** —— 与
 * `setIdentityMode` 里那一段同一条理由：不这么办的话，同一条设置在两条写入
 * 路径下会有两套元数据，而设置列表按分类分组、按暴露域判定时会看出差别。
 *
 * ⚠️ 值走 `valueSchemaFor()` 校验（那是**值**那一套，不是表单那一套）。
 * 界面上那个控件给什么不作数 —— 这是服务端。
 */
async function writeSetting(key: string, value: unknown): Promise<void> {
  const descriptor = getDescriptor(key);

  if (!descriptor) {
    throw new Error(`设置注册表里没有 "${key}"。`);
  }

  const parsed = valueSchemaFor(descriptor).safeParse(value);

  if (!parsed.success) {
    throw new Error(`「${descriptor.label}」的值不合法。`);
  }

  const result = await upsertSetting({
    key,
    value: parsed.data,
    category: descriptor.group,
    description: descriptor.description,
    exposure: descriptor.exposure,
  });

  if (!result.ok) throw new Error(result.message);
}

/* -------------------------------------------------------------------------- */
/* 进度                                                                        */
/* -------------------------------------------------------------------------- */

/**
 * 记下「某一步走完了」。
 *
 * 某一步不在本通道的步骤表里时，什么都不做。
 *
 * 正式版与内测版的步骤表不同（见 `lib/oobe/steps.ts` 文件头）：同一个 id 在
 * 两张表里序号不同，而且各自的表里都可能没有该 id（正式版没有 NDA 一步，
 * 内测版没有「许可与隐私」一步）。因此此处按 id 现查，查不到就跳过，
 * 而不是把 `undefined` 当步号写进进度（否则会写坏 `system.oobe.progress`，
 * 症状是「向导下次从奇怪的一格开始」，没人会去查一个数字）。
 *
 * 跳过不等于「进度不前进」：客户端紧接着的 `advance()` 会调
 * `saveOobeStepAction(next)`，该句与步骤表无关，锁照样抬得起来。
 * 此处记的一笔是「服务端确认该步的写入成功了」，属于双保险。
 */
async function markStepDone(id: OobeStepId): Promise<void> {
  const step = stepNumber(id);
  if (step === undefined) return;

  await saveOobeProgress(step);
}

/**
 * 记下向导当前走到哪一步。
 *
 * 该动作不做前进校验：谁都能把自己标到最后一格。没有风险：进度只决定
 * 「渲染哪一屏」，每一屏真正的写入各有自己的门与校验。做成有状态的校验反而
 * 会引入「进度与服务端不一致」这类难查的故障。
 */
export async function saveOobeStepAction(step: number): Promise<void> {
  // ⚠️ 它横跨向导的两半，所以两道门都要认 —— 理由见 `requireOobeOrEditor()`。
  if (!(await requireOobeOrEditor())) return;

  await saveOobeProgress(step);
  revalidatePath("/oobe");
}

/* -------------------------------------------------------------------------- */
/* 第 2 步 · 国家或地区 → 时区                                                   */
/* -------------------------------------------------------------------------- */

/** 时区必须是运行时认识的那个 —— 从 `Intl` 拿白名单，与界面同一个来源。 */
function isKnownTimeZone(value: string): boolean {
  try {
    return Intl.supportedValuesOf("timeZone").includes(value);
  } catch {
    // 运行时不支持 `supportedValuesOf` 时不做白名单，但仍要求非空。
    return value.length > 0;
  }
}

export async function saveOobeLocaleAction(input: {
  countryCode: string;
  timeZone: string;
}): Promise<ActionResult<{ timeZone: string }>> {
  const gate = await requireOobe();
  if (!gate.ok) return gate;

  const timeZone = input.timeZone.trim();

  if (!isKnownTimeZone(timeZone)) {
    return fail("VALIDATION", "请选择一个有效的时区。");
  }

  await writeSetting("site.timezone", timeZone);
  await markStepDone("locale");
  revalidatePath("/", "layout");

  return { ok: true, data: { timeZone } };
}

/* -------------------------------------------------------------------------- */
/* 第 3 步 · 许可与隐私                                                         */
/* -------------------------------------------------------------------------- */

export type OobeAcceptedDocument = "license";

/** 记录对随社区版分发的许可证的确认。 */
export async function acceptOobeDocumentAction(
  document: OobeAcceptedDocument,
): Promise<void> {
  if (document !== "license" || !(await requireOobe()).ok) return;

  await markStepDone("terms");
  revalidatePath("/oobe");
}

/* -------------------------------------------------------------------------- */
/* 第 4 步 · 站点地址                                                          */
/* -------------------------------------------------------------------------- */

export type OobeSiteUrlState = ActionResult<{ siteUrl: string }> | null;

/**
 * 写入站点地址。
 *
 * ⚠️ 校验在这里做，**不**依赖界面上那个输入框 —— 一个不合法的站点地址进库之后，
 * 症状要到身份中心的回调指向一个不存在的地方时才出现，而那时没人会想到
 * 是初始化那一步写坏的。
 */
export async function saveOobeSiteUrlAction(
  _previous: OobeSiteUrlState,
  formData: FormData,
): Promise<OobeSiteUrlState> {
  const gate = await requireOobe();
  if (!gate.ok) return gate;

  const siteUrl = normalizeSiteUrl(formData.get("siteUrl"));

  if (!siteUrl) {
    return fail("VALIDATION", "请输入以 http:// 或 https:// 开头的完整地址。");
  }

  await setSiteUrl(siteUrl);
  await markStepDone("network");
  revalidatePath("/", "layout");

  return { ok: true, data: { siteUrl } };
}

/* -------------------------------------------------------------------------- */
/* 第 9 步 · 统一身份中心                                                       */
/* -------------------------------------------------------------------------- */

/**
 * 启用统一身份中心（或不启用）。
 *
 * ⚠️ 第 9 步在管理员之前，所以走的是 `requireOobe()` —— 现有的
 * `setIdentityModeAction` 要 `requireEditor()`，那一步调不动它。
 *
 * ⚠️ `setIdentityMode` 开启主站时会 **provision 本站自身的客户端三件套**，
 * 需要站点名与对外地址。站点名此刻还没设（那是第 12 步），所以用站点地址的
 * 主机名兜底 —— 它是一个**默认值**，站长在第 12 步或后台可以改，而
 * 三件套的 name 字段改起来是安全的（它不参与任何校验）。
 */
export async function saveOobeIdentityAction(input: {
  mode: "off" | "hub" | "spoke";
  siteName: string;
  /**
   * ⚠️ **issuer 不从这里传** —— 服务端自己读 `site.url`。
   *
   * 上一版犯过两个错，根因是同一个（把「名字」与「地址」当成可以互换的）：
   *
   *   1. 拿 `siteName` 当 issuer 传给 `setIdentityMode` —— 那一步会去
   *      `provisionSelfHosting({ siteName, issuer })`，而 issuer 是「本站对外
   *      地址」，不是名字。于是它在内部失败：按钮点下去有响应、却永远走不到
   *      下一步。站主 2026-09-13 报的「设置为主站后点击继续无法继续」就是它。
   *   2. 就算把 `siteUrl` 从客户端传过来也不对：那是**服务端渲染时**的值，
   *      而用户可能在第 4 步改过它 —— 传过来的是旧值。
   *
   * 所以 issuer 由这一层现读，客户端一个字都不参与。
   */
  /** 从站模式要连的那台身份中心。 */
  remote?: { issuer: string; clientId: string; clientSecret: string };
}): Promise<ActionResult<null>> {
  const gate = await requireOobe();
  if (!gate.ok) return gate;

  const siteUrl = await getCommittedSettingValue<string>("site.url", "");

  /*
    ⚠️ **从站要先连上远端，再写模式。**

    顺序不能反：`getFederation()` 只认一条 active 的 outbound 非自身行，
    而 `connectFederation()` 正是写那一行的。先写模式的话，中间那段时间
    站点「是从站但没有远端」—— 而 `bindingTarget()` 与 SSO 入口在那状态下
    都是死的，排查起来要绕一圈。
  */
  if (input.mode === "spoke") {
    const remote = input.remote;

    if (!remote?.issuer.trim() || !remote.clientId.trim() || !remote.clientSecret.trim()) {
      return fail("VALIDATION", `请填写${IDENTITY_NAME}的地址、应用标识与应用密钥。`);
    }

    await connectFederation({
      // 标签只用于后台列表显示，用地址本身最不容易误导。
      label: remote.issuer.trim(),
      issuer: remote.issuer,
      clientId: remote.clientId.trim(),
      clientSecret: remote.clientSecret.trim(),
    });
  }

  if (input.mode === "hub" && !siteUrl.trim()) {
    return fail("VALIDATION", "缺少站点地址，无法以主站方式启用。");
  }

  await setIdentityMode({
    enabled: input.mode !== "off",
    role: input.mode === "spoke" ? "spoke" : "hub",
    /*
      ⚠️ 装的时候**不开**「登录窗即身份表单」，与注册表里那一项的默认值一致。

      这一步装的是「身份中心开不开、以什么身份开」，而这一项问的是「站内那个
      登录窗要不要换个长相」。它是主站下才成立的一个**呈现选择**，装着的时候
      由一个没看过前台长什么样的向导替人定下来不合适 —— 站主装完在运行模式页
      上看得见它，那时再决定。
    */
    inlineLogin: false,
    /*
      `self` 只在**开启主站**时才需要 —— 从站不持有自己也当发证方的那套密钥
      （见 `lib/identity/mode.ts` 的 `isIdpLive`）。关闭时也不需要。

      ⚠️ `issuer` 用的是 `siteUrl`（对外地址），`siteName` 只是那个客户端的
      显示名 —— 两者不能互换，上一版就是在这里把它们弄混的。
    */
    self:
      input.mode === "hub"
        ? { siteName: input.siteName, issuer: siteUrl.trim() }
        : undefined,
  });

  await markStepDone("identity");
  revalidatePath("/", "layout");

  return { ok: true, data: null };
}

/* -------------------------------------------------------------------------- */
/* 第 12~13 步 · 管理员已存在，走正常的后台编辑权限                              */
/* -------------------------------------------------------------------------- */

/** 第 12 步 · 站点信息。 */
export async function saveOobeSiteInfoAction(input: {
  title: string;
  description: string;
  indexable: boolean;
}): Promise<ActionResult<null>> {
  const auth = await requireEditor();
  if (!auth.ok) return auth;

  await writeSetting("site.title", input.title.trim());
  await writeSetting("site.description", input.description.trim());
  await writeSetting("seo.indexable", input.indexable);

  await markStepDone("siteInfo");
  revalidatePath("/", "layout");

  return { ok: true, data: null };
}

/** 第 13 步 · 外观。写完这一步，向导就结束了。 */
export async function saveOobeAppearanceAction(input: {
  themeMode: "system" | "light" | "dark";
  brandLight: string;
  brandDark: string;
  /**
   * 「同调品牌色」。
   *
   * ⚠️ 它**照常写上**，即使此刻为 `true` 且 `brandDark` 与 `brandLight` 相同 ——
   * 那个值不是废数据：用户把开关关掉时要能回到他之前单独调过的深色，而不是回到
   * 一个被覆盖掉的浅色。折算发生在读取那一层（`lib/appearance.ts`），这一层只管存。
   */
  brandLinked: boolean;
}): Promise<ActionResult<null>> {
  const auth = await requireEditor();
  if (!auth.ok) return auth;

  await writeSetting("appearance.themeMode", input.themeMode);
  await writeSetting("appearance.brandLight", input.brandLight);
  await writeSetting("appearance.brandDark", input.brandDark);
  await writeSetting("appearance.brandLinked", input.brandLinked);

  await markStepDone("appearance");
  revalidatePath("/", "layout");

  return { ok: true, data: null };
}

/* -------------------------------------------------------------------------- */
/* 收尾                                                                        */
/* -------------------------------------------------------------------------- */

/**
 * 全部完成 —— 写下「已初始化」并把会话送到后台。
 *
 * ⚠️ **`system.initialized` 留到最后写**，这是有意的：`isInitialized()` 一为真，
 * `/oobe` 就对所有人关门。提前写的话，一个走到一半的向导会被自己的守卫挡在外面。
 *
 * ⚠️ 它是最后一步，所以用 `requireEditor()` —— 那时管理员已经存在且已登录。
 * 但仍然**要求 `!isInitialized()`**，否则一个人可以反复跑来「完成初始化」。
 */
export async function finishOobeAction(): Promise<ActionResult<null>> {
  const auth = await requireEditor();
  if (!auth.ok) return auth;

  const { isInitialized, markInitialized } = await import("@/lib/services/setup");

  if (await isInitialized()) {
    return fail("FORBIDDEN", "本站点已完成初始化，无法重复执行。");
  }

  await markInitialized();
  revalidatePath("/", "layout");

  return { ok: true, data: null };
}
