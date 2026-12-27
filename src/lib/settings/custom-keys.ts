/**
 * 已知的**自定义配置项** —— 它们的形状、以及取值范围。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么需要这样一张表
 * ══════════════════════════════════════════════════════════════════════════
 *
 * 「自定义配置项」那一页是一个**完全通用**的键值编辑器：填注册域、填名称、
 * 选值类型、填值，存下去。它不认识任何一个具体的键 —— 那是它的优点（加一项
 * 不用改代码），也是它的毛病：
 *
 *   **一个被代码读的键，和一个纯属自己记事的键，在那一页上长得一模一样。**
 *
 * 站主 2026-09-12 要的正是前一种：缓冲天数**不注册设置的 GUI**，而是像 Chrome
 * 的 Flag 那样，靠手填一个约定好的自定义配置项来改。那种键有三个特征，通用
 * 面板一个都保证不了：
 *
 *   1. **键名必须是它**（`system.unifiedId.bindingGraceDays`）—— 拼错一个字母，
 *      代码读不到，而界面上什么都看不出来。
 *   2. **取值要有范围**（0–999）—— 填 5000 会安静地退回默认值。
 *   3. **注册域与暴露域是定死的**（`system` / `system`）—— 填成 `private` 之后，
 *      那个值谁都读不到，而**不会有任何报错**。
 *
 * 所以这张表把这三件事写下来，由 `saveCustomSettingAction` 在**保存时**执行。
 * 拦截放在写入侧而不是读取侧，是因为写入侧才有「人能看懂的一句话」可以给 ——
 * 读取侧能做的只有安静地退回默认值。
 *
 * ⚠️ 读取侧**仍然**要自己判一次合法性（`lib/identity/binding.ts` 就判了）。
 * 这张表管的是「从这一页存进来的」，管不了手工改库和更早的历史数据。
 * 两道都要有：一道防止写错，一道防止读到错的。
 *
 * ── 与 `registry.ts` 的关系 ──────────────────────────────────────────────
 * 那边的 `SETTINGS` 是**代码注册**的项（有控件、有页面、有默认值）；
 * 这张表是**用户手建**的项（无控件、无页面，只有一个约定）。两者的键**不能
 * 重名** —— `saveCustomSettingAction` 已经会拒绝与内置项重名的键
 * （`getDescriptor(key)` 那一条），所以这条路是封死的。
 */

import { IDENTITY_NAME } from "@/lib/brand";
import type { SettingOwnerId, ValueTypeId } from "./content";
import type { Exposure } from "./registry";

export type KnownCustomKey = {
  /** 完整的点分键名，与 `composeSettingKey(domain, name)` 的结果一致。 */
  key: string;
  /** 必须填的注册域。 */
  domain: string;
  /** 必须选的暴露域。 */
  exposure: Exposure;
  /** 必须选的值类型。 */
  valueType: ValueTypeId;
  /**
   * 新建这一项时，归属那一栏的默认值。不给表示用面板的默认值（`custom`）。
   *
   * ── 为什么这一栏要有默认值 ──────────────────────────────────────────────
   * 归属决定「谁在维护这个值」：`system` / `app` 是**由程序读写**的，界面上只读；
   * `custom` 是站主自己维护的。
   *
   * 有些键是**程序先有、站主想改再交给他**的。那种键如果一上来就归 `custom`，
   * 站主会以为自己必须自己填 —— 而他在填之前根本不知道系统已经有一个值在生效。
   * 归 `system` 则相反：面板里先显示系统当前用的值（只读），他看明白了再改成
   * `custom` 去覆盖。**先看见、再决定要不要改**，比反过来省一次困惑。
   *
   * ⚠️ 它只是**新建时的默认值**，不是一个约束 —— 站主随时能改归属，
   * 这正是这个字段存在的意义。
   */
  owner?: SettingOwnerId;
  /** 给人看的一句话：这一项是干什么的。 */
  label: string;
  description: string;
  /**
   * 值合不合法。返回一句**给人看的话**表示拒绝，`null` 表示通过。
   *
   * ⚠️ 返回的是文案而不是布尔值，因为这段文字会直接显示在表单上。返回 `false`
   * 的话，调用点还得自己编一句话，而那句话会与这里的规则各自演化。
   */
  validate(value: unknown): string | null;
};

/** 缓冲天数的上下界。站主 2026-09-12 定：0–999。 */
export const BINDING_GRACE_DAYS_MIN = 0;
export const BINDING_GRACE_DAYS_MAX = 999;

/**
 * 缓冲天数那个 Flag 的键名。
 *
 * ⚠️ **这一串是接口**，改了它等于把所有人已经填好的值作废（旧行还在库里，
 * 但没人读它，也不会有报错）。要改就写一条迁移，别只改这里。
 */
export const BINDING_GRACE_DAYS_KEY = "system.unifiedId.bindingGraceDays";

/**
 * 统一身份中心那条「测试功能」提示条的开关。
 *
 * ⚠️ **这一串也是接口**，理由同上（与 `bindingGraceDays` 同一条规矩：改它等于
 * 把已经填好的值作废）。站主 2026-09-13 定这个名字时特意与上面那个对齐成
 * `unifiedId`（两个 Id 的大小写要一致）。
 *
 * ── 为什么默认是 `true` ──────────────────────────────────────────────────
 * 「没配」**不能**等于「不显示」。这条提示存在的理由正是「还有人不知道这是测试
 * 功能」，所以缺行时必须是显示而不是隐藏 —— 把缺省值定成 `false` 的话，
 * 一个还没建过这一项的站点会把提示**藏起来**，而那是最需要它显示的情形。
 */
export const IDENTITY_BETA_KEY = "system.unifiedId.isBeta";

/** 缺省值。⚠️ `true` —— 理由见上。 */
export const IDENTITY_BETA_DEFAULT = true;

/**
 * Linker 活链检测的间隔，单位**固定为小时**。
 *
 * ⚠️ **这一串是接口**，与上面两个同一条规矩：改它等于把已经填好的值作废
 * （旧行还在库里，但没人读它，也不会有报错）。
 *
 * ── 为什么单位写死在键名之外，而不是让站主选 ────────────────────────────
 * 值类型是「数值」，而一个数值没有单位就没有意义。让站主另选一个单位，
 * 意味着库里可能同时存在「3 小时」与「180 分钟」两种写法的同一个意思 ——
 * 而读它的人要先判断单位是什么，判断错的表现是「检测频率差了 60 倍」。
 * 所以单位固定在文档与文案里，值永远是小时。
 */
export const LINKER_LINKTEST_KEY = "system.mtlinker.linktest";

/**
 * 没配这一项时，系统用的间隔。
 *
 * ⚠️ **这是系统自己的节奏，不是「缺省值」那种可有可无的东西。**
 * 活链检测不做就等于没有 —— 一个不做连通性检测的友链页，三个月后就是一堆死链。
 * 所以缺省必须是**一个真的会跑起来的间隔**，而不是「不检测」。
 */
export const LINKER_LINKTEST_DEFAULT_HOURS = 24;

/** 上下界。下限一小时，上限一个月。 */
export const LINKER_LINKTEST_MIN_HOURS = 1;
export const LINKER_LINKTEST_MAX_HOURS = 24 * 30;

export const KNOWN_CUSTOM_KEYS: readonly KnownCustomKey[] = [
  {
    key: LINKER_LINKTEST_KEY,
    domain: "system",
    exposure: "system",
    valueType: "number",
    /*
      ⚠️ 默认归**系统**：这一项在站主打开它之前就已经有一个值在生效（24 小时），
      面板里先让他看见那个值，看明白了再改成「自定义」去覆盖。
      见 `KnownCustomKey.owner` 那段。
    */
    owner: "system",
    label: "Linker · 活链检测间隔",
    description: `友链可达性的检测间隔，单位为小时。未配置本项时取默认值 ${LINKER_LINKTEST_DEFAULT_HOURS}。`,
    validate(value) {
      /*
        ⚠️ `Number.isInteger` 而不是 `typeof value === "number"`，理由与缓冲天数那条
        相同：`1.5`、`NaN`、`Infinity` 也都是数字。半个小时的检测间隔不会让判定出错，
        只会让「下次什么时候跑」变得莫名其妙。

        范围包含两端：1 小时是「盯得很紧」，30 天是「几乎没有在盯」—— 两者都是
        站主可以做的选择。
      */
      if (typeof value !== "number" || !Number.isInteger(value)) {
        return "检测间隔必须是一个整数（单位：小时）。";
      }

      if (value < LINKER_LINKTEST_MIN_HOURS || value > LINKER_LINKTEST_MAX_HOURS) {
        return `检测间隔需要在 ${LINKER_LINKTEST_MIN_HOURS} 到 ${LINKER_LINKTEST_MAX_HOURS} 小时之间。`;
      }

      return null;
    },
  },
  {
    key: BINDING_GRACE_DAYS_KEY,
    domain: "system",
    exposure: "system",
    valueType: "number",
    label: `${IDENTITY_NAME} · 绑定缓冲天数`,
    description:
      "从站模式下，未绑定的老账号在首次登录后的缓冲天数。单位固定为天。未配置时取默认值 30。",
    validate(value) {
      /*
        ⚠️ `Number.isInteger` 而不是 `typeof value === "number"`。

        值类型选了「数值」时 `parseValueForType` 存进来的一定是数字，所以
        `typeof` 看着够用 —— 但 `1.5`、`NaN`、`Infinity` 也都是数字。
        半天的缓冲期在判定里不会出错（`getTime()` 比大小而已），只会让
        「还有几天」这种展示变得莫名其妙，而那是要过很久才会有人提的。

        范围判据用 `0–999`（站主定的），**包含两端**：0 是合法的，它的意思是
        「不缓冲」—— 与把上面那个开关关掉等价。
      */
      if (typeof value !== "number" || !Number.isInteger(value)) {
        return "缓冲天数必须是一个整数（单位：天）。";
      }

      if (value < BINDING_GRACE_DAYS_MIN || value > BINDING_GRACE_DAYS_MAX) {
        return `缓冲天数需要在 ${BINDING_GRACE_DAYS_MIN} 到 ${BINDING_GRACE_DAYS_MAX} 之间。`;
      }

      return null;
    },
  },
  {
    key: IDENTITY_BETA_KEY,
    domain: "system",
    exposure: "system",
    valueType: "boolean",
    label: `${IDENTITY_NAME} · 测试功能提示`,
    description: `在${IDENTITY_NAME}各页顶部显示测试功能提示。停用后，全部页面的提示条同时消失。未创建此项时按启用处理。`,
    validate(value) {
      // 布尔项只需要确认它真是个布尔 —— 范围那一类判断在这里没有意义。
      if (typeof value !== "boolean") {
        return "这一项只能取「启用」或「停用」。";
      }

      return null;
    },
  },
];

/**
 * 新建某一项时，归属那一栏该预选什么。
 *
 * ⚠️ 不认识的键回退到「自定义」—— 那不是这个函数的判断，而是面板本来的默认值
 * （`DEFAULT_SETTING_OWNER`）。放在这里是为了让「查不到就用默认」只写一处。
 */
export function defaultOwnerFor(key: string): SettingOwnerId | undefined {
  return findKnownCustomKey(key)?.owner;
}

export function findKnownCustomKey(key: string): KnownCustomKey | undefined {
  return KNOWN_CUSTOM_KEYS.find((entry) => entry.key === key);
}

/**
 * 按**名称那一半**找，不管注册域填了什么。
 *
 * ⚠️ 它存在的理由是上面那个函数的一个洞：键名是 `composeSettingKey(domain, name)`
 * 拼出来的，所以**注册域填错一个字母，整个键名就不匹配了** —— 于是
 * `findKnownCustomKey()` 返回 `undefined`，校验整段跳过，那一项**照样存得进去**。
 *
 * 而它的症状是最坏的一种：站主在界面上看到自己填的项在列表里躺着，以为配好了，
 * 而代码**一个字都读不到**（它按完整的键名读），且没有任何地方会报错。
 *
 * 所以除了「键名完全对上」，还要认「名称对上、但注册域填错了」这一种，好把它
 * 拒掉并说清楚该填哪个域。名字这一半已经足够特异（`unifiedId.bindingGraceDays`
 * 不像会撞的东西），不至于误伤别的自定义项。
 */
export function findKnownCustomKeyByName(
  name: string,
): KnownCustomKey | undefined {
  return KNOWN_CUSTOM_KEYS.find(
    (entry) => entry.key === name || entry.key.endsWith(`.${name}`),
  );
}
