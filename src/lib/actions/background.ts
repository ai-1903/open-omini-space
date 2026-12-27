"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { requireEditor } from "@/lib/auth/guard";
import { fail, ok, type ActionResult } from "@/lib/errors";
import { getDescriptor } from "@/lib/settings/registry";
import { upsertSetting } from "@/lib/services/settings";
import { backgroundSchema } from "@/lib/validation/background";

/**
 * 背景配置的写入。
 *
 * `appearance.background` 是一个结构化 JSONB 值，通用表单渲染器表达不了它
 * （见 `lib/settings/schema.ts` 里 `custom` 控件的说明），所以它有自己的一组
 * action 和界面。分组、说明、暴露域**仍然取自注册表** —— 这个值特殊的是形状，
 * 不是它在设置系统里的身份。
 *
 * 社交链接、页脚、导航栏那三项结构化的设置走的是另一条路：
 * `lib/actions/structured.ts` 里的统一 Action，schema 按 key 从一张表里取。背景
 * 还没并进去 —— 它的字段有多态（五种类型各读不同的表单字段），而通用 Action 假
 * 定编辑器提交的是一整份序列化好的草稿。等 Hero 那一轮顺带把背景编辑器改成同样
 * 的提交方式，这里就可以整个删掉。
 */

const BACKGROUND_KEY = "appearance.background";

export type BackgroundFormState = ActionResult<{ key: string }> | null;

/**
 * 把表单字段拼成候选配置。
 *
 * 只读当前类型用得上的字段，然后整份交给 `backgroundSchema` 校验。先拼后验、
 * 而不是逐字段验：联合类型的意义就在于「非法组合根本构造不出来」，逐字段验
 * 会把那个保证绕过去。
 */
function candidateFrom(formData: FormData): unknown {
  const type = formData.get("type");

  switch (type) {
    case "none":
      return { type };
    case "color":
      return { type, value: formData.get("value") };
    case "gradient":
      return {
        type,
        from: formData.get("from"),
        to: formData.get("to"),
        angle: formData.get("angle"),
      };
    case "image":
      return {
        type,
        value: formData.get("value"),
        position: formData.get("position"),
        size: formData.get("size"),
      };
    case "effect":
      return {
        type,
        effect: formData.get("effect"),
        intensity: formData.get("intensity"),
      };
    default:
      return null;
  }
}

export async function saveBackgroundAction(
  _prevState: BackgroundFormState,
  formData: FormData,
): Promise<BackgroundFormState> {
  const auth = await requireEditor();
  if (!auth.ok) return auth;

  const descriptor = getDescriptor(BACKGROUND_KEY);
  if (!descriptor) {
    return fail("UNKNOWN", "背景配置项未在注册表中登记。");
  }

  const parsed = backgroundSchema.safeParse(candidateFrom(formData));

  if (!parsed.success) {
    const { fieldErrors } = z.flattenError(parsed.error);
    return fail(
      "VALIDATION",
      "背景配置有误，请检查已标出的字段。",
      fieldErrors as Record<string, string[]>,
    );
  }

  const result = await upsertSetting({
    key: descriptor.key,
    value: parsed.data,
    category: descriptor.group,
    description: descriptor.description,
    exposure: descriptor.exposure,
  });

  if (!result.ok) return result;

  revalidatePath("/", "layout");
  return ok({ key: descriptor.key });
}
