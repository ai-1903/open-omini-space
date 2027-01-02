"use server";

import { customAssetKind, parseCustomAssetValue } from "@/lib/custom-assets";
import { writeCustomAsset } from "@/lib/services/custom-assets";
import { revalidatePath } from "next/cache";
import { z } from "zod";

import { APP_REGISTRY_KEY_PREFIX, setAppEnabled } from "@/lib/apps/registry";
import { requireDashboardEditorAction } from "@/lib/auth/guard";
import { fail, ok, type ActionResult } from "@/lib/errors";
import { logOperation } from "@/lib/logs/write";
import { publishRealtimeEvent } from "@/lib/realtime/bus";
import {
  DEFAULT_SETTING_OWNER,
  DEFAULT_VALUE_TYPE,
  isEnvSettingKey,
  isValueTypeAllowed,
  valueTypeMeta,
  type SettingOwnerId,
  type ValueTypeId,
} from "@/lib/settings/content";
import {
  findKnownCustomKey,
  findKnownCustomKeyByName,
} from "@/lib/settings/custom-keys";
import {
  MULTI_VALUE_CONTROLS,
  SECRET_CONTROLS,
  SETTINGS,
  getDescriptor,
} from "@/lib/settings/registry";
import { AIR_CODE_JS_KEY, isCustomCodeSetting } from "@/lib/settings/air-code";
import { formSchemaFor } from "@/lib/settings/schema";
import { PUBLIC_APPS, PUBLIC_PATH_KEYS, saveAppPublicPaths, type PublicApp } from "@/lib/services/public-paths";
import { saveSlotPath } from "@/lib/services/site-paths";
import { PATH_SLOTS } from "@/lib/site-paths";
import { validateAirCodeValue } from "@/lib/services/air-code";
import { pruneReplacedAssets } from "@/lib/services/media";
import {
  deleteSetting,
  getSetting,
  getSettingValue,
  updateSetting,
  upsertSetting,
  upsertSettingsAtomically,
} from "@/lib/services/settings";
import {
  DEFAULT_SETTING_CATEGORY,
  composeSettingKey,
  customSettingFormSchema,
  parseValueForType,
} from "@/lib/validation/settings";

/**
 * Server Actions for site settings.
 *
 * A `"use server"` module may only export async functions — exporting a plain
 * constant from here makes the whole module fail to compile with "the module
 * has no exports at all". Types are erased and so are fine; runtime values are
 * not, which is why tag constants live in `lib/cache-tags.ts`.
 */

type SettingsFailure = Extract<ActionResult<{ key: string }>, { ok: false }> & {
  savedKeys?: readonly string[];
};

export type SettingsFormState = Extract<ActionResult<{ key: string }>, { ok: true }> | SettingsFailure | null;

/**
 * Settings are read by the site header and footer, so they appear on every
 * page — invalidating one route is not enough.
 *
 * `revalidatePath("/dashboard/settings")` used to be here and is now wrong: the
 * settings page lives at `/dashboard/settings/[group]`, and a path without the
 * dynamic segment does not cover its children. Revalidating from the root
 * layout covers everything below it, which is what "a setting changed" means.
 */
function invalidateSettings() {
  revalidatePath("/", "layout");

  /*
    设置是全站的：站名、外观主题、导航、页脚都从它来，前台每一页都在用。所以这
    一条是 refresh 档 —— 访客手上那一页现在就是不对的，值得直接刷新。

    接在这个收口函数里而不是各个保存动作里：四个设置动作
    （`saveSettingsAction` / `saveCustomSettingAction` / `clearSettingSecretAction`
    / `deleteSettingAction`）全都走它，接一处等于全覆盖，将来加新的设置动作也不会漏。

    上面那句 `revalidatePath` 管的是**缓存**（后续请求拿到新的），这一句管的是
    **已经在看页面的访客**。两件事，缺一个都会让人觉得「改了没生效」。
  */
  publishRealtimeEvent({
    topic: "settings",
    behavior: "refresh",
    message: "站点设置已更新",
  });
}

function isManagedPathSetting(key: string): boolean {
  return Object.values(PUBLIC_PATH_KEYS).some((pathKey) => pathKey === key) ||
    PATH_SLOTS.some((slot) => slot.settingKey === key);
}

/**
 * `apps.<id>.enabled` 到 App id 的映射。
 *
 * 只在保存设置路径上识别「某项是 App 启用开关」。写成函数而不是在循环里内联正则：
 * 键名形状是注册表约定的一部分，两处各写一遍迟早会分叉。
 */
const APP_ENABLED_KEY_PATTERN = /^apps\.([a-z][a-zA-Z0-9]*)\.enabled$/;

function appEnabledToggle(key: string): { appId: string } | null {
  const match = APP_ENABLED_KEY_PATTERN.exec(key);
  return match ? { appId: match[1] } : null;
}

/**
 * Saves the dashboard's settings form.
 *
 * Values are validated one at a time so a single bad field does not roll back
 * the good ones silently — the caller gets per-field errors alongside whatever
 * succeeded.
 */
export async function saveSettingsAction(
  _prevState: SettingsFormState,
  formData: FormData,
): Promise<SettingsFormState> {
  const auth = await requireDashboardEditorAction();
  if (!auth.ok) return auth;

  if (auth.data.role !== "admin" && [...formData.keys()].some(isCustomCodeSetting)) {
    return fail("FORBIDDEN", "只有管理员可以修改前台自定义代码。");
  }

  const fieldErrors: Record<string, string[]> = {};
  const saved: string[] = [];

  const codeSettings = [];
  for (const key of [...new Set(formData.keys())].filter(isCustomCodeSetting)) {
    const descriptor = getDescriptor(key);
    const parsed = descriptor && formSchemaFor(descriptor)?.safeParse(formData.getAll(key).at(-1));
    if (!descriptor || !parsed?.success) {
      fieldErrors[key] = parsed?.error?.issues.map((issue) => issue.message) ?? ["代码配置无效。"];
      continue;
    }

    codeSettings.push({
      key,
      value: parsed.data,
      category: descriptor.group,
      description: descriptor.description,
      exposure: descriptor.exposure,
      owner: key === AIR_CODE_JS_KEY ? "custom" : "system",
    });
  }

  if (Object.keys(fieldErrors).length > 0) {
    return fail("VALIDATION", "请检查自定义代码设置。", fieldErrors);
  }
  if (codeSettings.length > 0) {
    const codeResult = await upsertSettingsAtomically(codeSettings);
    if (!codeResult.ok) return codeResult;
    saved.push(...codeResult.data.map(({ key }) => key));
    invalidateSettings();
  }

  const appPaths: Partial<Record<PublicApp, string>> = {};
  for (const app of PUBLIC_APPS) {
    const values = formData.getAll(PUBLIC_PATH_KEYS[app]);
    if (values.length > 0) appPaths[app] = String(values.at(-1));
  }
  if (Object.keys(appPaths).length > 0) {
    const result = await saveAppPublicPaths(appPaths);
    if (result.ok) {
      saved.push(...PUBLIC_APPS.filter((app) => appPaths[app] !== undefined).map((app) => PUBLIC_PATH_KEYS[app]));
      invalidateSettings();
    } else {
      for (const app of PUBLIC_APPS) {
        if (appPaths[app] !== undefined) {
          fieldErrors[PUBLIC_PATH_KEYS[app]] = result.fieldErrors?.[app] ?? [result.message];
        }
      }
    }
  }
  for (const slot of PATH_SLOTS) {
    const values = formData.getAll(slot.settingKey);
    if (values.length === 0) continue;
    const result = await saveSlotPath(slot.id, String(values.at(-1)));
    if (result.ok) {
      saved.push(slot.settingKey);
      invalidateSettings();
    } else {
      fieldErrors[slot.settingKey] = [result.problems.path];
    }
  }

  // Iterated over the registry rather than the submitted entries, so a client
  // cannot invent a new setting name by posting extra form fields, and a
  // checkbox that submits both "false" (hidden) and "true" (checked) can be
  // resolved deterministically to the last value.
  //
  // The metadata written back — category, description, exposure — comes from
  // the descriptor, not from the form. A submission cannot change where a
  // setting lives or how far it is allowed to travel.
  //
  // A key with **no** entries at all is skipped. That is what makes a field
  // hidden by `visibleWhen` behave correctly: it renders no inputs, submits
  // nothing, and the stored value is left exactly as it was. Toggling another
  // switch back and forth therefore cannot wipe a list the admin already chose.
  for (const descriptor of SETTINGS) {
    if (isCustomCodeSetting(descriptor.key) || isManagedPathSetting(descriptor.key)) continue;
    const all = formData.getAll(descriptor.key);

    /*
      被代码钉死的项：不管提交了什么，一律写注册表里的值。

      本段排在最前面，为的是让下面「没提交就跳过」一条不适用于钉死项。界面把钉死项
      的开关渲染成禁用，而 Base UI 的开关一旦禁用就不提交值，于是保存环节收不到任何
      东西。按下面规则跳过的话，库里会一直留着上一次写进去的值（一台从正式版换过来
      的机器上，就是站主当年设为关的 false），而界面显示的是 default，两边从此说的
      不是一件事。

      写而不是跳过，是为了让库里一行与生效值一致：读的人不必先知道有「钉死」一回事。
      代价是每次保存该节都会 upsert 一次，幂等，可以接受。
    */
    if (descriptor.locked) {
      const pinned = await upsertSetting({
        key: descriptor.key,
        value: descriptor.default,
        category: descriptor.group,
        description: descriptor.description,
        exposure: descriptor.exposure,
      });

      if (pinned.ok) {
        saved.push(descriptor.key);
      } else if (pinned.fieldErrors) {
        Object.assign(fieldErrors, pinned.fieldErrors);
      } else {
        fieldErrors[descriptor.key] = [pinned.message];
      }

      continue;
    }

    if (all.length === 0) continue;

    const schema = formSchemaFor(descriptor);
    // `custom` controls render a read-only placeholder instead of an input, so
    // there is nothing to parse. Skipping is honest; a fallback parser would
    // silently accept a shape nothing validated.
    if (!schema) continue;

    /*
      Most controls submit a *single* value, and `getAll` is used there only so
      that a checkbox pair resolves to the last entry deterministically. The
      list-shaped ones (`MULTI_VALUE_CONTROLS`) submit the whole array as the
      value, so it is handed over as it stands rather than collapsed.

      ── 这一行曾经写死成 `=== "checkbox-list"`，那是个 bug ──────────────────
      `media-list` 一直是多值提交（它的表单 schema 里有和 `checkbox-list` 一模一样
      的空串哨兵过滤），却因为没被列进那个判断而**被折叠成最后一个字符串**，再喂给
      期望数组的 schema —— 于是「预设封面」那一项**永远保存失败**。

      它一直没暴露，是因为那一项只在「无封面占位 = 使用预设图」时才渲染；切到那个
      模式并选了图的人，会看到一个说不清原因的校验错误。

      改成查注册表里那张集合之后，**新增一个数组型控件只需要在那一处登记**，
      不必回到这里改一个藏在别处的三元表达式。
    */
    let input: string | string[];

    /*
      ══════════════════════════════════════════════════════════════════════
        只写控件：空框 = 不修改
      ══════════════════════════════════════════════════════════════════════
      只写字段的值不回显，所以表单**永远**渲染一个空框。于是空串只有一个含义：
      「别动它」。若把它当成「清空」，那每次保存这一块都会把密钥抹掉，而站主什么都
      没做，并且没有任何提示。

      ── 这里不再需要任何「清除信号」 ──────────────────────────────────────
      曾经需要一个额外的隐藏字段来区分「不修改」与「清空」，因为两者提交上来的都是
      空框。现在**清空根本不走这条路径** —— 它由 `clearSettingSecretAction` 单独处理
      （点按钮 → 弹窗确认 → 即时生效）。两条路分开之后，这一边就只剩一个含义了。

      跳过（`continue`）而不是写入一个空串：前者是「库里那一行原样不动」。对一个从未
      设过的密钥两者最终状态一样，但对一个已设的密钥，差别就是「还在」与「没了」。
    */
    if (SECRET_CONTROLS.has(descriptor.control)) {
      const submitted = String(all[all.length - 1] ?? "").trim();
      if (submitted === "") continue;
      input = submitted;
    } else {
      input = MULTI_VALUE_CONTROLS.has(descriptor.control)
        ? all.map((value) => String(value))
        : String(all[all.length - 1]);
    }

    const parsed = schema.safeParse(input);

    if (!parsed.success) {
      fieldErrors[descriptor.key] = parsed.error.issues.map(
        (issue) => issue.message,
      );
      continue;
    }

    /*
      跨字段必填：另一个字段选了某个值时，本项不能为空。

      ── 为什么读 FormData 而不是等所有字段都解析完 ──────────────────────────
      规则天然要同时看到两个字段，而这一轮只看得到一个。等第二轮再回看是另一个做法，
      但那要把所有写入挪到解析之后 —— 而「一个字段出错不影响别的字段」是这里既有的
      语义（见函数开头），为了加一条规则把它改掉不值得。另一个字段的值本来就在同一份
      `FormData` 里，直接读它即可。

      表单里所有控件提交的都是字符串，所以比较统一走 `String`，布尔型的
      "true"/"false" 也一并覆盖。

      「空」按控件的值来定：清单类是空数组，其余是空串。判定放在 `continue` 之前、
      写入之前，所以被拦下的这一项**不会**落库，而同一份表单里别的字段照常保存。
    */
    if (descriptor.requiredWhen) {
      const rule = descriptor.requiredWhen;
      const gate = formData.get(rule.key);
      const gateMatches = gate !== null && String(gate) === String(rule.equals);

      const isEmpty = Array.isArray(parsed.data)
        ? parsed.data.length === 0
        : parsed.data === "";

      if (gateMatches && isEmpty) {
        fieldErrors[descriptor.key] = [rule.message];
        continue;
      }
    }

    /*
      App 启用开关有两个写入目标：注册表（页面模板可用性的判据）与旧的
      `apps.<id>.enabled`（现存读取方仍在读该值）。两个目标都由 `setAppEnabled`
      一次写完，因此本项不走下面的普通 upsert —— 分开写会多一次「只写成功一半」
      的窗口。
    */
    const toggle = appEnabledToggle(descriptor.key);
    if (toggle) {
      const result = await setAppEnabled(toggle.appId, parsed.data === true);

      if (result.ok) {
        saved.push(descriptor.key);
      } else if (result.fieldErrors) {
        Object.assign(fieldErrors, result.fieldErrors);
      } else {
        fieldErrors[descriptor.key] = [result.message];
      }

      continue;
    }

    /*
      写之前先把旧值读出来 —— 保存之后要用它判断有哪些上传文件被换掉了。

      ── 为什么必须给 `parse` ────────────────────────────────────────────
      只写 `getSettingValue<unknown>(key, null)` 会**永远**拿到 `null`：`resolveValue`
      在值与兜底类型不符时退回兜底，而 `null` 的 `typeof` 是 `"object"`，与存着的
      字符串、数组都不符。于是「替换资源时自动删旧文件」静默失效 —— 保存正常、没有
      报错，只是磁盘上的旧文件一直留着。

      `(value) => value` 让取值原样通过那道守卫，同时保留了「键不存在时是 null」这个
      有用的语义（`pruneReplacedAssets` 对 null 什么也不做）。
    */
    const previous = await getSettingValue<unknown>(
      descriptor.key,
      null,
      (value) => value,
    );

    const result = await upsertSetting({
      key: descriptor.key,
      value: parsed.data,
      category: descriptor.group,
      description: descriptor.description,
      exposure: descriptor.exposure,
    });

    if (result.ok) {
      saved.push(descriptor.key);
      // 「系统资源替换时自动删旧文件」。见 `services/media.ts` 里那条规则。
      await pruneReplacedAssets(previous, parsed.data);
    } else if (result.fieldErrors) {
      Object.assign(fieldErrors, result.fieldErrors);
    } else {
      fieldErrors[descriptor.key] = [result.message];
    }
  }

  const hasErrors = Object.keys(fieldErrors).length > 0;
  if (saved.length > 0) {
    await logOperation(auth.data.id, {
      level: hasErrors ? "warning" : "success",
      event: "settings.saved",
      message: hasErrors ? "保存了部分站点设置。" : "保存了站点设置。",
      detail: { keys: saved },
    });
  }

  if (!hasErrors || saved.length > 0) invalidateSettings();
  if (hasErrors) {
    const savedKeys = saved.filter((key) => formData.has(key));
    return {
      ok: false,
      code: "VALIDATION",
      message: savedKeys.length > 0 ? "已保存有效设置，请检查标记的字段。" : "请检查标记的字段。",
      fieldErrors,
      savedKeys,
    };
  }
  return { ok: true, data: { key: saved.join(",") } };
}

/**
 * 清空一个只写字段（密钥）。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它**独立于保存**，这是站主定的
 * ══════════════════════════════════════════════════════════════════════════
 * 「点重置密钥 → 弹窗确认 → 即时生效」。做成保存的一部分会有两个问题：
 *
 *   1. **必须多带一个信号字段。** 表单永远渲染空框，所以「不修改」与「清空」提交上来
 *      的都是空串，得额外带一个隐藏字段才分得开 —— 而那是绕路：两条语义不同的路本来
 *      就不该挤进同一个提交。
 *   2. **清空是一个危险动作，不该跟着一次普通保存顺带发生。** 保存那一栏的预期是
 *      「把我改的存上」，而不是「顺便把一个我没碰过的密钥删了」。
 *
 * ── 为什么要校验这个键**确实**是一个只写字段 ─────────────────────────────
 * 入参是一个从客户端来的裸键名。不校验的话，任何设置都能被它清空 ——
 * 比如 `maintenance.enabled`。这个 action 只该管密钥，所以它自己检查，不指望调用方。
 */
export async function clearSettingSecretAction(
  key: string,
): Promise<ActionResult<undefined>> {
  const auth = await requireDashboardEditorAction();
  if (!auth.ok) return auth;

  const descriptor = getDescriptor(key);

  if (!descriptor || !SECRET_CONTROLS.has(descriptor.control)) {
    return fail("FORBIDDEN", "这不是一个可以重置的密钥。");
  }

  const result = await upsertSetting({
    key: descriptor.key,
    value: "",
    category: descriptor.group,
    description: descriptor.description,
    exposure: descriptor.exposure,
  });

  if (!result.ok) return result;

  invalidateSettings();
  return ok();
}

/**
 * 新增或修改一个自定义配置项。
 *
 * 一个 action 管两件事，因为它们**是**同一件事：整份表单提交上去，服务端看有没有带上
 * `originalKey` 来决定是插入还是就地更新。分成两个 action 的话，那张表单就得有两个
 * `useActionState`、两套 pending 状态、两处 toast，而它们的分支只差最后一行。
 *
 * ── 键名为什么在这里合成 ────────────────────────────────────────────────
 * 表单收的是「注册域」与「名称」两个字段，而存储层要的是一个点分键。合成放在服务端，
 * 是为了让这件事只发生一次 —— 客户端也拼一份的话，两边的规则迟早会有一处不一样，
 * 而症状是「存进去的键名和在界面上看到的不同」，一个非常难查的错。
 *
 * ── 值为什么按类型解析 ──────────────────────────────────────────────────
 * 值的字符串要先按**声明的类型**解析成要入库的东西（见 `parseValueForType`），所以它
 * 不能和其余字段一起交给 `customSettingFormSchema` 一次性校验 —— 校验的规则取决于同一份
 * 表单里的另一个字段。这里先读类型，再解析值，最后才把整份对象交给 schema。
 */
export async function saveCustomSettingAction(
  _prevState: SettingsFormState,
  formData: FormData,
): Promise<SettingsFormState> {
  const auth = await requireDashboardEditorAction();
  if (!auth.ok) return auth;

  const originalKey = formData.get("originalKey");
  const editingKey = typeof originalKey === "string" && originalKey !== "";

  if (editingKey && (isCustomCodeSetting(originalKey) || isManagedPathSetting(originalKey))) {
    return fail("FORBIDDEN", "请在对应的设置表单中修改此项。");
  }
  if (editingKey && originalKey.trim() === "system.customAssetsVersion") return fail("FORBIDDEN", "资源版本由系统维护。");
  const existing = editingKey ? await getSetting(originalKey) : null;

  const rawType = formData.get("valueType");
  const valueType = (
    typeof rawType === "string" && rawType !== ""
      ? rawType
      : (existing?.valueType ?? DEFAULT_VALUE_TYPE)
  ) as ValueTypeId;

  const owner = (
    typeof formData.get("owner") === "string"
      ? formData.get("owner")
      : (existing?.owner ?? DEFAULT_SETTING_OWNER)
  ) as SettingOwnerId;

  /*
    非「自定义」的项，编辑时**保留库里已有的值**。

    那一栏在界面上是只读的，表单交上来的只是原值的序列化副本 —— 让一次「改说明」的保存
    把值按序列化格式重写一遍，等于用一个可能不等价的表示覆盖掉系统真正在用的数据
    （对象键序、数字精度、大整数都会在这里悄悄变样）。改元数据就该只改元数据。
  */
  const preserveValue = owner !== "custom" && existing !== null;

  const rawValue = formData.get("value");
  const rawText = typeof rawValue === "string" ? rawValue : "";

  /*
    Air Code 的「值」是一段 JSON 文本，但该值的执行边界（语言、作用域、内联逃逸口）
    由服务层判断 —— 值类型登记本身只说明「一段带作用域的代码」。校验放在入库之前：
    解析失败的整条不执行（fail-closed），而不是存进去等前台静默跳过。
  */
  const airCodeCheck =
    !preserveValue && valueType === "air-code"
      ? validateAirCodeValue(rawText)
      : null;

  if (auth.data.role !== "admin" && (valueType === "air-code" || existing?.valueType === "air-code")) {
    return fail("FORBIDDEN", "只有管理员可以修改前台自定义代码。");
  }

  const parsedValue = preserveValue
    ? ({ ok: true, value: existing.value } as const)
    : airCodeCheck !== null
      ? airCodeCheck.ok
        ? ({ ok: true, value: airCodeCheck.data } as const)
        : ({ ok: false, message: airCodeCheck.message } as const)
      : parseValueForType(rawText, valueType);

  if (!parsedValue.ok) {
    return {
      ok: false,
      code: "VALIDATION",
      message: parsedValue.message,
      fieldErrors: { value: [parsedValue.message] },
    };
  }

  const parsed = customSettingFormSchema.safeParse({
    domain: formData.get("domain"),
    name: formData.get("name"),
    value: parsedValue.value,
    valueType,
    owner,
    /*
      表单里**没有**分类这一格（它由 `description` 与其它元数据隐含），所以这里正常
      拿到的是 `null`。`|| undefined` 是为了让 schema 的默认值生效 —— 传 `null` 会被
      `z.string()` 直接拒掉，`.default()` 只接管 `undefined`。

      回退到 `DEFAULT_SETTING_CATEGORY` 而不是别的什么默认值：这里曾经写的是
      `DEFAULT_VALUE_TYPE`，于是每一条自定义项的分类都存成了 `"text"`。
    */
    category: formData.get("category") || DEFAULT_SETTING_CATEGORY,
    description: formData.get("description") ?? undefined,
    exposure: formData.get("exposure") ?? undefined,
    originalKey: formData.get("originalKey") ?? undefined,
  });

  if (!parsed.success) {
    const { fieldErrors } = z.flattenError(parsed.error);
    return {
      ok: false,
      code: "VALIDATION",
      message: "请检查已标出的字段。",
      fieldErrors: fieldErrors as Record<string, string[]>,
    };
  }

  const { domain, name, originalKey: editing, ...rest } = parsed.data;
  const key = composeSettingKey(domain, name);

  /*
    内置配置项的归属、说明与暴露域由注册表说了算，这个表单不该能改写它们。
    放在合成之后判断：拦的是**最终的键**，而不是某一半 —— 否则换一种拆分方式就能绕过去。

    错误挂到 `name` 上而不是笼统的一句：站主需要知道是哪一半撞了。
  */
  if (getDescriptor(key)) {
    return {
      ok: false,
      code: "DUPLICATE_KEY",
      message: `「${key}」为内置配置项，请至对应的设置页修改。`,
      fieldErrors: { name: ["本项与内置配置项重名。"] },
    };
  }

  /*
    `system.env.` 那一组是每次渲染时从本地环境文件现合成的，库里没有它们的行。

    不拦的话，站主可以造出一个同名的自定义项，而列表上根本看不出来 —— 两条的键名一字
    不差，一条显示文件里的值，另一条显示库里的值，改动任何一条都不会影响另一条。那种
    重名没有任何办法在界面上分辨，所以只能在入口处拒掉。
  */
  if (isEnvSettingKey(key)) {
    return {
      ok: false,
      code: "DUPLICATE_KEY",
      message: "「system.env.」为环境变量配置项的保留前缀。",
      fieldErrors: { name: ["本项与环境变量配置项重名。"] },
    };
  }

  /*
    App 注册表记录只接受安装与更新流程写入（见 `lib/apps/registry.ts` 的文件头）。
    自定义配置项路径能写任意键，因此在此拦掉注册表前缀；否则一个后台请求可以创建
    或改写一条记录，而界面上完全看不出来。
  */
  if (key.startsWith(APP_REGISTRY_KEY_PREFIX)) {
    return {
      ok: false,
      code: "FORBIDDEN",
      message: "App 注册表由安装与更新流程维护，不能在自定义配置项里修改。",
      fieldErrors: { name: ["App 注册表为系统保留前缀。"] },
    };
  }

  /*
    ══════════════════════════════════════════════════════════════════════════
    ⚠️ **新建时还要查一次：这个键是不是已经有一条自定义项了**
    ══════════════════════════════════════════════════════════════════════════
    2026-09-13 站主问出来的一个真问题：「自定义配置项已经有一个
    `com.123.example.flag` 了，我再新建一个同键名的会不会出错甚至覆盖？」

    会的 —— **而且不报错、直接覆盖**。

    上面的 `getDescriptor()` 挡住了撞**内置**项（`site.title` 会被拒，
    因为它在注册表里），`isEnvSettingKey()` 挡住了 `system.env.` 前缀。
    但**自定义项之间没有任何查重**，而去重的那道防线本来该是数据库的唯一索引
    （`site_settings_key_unique`）—— 那条索引**在这里不报错**，因为写入走的
    是 `upsertSetting` 的 `insert ... onConflictDoUpdate`：
    冲突不是错误，是「改成 UPDATE」。

    于是症状是：站主新建一项、填了一堆说明，保存成功，而**另一条配置的值
    已经被替换掉了**。那条被顶掉的可能正是某个扩展在读的键。

    ── 为什么判据是这个 ────────────────────────────────────────────────────
    只挡「新建」（`!editing`）。编辑既有项时键名本来就在库里，那条路走的是
    `updateSetting`，撞名会由它自己按唯一索引报出来。

    ⚠️ 这里用的是 `getSetting` 而不是「查注册表」—— 内置项与自定义项在库里
    是同一张表，而**只有前者在注册表里**。两道检查互补，缺一不可。
  */
  if (!editing) {
    const clash = await getSetting(key);

    if (clash) {
      return {
        ok: false,
        code: "DUPLICATE_KEY",
        message: `「${key}」已经存在。请改用其它键名，或从列表中打开那一项进行编辑。`,
        fieldErrors: { name: ["本项与已有的配置项重名。"] },
      };
    }
  }

  /*
    ══════════════════════════════════════════════════════════════════════════
    已知的自定义配置项：形状与取值范围在这里对
    ══════════════════════════════════════════════════════════════════════════

    这一页是**完全通用**的键值编辑器，它不认识任何一个具体的键 —— 那是它的优点，
    也是它的毛病：**一个被代码读的键，和一个纯属自己记事的键，在这里长得一模一样。**

    而这两种键的容错完全不同。记事的键填错了只有他自己受影响；被代码读的那个
    填错一个字母，代码就按默认值跑，界面上**什么都看不出来**。所以对后者要额外
    盯住三件事：键名必须是它、注册域与暴露域是定死的、取值有范围。

    ⚠️ **这里用「名称」再找一次**，不只是用合成出来的键名。理由写在
    `findKnownCustomKeyByName()` 上：注册域填错时合成出的键名不匹配，只按键名找
    会让**整个校验静默跳过** —— 那正是这个检查要防的那种失败。
  */
  const known =
    findKnownCustomKey(key) ?? findKnownCustomKeyByName(name);

  if (known) {
    const problems: Record<string, string[]> = {};

    if (domain !== known.domain) {
      problems.domain = [`「${known.label}」的注册域必须是 ${known.domain}。`];
    }

    if (rest.exposure !== known.exposure) {
      problems.exposure = [
        `「${known.label}」的暴露域必须是 ${known.exposure}。换成别的域之后，读取它的代码将无法获取值，而不会有任何报错。`,
      ];
    }

    if (rest.valueType !== known.valueType) {
      problems.valueType = [
        `「${known.label}」的值类型必须是${valueTypeMeta(known.valueType).label}。`,
      ];
    }

    const valueProblem = known.validate(rest.value);
    if (valueProblem) problems.value = [valueProblem];

    if (Object.keys(problems).length > 0) {
      return {
        ok: false,
        code: "VALIDATION",
        message: `「${known.label}」的填写有误。`,
        fieldErrors: problems,
      };
    }
  }

  /*
    归属一旦注册就不再更改。

    它描述的是「这个值由谁在写」，而那是个**已发生的事实**，不是一项偏好：一个由系统
    写入的值不会因为界面上把它标成「自定义」就变成站主在写。允许改只会制造出标记与
    事实不符的项，而读的人会按标记去理解。

    校验放在服务端而不是只把下拉框禁掉：禁用只是界面上的礼貌，请求照样可以改这一个值。
  */
  if (existing && existing.owner !== owner) {
    return {
      ok: false,
      code: "VALIDATION",
      message: "归属注册后不可更改。",
      fieldErrors: { owner: ["归属注册后不可更改。"] },
    };
  }

  /*
    系统与 App 写入的是数据，不是代码片段。界面上那两项在归属非自定义时是禁用的，
    这里再挡一次 —— 与归属的校验同理，界面上的限制不等于请求上的限制。
  */
  if (!isValueTypeAllowed(owner, valueType)) {
    return {
      ok: false,
      code: "VALIDATION",
      message: "系统与 App 归属不支持代码片段类型的值。",
      fieldErrors: { valueType: ["系统与 App 归属不支持代码片段类型的值。"] },
    };
  }

  /*
    `domain` 必须跟着一起写。它虽然是从 `key` 拼出来的，却不是 `key` 的函数 —— 反过来
    才是：「注册域到哪儿结束」只能由这一列回答（见 `schema.ts` 里 `domain` 列的说明）。

    ══════════════════════════════════════════════════════════════════════════
     这里曾经漏掉它，症状是三个，而看上去彼此无关
    ══════════════════════════════════════════════════════════════════════════
    入库的 `domain` 一直是列的默认值空串，于是：

      1. 再打开这一项编辑时，注册域那一格是空的，而**整条键名（含注册域）落在名称
         那一格** —— 切出名称靠的正是库里存着的注册域，而它没有值。
      2. 列表按注册域归组时它们全归进同一个空组，`com.icerya` / `com.open` / `com.123`
         看起来是同一个域。
      3. 谁也没注意到，因为**写入本身是成功的**，键名在库里也从第一天就是对的。

    同一个漏掉的参数引出两个方向上的症状（编辑时读、列表里分组），这是它不容易被归到
    一处的原因。所以下面这个对象里，`domain` 与 `key` 是并列的、都显式写出来。
  */
  if (customAssetKind(key) || (editing && customAssetKind(editing))) {
    if (auth.data.role !== "admin" || owner !== "custom") {
      return fail("FORBIDDEN", "只有管理员可以修改前台自定义资源。");
    }
    const valid = z.union([z.string(), z.object({ code: z.string(), deps: z.array(z.string()) })])
      .safeParse(rest.value);
    if (!valid.success) return fail("VALIDATION", "请填写代码文本或包含 code、deps 的对象。");
    const saved = await writeCustomAsset(key, editing, parseCustomAssetValue(valid.data), {
      exposure: rest.exposure, description: rest.description,
    });
    if (!saved.ok) return saved;
    invalidateSettings();
    return { ok: true, data: { key } };
  }

  const payload = { key, domain, ...rest };

  const result = editing
    ? await updateSetting(editing, payload)
    : await upsertSetting(payload);

  if (!result.ok) return result;

  invalidateSettings();
  return { ok: true, data: { key: result.data.key } };
}

export async function deleteSettingAction(
  key: string,
): Promise<ActionResult<{ key: string }>> {
  const auth = await requireDashboardEditorAction();
  if (!auth.ok) return auth;

  // 与保存侧同一条边界：注册表记录只能由安装与更新流程写入或移除。
  if (key.startsWith(APP_REGISTRY_KEY_PREFIX)) {
    return fail("FORBIDDEN", "App 注册表记录由安装与更新流程维护，不能在此删除。");
  }

  if (auth.data.role !== "admin" && (await getSetting(key))?.valueType === "air-code") {
    return fail("FORBIDDEN", "只有管理员可以移除前台自定义代码。");
  }

  if (isCustomCodeSetting(key) || isManagedPathSetting(key)) {
    return fail("FORBIDDEN", "请在对应的设置表单中修改此项。");
  }
  if (key === "system.customAssetsVersion") return fail("FORBIDDEN", "资源版本由系统维护。");
  if (customAssetKind(key)) {
    if (auth.data.role !== "admin") return fail("FORBIDDEN", "只有管理员可以移除前台自定义资源。");
    const removed = await writeCustomAsset(key, key, null);
    if (!removed.ok) return removed;
    invalidateSettings();
    return { ok: true, data: { key } };
  }
  const result = await deleteSetting(key);
  if (!result.ok) return result;

  invalidateSettings();
  return { ok: true, data: result.data };
}
