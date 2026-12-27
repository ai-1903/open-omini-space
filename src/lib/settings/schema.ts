import { z } from "zod";

import {
  bookMemberDiscountsSchema,
  bookPageTocLimitSchema,
  readingBookSettingKeys,
} from "@/lib/modules/reading-settings-seam";
import { isValidTimeZone } from "@/lib/time";
import { imageSrcSchema } from "@/lib/validation/links";

import type { Json, SettingDescriptor } from "./registry";

/**
 * Validation derived from the settings registry.
 *
 * Two schemas per descriptor, because a value crosses two different boundaries:
 *
 *   - `formSchemaFor` — the *form* boundary. An `<input>` only ever submits a
 *     string, so this coerces `"42"` back to `42` and `"true"` back to `true`,
 *     then validates the result. Used by the Server Action.
 *   - `valueSchemaFor` — the *storage* boundary. Takes an already-typed value
 *     and checks it is in range. Used by the service layer, so a caller that
 *     bypasses the form still gets validated.
 *
 * Both report errors keyed by the setting's own key, which is also the form
 * field's `name`, so per-field errors line up without any translation.
 *
 * Kept out of `registry.ts` on purpose: that module is imported by the plain
 * Node seed script and by client components, and neither should pull Zod in.
 */

/**
 * Every derived schema produces a JSON value — the only thing JSONB stores.
 *
 * Both type parameters are pinned to `Json` (rather than leaving `Input` as
 * `unknown`) so the schemas compose with `.pipe()`, which requires the piped
 * schema's input to match the previous stage's output.
 */
export type SettingValueSchema = z.ZodType<Json, Json>;

/* -------------------------------------------------------------------------- */
/* Shared pieces                                                              */
/* -------------------------------------------------------------------------- */

function stringSchema(descriptor: SettingDescriptor): SettingValueSchema {
  const maxLength = descriptor.constraints?.maxLength;

  let schema = z.string().trim();

  if (descriptor.constraints?.required) {
    schema = schema.min(1, `「${descriptor.label}」不能为空。`);
  }

  if (maxLength !== undefined) {
    schema = schema.max(
      maxLength,
      `「${descriptor.label}」最多 ${maxLength} 个字符。`,
    );
  }

  const pattern = descriptor.constraints?.pattern;

  if (pattern) {
    /*
      ⚠️ **空值一律放行**，即使这一项声明了 `pattern`。

      它的用途是「填了的话必须是这个样子」（例如那个链接：空 = 不显示，
      填了就得是 https 开头）。用 `z.string().regex()` 的话空串会被拒 ——
      于是「不想填」这件事没有表达方式，而那个字段又不可能真的必填。

      要「既匹配模式、又不能为空」的项，把 `required` 与 `pattern` 一起写，
      两条规则各管各的：`min(1)` 管非空，这条只管格式。分开写是有意的 ——
      合成一个开关之后，「能空但格式要对」这一类就没法表达了。

      `regex` 写成**字符串**而不是 `RegExp`：这个文件是纯数据，要被种子脚本
      和客户端组件同时加载，而 `JSON` 里没有正则这个类型。字符串也逼着调用点
      把「这条规则是什么」写出来，而不是留一个要读代码才知道的对象。
    */
    const compiled = new RegExp(pattern.regex);

    schema = schema.refine(
      (value) => value === "" || compiled.test(value),
      pattern.message,
    );
  }

  return schema;
}

/**
 * A base `json` check.
 *
 * `null` is rejected because "no value" is expressed by deleting the row —
 * keeping "present with a value" the only state a row can be in. Mirrors
 * `settingValueSchema` in `lib/validation/settings.ts`.
 */
function jsonSchema(descriptor: SettingDescriptor): SettingValueSchema {
  return z
    .json()
    .refine((value) => value !== null, `「${descriptor.label}」不能为 null。`);
}

function numberBounds(
  descriptor: SettingDescriptor,
): z.ZodNumber {
  const min = descriptor.constraints?.min;
  const max = descriptor.constraints?.max;

  let schema = z.number().int("必须是整数。");

  if (min !== undefined) {
    schema = schema.min(min, `不能小于 ${min}。`);
  }

  if (max !== undefined) {
    schema = schema.max(max, `不能大于 ${max}。`);
  }

  return schema;
}

function selectSchema(descriptor: SettingDescriptor): SettingValueSchema {
  const options = descriptor.constraints?.options;

  if (!options || options.length === 0) {
    throw new Error(
      `Setting "${descriptor.key}" declares control "select" but no options.`,
    );
  }

  return z.enum(
    options.map((option) => option.value) as unknown as [string, ...string[]],
  );
}

/**
 * 一个 IANA 时区名，或空串。
 *
 * ── 为什么空串合法 ──────────────────────────────────────────────────────
 * 空串是「跟随服务器时区」这个**状态**，不是没填。它有自己的语义（换一台服务器就跟着
 * 换），所以校验必须放行；把它当错误会逼站主在还不确定的时候随便挑一个。
 *
 * ── 校验用 try/catch 而不是 `Intl.supportedValuesOf` ────────────────────
 * 见 `lib/time.ts` 里 `isValidTimeZone` 的说明：那份清单不含 `UTC`，也不含
 * `Asia/Kolkata`（它列的是 `Asia/Calcutta`），拿它当白名单会拒掉合法取值。
 */
function timeZoneSchema(descriptor: SettingDescriptor): SettingValueSchema {
  return z
    .string()
    .trim()
    .max(64, `「${descriptor.label}」最多 64 个字符。`)
    .refine(
      (value) => value === "" || isValidTimeZone(value),
      `「${descriptor.label}」不是有效的时区名。`,
    );
}

/**
 * An array of strings, for a `checkbox-list`.
 *
 * Only the *shape* is checked here, and deliberately so: whether each string is
 * a valid choice is not knowable at this layer. The choices live in the
 * database (which categories exist is not a fact the registry holds), and the
 * action does not load them — a submission can only contain values that were
 * rendered in the first place, and an id that has since been deleted is dropped
 * by the reader rather than rejected at write time.
 *
 * `maxItems` is the one bound worth enforcing here: it is what keeps a tampered
 * request from storing an arbitrarily long array in JSONB.
 */
function stringListSchema(descriptor: SettingDescriptor): SettingValueSchema {
  return stringListBounds(descriptor);
}

/**
 * 非空字符串数组，外加 `maxItems` 上限。
 *
 * 与上面那个分开，是为了让返回类型精确到 `string[]` —— `.pipe()` 要求被接的 schema 的
 * **输入**类型与上一段的输出一致，而 `SettingValueSchema` 把输入声明成了宽泛的 `Json`。
 * 两个入口共用这一份实现，上限与那句提示文案就只有一处。
 */
function stringListBounds(
  descriptor: SettingDescriptor,
): z.ZodType<string[], string[]> {
  const max = descriptor.constraints?.maxItems;
  const schema = z.array(z.string().trim().min(1));

  return max === undefined
    ? schema
    : schema.max(max, `「${descriptor.label}」最多选择 ${max} 项。`);
}

/**
 * 表单提交的字符串数组，专给 `checkbox-list`。
 *
 * ── 为什么要先滤掉空串 ──────────────────────────────────────────────────
 * 全不勾选时，一组复选框一个都不提交 —— 于是 `getAll` 返回空数组，和「这一项因为
 * `visibleWhen` 根本没渲染」完全一样。而这两种情况的**意图相反**：前者是「清空」，
 * 后者是「别动」。表单因此额外渲染一个空的隐藏输入作为哨兵，让「选了零项」也能提交出
 * 至少一个值；这里把那个哨兵滤掉，剩下的才是真正的选择。
 *
 * 「滤完再数上限」而不是先数：哨兵不该占掉名额，也不该让「恰好选满」被误判为超限。
 */
function stringListFormSchema(
  descriptor: SettingDescriptor,
): SettingValueSchema {
  return z
    .array(z.string())
    .transform((items) => items.filter((item) => item.trim() !== ""))
    .pipe(stringListBounds(descriptor));
}

/**
 * 有序列表：非空字符串数组，每一项都必须是声明的选项之一，外加 `maxItems` 上限。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么这里**能**校验「成员是否合法」，而 `checkbox-list` 不能
 * ══════════════════════════════════════════════════════════════════════════
 * 差别在选项从哪来。`checkbox-list` 的选项在**数据库**里（有哪些分类不是注册表知道的
 * 事实），校验这一层手上没有；而 `sortable-list` 的选项在**代码**里
 * （`constraints.options`，例如验证提供方目录），这里就有。
 *
 * 所以这一条顺带把「客户端塞了一个认不出的选项」挡掉 —— 那种提交只可能来自被改过的
 * 表单（界面只会渲染已声明的选项），而它落库之后会让一个不存在的提供方出现在队列里。
 *
 * ── 只过滤，不重排、不去重 ────────────────────────────────────────────────
 * **顺序就是值本身**（第一项是默认首选），所以任何排序或去重都是在篡改提交上来的意图。
 * 重复项也不在这里清 —— 读取侧（`providerQueue`）会去重，而在这里静默清掉会把一个
 * 客户端 bug 藏起来。
 */
function orderedListSchema(
  descriptor: SettingDescriptor,
): z.ZodType<string[], string[]> {
  const max = descriptor.constraints?.maxItems;
  const allowed = new Set(
    (descriptor.constraints?.options ?? []).map((option) => option.value),
  );

  const schema = z
    .array(z.string().trim().min(1))
    /*
      选项为空时放行一切 —— 那表示这一项还没有可选项（比如提供方目录被清空了），
      此时拒绝任何提交会让设置页保存不了别的东西。
    */
    .refine(
      (items) =>
        allowed.size === 0 || items.every((item) => allowed.has(item)),
      `「${descriptor.label}」里有认不出的选项。`,
    );

  return max === undefined
    ? schema
    : schema.max(max, `「${descriptor.label}」最多选择 ${max} 项。`);
}

/**
 * 表单提交的有序列表。空串哨兵的说明与 `stringListFormSchema` 完全相同。
 *
 * ── `sortable-list` 与 `checkbox-list` 都要哨兵，原因一样 ──────────────────
 * 一个都不选时那组控件不提交任何值，而「选了零项」与「这一项没渲染」在 `FormData`
 * 里分不开。前者是「清空队列」，后者是「别动」。多提交一个空串就分得开了。
 */
function orderedListFormSchema(
  descriptor: SettingDescriptor,
): SettingValueSchema {
  return z
    .array(z.string())
    .transform((items) => items.filter((item) => item.trim() !== ""))
    .pipe(orderedListSchema(descriptor));
}

/**
 * 一组图片地址，外加 `maxItems` 上限。
 *
 * 与 `stringListBounds` 分开而不是让它多接一个「要不要校验成地址」的开关：两者唯一的
 * 共同点是「都是字符串数组」，而这两种值的**校验强度**本来就不一样 —— 复选项的值来自
 * 数据库里真实存在的行，写入口看不到那些行，所以只查形状；图片地址的形状是自足的，
 * 当场就能验，而它最终会进 `<img src>`。用开关把两件事捏在一起，读的人得先看开关才能
 * 知道这里在验什么。
 */
function mediaListBounds(
  descriptor: SettingDescriptor,
): z.ZodType<string[], string[]> {
  const max = descriptor.constraints?.maxItems;
  const schema = z.array(imageSrcSchema);

  return max === undefined
    ? schema
    : schema.max(max, `「${descriptor.label}」最多 ${max} 张。`);
}

/**
 * `media-list` 的表单侧。
 *
 * 一个键渲染**多个**隐藏输入，每个携带一个地址，与 `checkbox-list` 同一套约定（包括
 * 那个空值哨兵：一个都没有时渲染一个空输入，于是「清空了」与「这一项没被渲染」在
 * FormData 里是可区分的）。区别只在最后那道校验换成了地址校验。
 */
function mediaListFormSchema(
  descriptor: SettingDescriptor,
): SettingValueSchema {
  return z
    .array(z.string())
    .transform((items) => items.filter((item) => item.trim() !== ""))
    .pipe(mediaListBounds(descriptor));
}

/**
 * A hex colour.
 *
 * Strict on purpose, and not only for tidiness: these values are written into a
 * `<style>` tag by the theme engine (see `lib/settings/theme.ts`), so anything
 * that is not exactly `#rrggbb` is a way to inject CSS. The pattern is the
 * sanitisation — there is none downstream.
 */
function colorSchema(descriptor: SettingDescriptor): SettingValueSchema {
  /*
    ⚠️ 默认**不允许**空值：已有的每一个颜色设置都必然有一个具体的色值
    （品牌色、语义色都是「不选就等于没配」的反面）。

    但有一类颜色是「留空 = 跟随别处」，例如身份中心的强调色 —— 它留空的意思是
    「跟随站点主题」。那种项要显式写 `constraints.allowEmpty: true`。

    为什么不干脆一律允许空：色值会直接进 `style`，而一个空串在 CSS 里是
    「无效声明」，浏览器会**静默丢掉那一条** —— 于是配错了的表现是「颜色没生效」，
    看不出是值空了还是选择器写错了。给「能空」开一扇门，比默认允许再把门关上安全。

    控件那边不用改：`ColorField` 对一个空/非法值的处理本来就是「取色器显示一个替身、
    文本框留空」，填一个真色值它就活过来。
  */
  const allowEmpty = descriptor.constraints?.allowEmpty === true;

  return z
    .string()
    .trim()
    .refine(
      (value) =>
        (allowEmpty && value === "") || /^#[0-9a-fA-F]{6}$/.test(value),
      `「${descriptor.label}」需要是 #rrggbb 形式的色值${allowEmpty ? "，或留空" : ""}。`,
    )
    // Lowercased so a swatch and a typed value compare equal.
    .transform((value) => value.toLowerCase());
}

/* -------------------------------------------------------------------------- */
/* valueSchemaFor — the storage boundary                                      */
/* -------------------------------------------------------------------------- */

/**
 * Validates an already-typed value.
 *
 * `custom` controls fall back to a plain JSON check: their shape is validated by
 * a dedicated parser (see `parseBackground`), and duplicating that here would
 * create a second source of truth for the same object.
 */
export function valueSchemaFor(
  descriptor: SettingDescriptor,
): SettingValueSchema {
  if (descriptor.key === readingBookSettingKeys.tocLimit) return bookPageTocLimitSchema;
  if (descriptor.key === readingBookSettingKeys.discounts) return bookMemberDiscountsSchema;
  switch (descriptor.control) {
    case "text":
    case "textarea":
    // An `image` stores a URL string — the upload button is a convenience on
    // the way to filling the same field a `text` control would.
    case "image":
    /*
      只写控件走同一套字符串校验。

      **空串在这里是合法的**，而且必须合法：表单永远渲染一个空框，而「留空」表示
      「不修改」—— 保存那一步会跳过它。在这一层拒绝空串会让「不改密钥就存不了设置」。

      `.trim()` 也照旧生效，那对密钥是有用的：粘贴时带上的尾随空格会让提供方回一个
      `invalid-input-secret`，而那个错误从界面上看不出是空格造成的。
    */
    case "secret":
      return stringSchema(descriptor);
    case "number":
    // 滑动条存的就是一个整数，与数字框完全是同一种值 —— 不同的只是怎么选。
    case "number-slider":
      return numberBounds(descriptor);
    case "boolean":
      return z.boolean();
    case "select":
    /*
      单选存的是选项之一，与下拉框完全一样 —— 不同的只是让人怎么挑，不是值本身。
    */
    case "radio":
    // A stepped slider stores one of its stops, exactly like a select — the
    // control differs, not the value.
    case "steps":
      return selectSchema(descriptor);
    case "color":
      return colorSchema(descriptor);
    case "timezone":
      return timeZoneSchema(descriptor);
    case "checkbox-list":
      return stringListSchema(descriptor);
    case "sortable-list":
      return orderedListSchema(descriptor);
    case "media-list":
      return mediaListBounds(descriptor);
    case "json":
    case "custom":
      return jsonSchema(descriptor);
  }
}

/* -------------------------------------------------------------------------- */
/* formSchemaFor — the form boundary                                          */
/* -------------------------------------------------------------------------- */

/**
 * Coerces a submitted string to the declared type and validates it.
 *
 * Returns `null` for `custom` controls. Those have no generic HTML input — the
 * form renders a read-only placeholder instead of a field, so there is nothing
 * to parse and callers should skip them rather than invent a fallback.
 */
export function formSchemaFor(
  descriptor: SettingDescriptor,
): SettingValueSchema | null {
  switch (descriptor.control) {
    case "text":
    case "textarea":
    case "image":
    case "secret":
      return stringSchema(descriptor);

    case "number":
    case "number-slider": {
      const bounds = numberBounds(descriptor);

      return z
        .string()
        .trim()
        .min(1, `「${descriptor.label}」不能为空。`)
        .refine(
          (value) => Number.isFinite(Number(value)),
          `「${descriptor.label}」需要一个数字。`,
        )
        .transform((value) => Number(value))
        .pipe(bounds);
    }

    case "boolean":
      // Checkboxes need a hidden companion input to report "unchecked", so both
      // "true" and "false" are valid submissions and the last one wins.
      return z.enum(["true", "false"]).transform((value) => value === "true");

    case "select":
    // 一组同名单选框只会提交被选中的那一个，所以表单侧与存储侧是同一条规则。
    case "radio":
    case "steps":
      return selectSchema(descriptor);

    case "color":
      return colorSchema(descriptor);

    case "timezone":
      return timeZoneSchema(descriptor);

    /*
      The only control whose form value is not a single string: checkboxes with
      the same `name` submit one entry each, so the caller hands over the whole
      `getAll` array. It also needs its own schema rather than reusing the
      storage one, because of the empty-string sentinel — see
      `stringListFormSchema`.
    */
    case "checkbox-list":
      return stringListFormSchema(descriptor);

    case "sortable-list":
      return orderedListFormSchema(descriptor);

    case "json":
      return z
        .string()
        .transform((raw, ctx) => {
          const trimmed = raw.trim();

          if (trimmed === "") {
            ctx.addIssue({
              code: "custom",
              message: `「${descriptor.label}」不能为空。`,
            });
            // `z.NEVER` aborts the transform. Throwing here instead would make
            // `safeParse` throw rather than return a failure, turning a bad
            // input into a 500.
            return z.NEVER;
          }

          try {
            return JSON.parse(trimmed) as Json;
          } catch {
            ctx.addIssue({
              code: "custom",
              message: `「${descriptor.label}」不是合法的 JSON。`,
            });
            return z.NEVER;
          }
        })
        .pipe(valueSchemaFor(descriptor));

    case "media-list":
      return mediaListFormSchema(descriptor);

    case "custom":
      return null;
  }
}

/** Whether the generic renderer can produce an editable control for this. */
export function hasFormControl(descriptor: SettingDescriptor): boolean {
  return descriptor.control !== "custom";
}
