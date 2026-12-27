import { z } from "zod";

import {
  DEFAULT_SETTING_OWNER,
  DEFAULT_VALUE_TYPE,
  SETTING_OWNERS,
  VALUE_TYPES,
  type SettingOwnerId,
  type ValueTypeId,
} from "@/lib/settings/content";
import { EXPOSURES, type Json } from "@/lib/settings/registry";

/**
 * Setting input schemas.
 *
 * `value` is deliberately unconstrained in shape — that is the whole point of
 * the JSONB column. What IS constrained is that it must be a JSON value the
 * database can store, so a function or `undefined` never reaches Postgres.
 *
 * Per-key validation is NOT here. It is derived from the settings registry —
 * see `lib/settings/schema.ts`. This module only guards the envelope.
 */

export const MAX_SETTING_KEY_LENGTH = 120;
export const MAX_SETTING_DOMAIN_LENGTH = 60;
export const MAX_SETTING_NAME_LENGTH = 80;
export const MAX_CATEGORY_LENGTH = 60;
export const MAX_DESCRIPTION_LENGTH = 300;

/**
 * 没写分类时的分类。
 *
 * 它是一个**分组名**，不是值类型 —— 两者曾经在这里被弄混过：`saveCustomSettingAction`
 * 读不到 `category` 时回退到了 `DEFAULT_VALUE_TYPE`，于是每一条新建的自定义项分类都
 * 存成了 `"text"`。写入是成功的、值也是对的，所以这件事直到有人按分类排序才会看出来。
 */
export const DEFAULT_SETTING_CATEGORY = "general";

/**
 * Dotted, namespaced, lowercase: "site.title", "posts.perPage".
 *
 * 这些提示文案是中文的，因为它们唯一的去处是后台那个表单的字段下方。校验规则与文案
 * 放在一起，界面那边就不必再翻译一遍 —— 而翻译一份就多一处会过期的东西。
 */
export const SETTING_KEY_PATTERN = /^[a-z][a-zA-Z0-9]*(?:\.[a-zA-Z0-9]+)*$/;

export const settingKeySchema = z
  .string()
  .trim()
  .min(1, "请填写键名。")
  .max(
    MAX_SETTING_KEY_LENGTH,
    `键名最多 ${MAX_SETTING_KEY_LENGTH} 个字符。`,
  )
  .regex(
    SETTING_KEY_PATTERN,
    "键名需要以小写字母开头，各段用点分隔，例如 site.title。",
  );

/* -------------------------------------------------------------------------- */
/* 键名的两半：注册域与名称                                                     */
/* -------------------------------------------------------------------------- */

/**
 * 注册域，回答「这些东西是谁注册的」。
 *
 * **允许带点**，因为推荐写法是反向域名（`com.icerya`）—— 一个单词的域太容易撞名，而
 * 反向域名靠的是全世界唯一的那个域名，不需要任何约定就能保证不冲突。
 *
 * 带点也意味着「域名到哪儿结束」无法从键名反推：在 `com.icerya.feature.flag` 里，
 * 域名可能是 `com`、`com.icerya`，也可能是 `com.icerya.feature`。所以注册域在库里
 * **单独存一列**（`site_settings.domain`），而不是每次从 `key` 里切一段出来。
 */
export const SETTING_DOMAIN_PATTERN = /^[a-z][a-zA-Z0-9]*(?:\.[a-zA-Z0-9]+)*$/;

/**
 * 名称：注册域之后的部分，可以再带点做二级分组（`weather.apiHost`）。
 *
 * 首段允许大写 —— 内置配置项里就有 `posts.perPage` 这样的驼峰段，自定义项没有理由
 * 比它们更严。
 */
export const SETTING_NAME_PATTERN = /^[a-zA-Z0-9]+(?:\.[a-zA-Z0-9]+)*$/;

export const settingDomainSchema = z
  .string()
  .trim()
  .min(1, "请填写注册域。")
  .max(
    MAX_SETTING_DOMAIN_LENGTH,
    `注册域最多 ${MAX_SETTING_DOMAIN_LENGTH} 个字符。`,
  )
  .regex(
    SETTING_DOMAIN_PATTERN,
    "注册域需要以小写字母开头，可用点分段，例如 com.icerya。",
  );

export const settingNameSchema = z
  .string()
  .trim()
  .min(1, "请填写名称。")
  .max(
    MAX_SETTING_NAME_LENGTH,
    `名称最多 ${MAX_SETTING_NAME_LENGTH} 个字符。`,
  )
  .regex(
    SETTING_NAME_PATTERN,
    "名称只能包含字母与数字，可以用点分成多段，例如 weather.apiHost。",
  );

/**
 * 把两半拼成一个点分键。
 *
 * 只在服务端调用，所以表单里拆开、数据库里合起来这件事只有一个发生地点 —— 客户端也拼
 * 一次的话，两边的规则迟早会有一处不一样，而症状是「存进去的键名和在界面上看到的不同」。
 */
export function composeSettingKey(domain: string, name: string): string {
  return `${domain}.${name}`;
}

/**
 * A value that `JSON.stringify` round-trips and Postgres JSONB accepts.
 *
 * `z.json()` in Zod 4 accepts any JSON value. We additionally reject `null`
 * because a NULL-ish setting is better expressed by deleting the key — that
 * keeps "present with a value" the only state a row can be in.
 */
export const settingValueSchema = z
  .json()
  .refine((value) => value !== null, "Value cannot be null.");

export const settingInputSchema = z.object({
  key: settingKeySchema,
  /*
    注册域。内置设置项没有这个概念 —— 它们的归属由注册表描述 —— 所以这一列允许为空，
    只有自定义配置项会填。写成 `union` 而不是加一个布尔开关：调用方不必先知道自己在
    处理哪一类。
  */
  domain: z.union([settingDomainSchema, z.literal("")]).default(""),
  value: settingValueSchema,
  category: z
    .string()
    .trim()
    .min(1)
    .max(
      MAX_CATEGORY_LENGTH,
      `Category must be at most ${MAX_CATEGORY_LENGTH} characters.`,
    )
    .default(DEFAULT_SETTING_CATEGORY),
  description: z
    .string()
    .trim()
    .max(
      MAX_DESCRIPTION_LENGTH,
      `Description must be at most ${MAX_DESCRIPTION_LENGTH} characters.`,
    )
    .optional()
    .transform((value) => (value === "" ? undefined : value)),
  // Defaults to the least permissive value: a caller that forgets to state an
  // exposure gets a setting that never reaches the browser.
  exposure: z.enum(EXPOSURES).default("private"),
  /*
    下面两项只对自定义配置项有意义 —— 内置设置项的类型由注册表的 `control` 描述，
    不需要在数据库里再存一份。但 schema 是一份而不是两份：给内置项写一个「不适用」的
    分支，等于让每个调用方都要先知道自己在处理哪一类。默认值在这里就是「不适用」的
    表达方式，而它恰好也是自定义项最合理的初值。
  */
  valueType: z
    .enum(VALUE_TYPES.map((entry) => entry.id) as [ValueTypeId, ...ValueTypeId[]])
    .default(DEFAULT_VALUE_TYPE),
  owner: z
    .enum(
      SETTING_OWNERS.map((entry) => entry.id) as [
        SettingOwnerId,
        ...SettingOwnerId[],
      ],
    )
    .default(DEFAULT_SETTING_OWNER),
});

/* -------------------------------------------------------------------------- */
/* 按类型解析值                                                                 */
/* -------------------------------------------------------------------------- */

/**
 * 把表单交上来的字符串，按声明的值类型解析成真正要写进库的值。
 *
 * 这一步以前是 `parseSettingValue` 做的：它「看起来像 JSON 就当 JSON 解析」。那套启发式
 * 在只有一个自由文本框的年代够用，但它把判断权交给了**内容的写法**而不是**站主的意图** ——
 * 想存一个字符串 `"42"` 的人没有任何办法表达这个意图，只能被解析成数字。
 *
 * 现在类型是显式声明的，解析就变成一件确定的事。代价是站主要为每个值选一次类型 ——
 * 但那本来就是他心里已经知道的事。
 *
 * 文本类（文本 / YAML / CSS / JavaScript）一律原样保存，包括换行与首尾空格：它们是
 * **文本**，任何自作主张的修剪都会改变内容。只有数值与 JSON 需要 trim —— 那里的空白
 * 是排版，不是内容。
 */
export function parseValueForType(
  raw: string,
  valueType: ValueTypeId,
): { ok: true; value: Json } | { ok: false; message: string } {
  switch (valueType) {
    case "number": {
      const trimmed = raw.trim();
      if (trimmed === "") return { ok: false, message: "请填写一个数值。" };

      const parsed = Number(trimmed);
      if (!Number.isFinite(parsed)) {
        return { ok: false, message: "内容不是合法的数值。" };
      }

      return { ok: true, value: parsed };
    }

    case "boolean":
      return { ok: true, value: raw === "true" };

    case "json": {
      const trimmed = raw.trim();
      if (trimmed === "") return { ok: false, message: "请填写 JSON 内容。" };

      try {
        const parsed = JSON.parse(trimmed) as Json;
        // 与 `settingValueSchema` 保持一致：null 用删除该行来表达，不作为一个值。
        if (parsed === null) return { ok: false, message: "值不能为 null。" };
        return { ok: true, value: parsed };
      } catch {
        return { ok: false, message: "内容不是合法的 JSON。" };
      }
    }

    // 文本 / YAML / CSS / JavaScript：原样。
    default:
      return { ok: true, value: raw };
  }
}

export type SettingInput = z.infer<typeof settingInputSchema>;

/**
 * 「自定义配置项」那张表单。
 *
 * 与 `settingInputSchema` 只差键名：表单收的是「注册域 + 名称」两个字段，而存储层要的
 * 是一个点分键。在这里合成而不是在 action 里手工拼，是为了让两个字段各自带自己的校验与
 * 提示 —— 报错才能指到具体是哪一半填错了，而不是笼统地说「键名不合法」。
 *
 * `category` 沿用上面那条规则（自由文本、有长度上限），没有收紧成一个枚举。它驱动的是
 * 值区域的语法高亮，而一个不认识的分类只会让那一项退化成纯文本 —— 这个代价比「站主以
 * 前建的项因为分类不在白名单里而改不动了」小得多。
 */
export const customSettingFormSchema = settingInputSchema
  .omit({ key: true })
  .extend({
    // 覆盖上面那个允许为空的版本：自定义配置项**必须**有注册域。
    domain: settingDomainSchema,
    name: settingNameSchema,
    /**
     * 编辑时带上原来那个键；新建时是空串。空串转成 `undefined`，让「新建」与「编辑」在
     * 服务端是一个简单的真假判断，而不是去分辨 `""` 与 `null` 的区别。
     */
    originalKey: z
      .string()
      .trim()
      .optional()
      .transform((value) => (value === "" ? undefined : value)),
  });

export type CustomSettingFormInput = z.infer<typeof customSettingFormSchema>;
