"use server";

import { revalidatePath } from "next/cache";

import { requireEditor } from "@/lib/auth/guard";
import { fail, ok, type ActionResult } from "@/lib/errors";
import { pruneReplacedAssets } from "@/lib/services/media";
import { saveAndRegister } from "@/lib/services/media-upload";
import { mediaUrlForSite } from "@/lib/media/url.server";
import { getDescriptor } from "@/lib/settings/registry";
import { SYSTEM_COLLECTION } from "@/lib/settings/content";
import { getSettingValue, upsertSetting } from "@/lib/services/settings";
import type { SiteAssetKind } from "@/lib/services/site-assets";
import {
  MEDIA_PROBE_FIELDS,
  readProbeDuration,
  readProbeNumber,
} from "@/lib/validation/media";
import {
  STRUCTURED_KEY_FIELD,
  STRUCTURED_SETTINGS,
  STRUCTURED_VALUE_FIELD,
  UPLOAD_FIELD,
  isStructuredSettingKey,
} from "@/lib/validation/structured";

/**
 * 结构化设置项的统一写入口。
 *
 * 「结构化」指值的形状不是单个标量：一串链接、一个带嵌套字段的对象。这类设置项
 * 在注册表里都标着 `custom` 控件，因为它们没有通用的 HTML 表示 —— 见
 * `lib/settings/schema.ts` 里对 `custom` 的说明。每一个都有自己的编辑器，但保存
 * 走的是同一个 Action：
 *
 *   表单 → `__key` 指名设置项、`value` 装一串 JSON → 按 key 取 schema → 整体校验
 *        → `upsertSetting`
 *
 * ── 为什么不是每个设置项一个 Action ──────────────────────────────────────
 * `appearance.background` 是最早的一个，它有自己的一套 Action。再照着写三份，
 * 就是四份结构雷同、只差一个键名和一个 schema 的代码。schema 的归属关系放在
 * `lib/validation/structured.ts` 的表里，于是这里只需要一份。
 *
 * 顺带的好处：编辑器不必再给每个字段挂 `name=` 并逐个拼回对象 —— 它把整个草稿
 * 序列化一次就够了。背景编辑器现在那种逐字段 `formData.get(...)` 的写法，在
 * 联合类型以外的形状上是白费力气、也是遗漏的来源。
 *
 * 分组、说明与暴露域**仍然取自注册表**：这些值特殊的是形状，不是它们在设置系统
 * 里的身份。
 */

export type StructuredFormState = ActionResult<{ key: string }> | null;

/**
 * 把一条校验错误说成一句带定位的话。
 *
 * 这些设置项的值要么是数组（社交链接、页脚链接、导航链接），要么是带几个字段的
 * 对象，所以 `path` 的第一段经常就是「第几项」。把那个数字读出来，「请填写链接
 * 地址」就变成「第 3 项：请填写链接地址」。
 *
 * 这是必要的：整个值是**一次性**校验的，表单里也不存在与它对应的输入框，所以没有
 * 办法像通用设置表单那样把某个字段标红。一句话说清第几项出问题，是这里唯一能指到
 * 具体哪一行的手段。
 *
 * 参数用结构化类型而不是 `z.ZodIssue`：这是个 `"use server"` 模块，能不引入 zod
 * 的运行时依赖就不引入，而这个函数只需要两个字段。
 */
function describeIssue(issue: {
  path: PropertyKey[];
  message: string;
}): string {
  const [head] = issue.path;

  return typeof head === "number"
    ? `第 ${head + 1} 项：${issue.message}`
    : issue.message;
}

export async function saveStructuredSettingAction(
  _prevState: StructuredFormState,
  formData: FormData,
): Promise<StructuredFormState> {
  const auth = await requireEditor();
  if (!auth.ok) return auth;

  const key = formData.get(STRUCTURED_KEY_FIELD);

  if (typeof key !== "string" || !isStructuredSettingKey(key)) {
    return fail("UNKNOWN", "本设置项未登记结构化编辑器。");
  }

  const descriptor = getDescriptor(key);
  if (!descriptor) {
    return fail("UNKNOWN", `设置项「${key}」未在注册表中登记。`);
  }

  const raw = formData.get(STRUCTURED_VALUE_FIELD);

  if (typeof raw !== "string") {
    return fail("VALIDATION", "表单未提交配置内容。");
  }

  let candidate: unknown;

  try {
    candidate = JSON.parse(raw);
  } catch {
    return fail("VALIDATION", "提交的内容不是合法的 JSON。");
  }

  const entry = STRUCTURED_SETTINGS[key];
  const parsed = entry.schema.safeParse(candidate);

  if (!parsed.success) {
    /*
     * 整个值是一次性校验的，表单里也只有两个隐藏字段，因此没有可以把错误挂上去
     * 的字段名 —— 不返回 `fieldErrors`。
     *
     * 取第一条 issue 的原话而不是 entry 里那句笼统的「配置有误」：schema 自己的
     * 措辞（「同一个平台只能添加一次」「链接需要是站内路径……」）正是用户需要知道
     * 的那件事，而 `entry.message` 只是它一个都说不出时的兜底。
     */
    const [first] = parsed.error.issues;

    return fail("VALIDATION", first ? describeIssue(first) : entry.message);
  }

  /*
    写之前先读旧值 —— 保存之后要用它判断有哪些上传文件被换掉了。

    `(value) => value` 不能省：没有它，`resolveValue` 会因为「值与 `null` 兜底类型
    不符」而每次都退回 `null`，于是删旧文件那一步静默失效。理由详见
    `services/settings.ts` 里 `resolveValue` 的说明。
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

  if (!result.ok) return result;

  // 「系统资源替换时自动删旧文件」。见 `services/media.ts` 里那条规则。
  await pruneReplacedAssets(previous, parsed.data);

  /*
   * 与其它设置项走同一条失效路径。这里是按路径失效而不是打 cache tag：设置读取
   * 没有用 `"use cache"`，打 tag 会是一个不会生效的动作 —— 见
   * `lib/cache-tags.ts` 里为什么把 SETTINGS_TAG 删掉的记录。
   */
  revalidatePath("/", "layout");
  return ok({ key: descriptor.key });
}

/**
 * 这个 kind 在「请先选择一个…」里叫什么。
 *
 * ⚠️ 类型上**排除了 `file`**，而这不是省事。
 *
 * 设置页只传图片、图标、视频三种 —— 它没有地方放一个附件。排除掉之后，
 * 将来有人往 `uploadSiteAsset()` 传一个 `file` 时 tsc 会当场拦下，而不是让它
 * 落进下面那条「设置页上传的文件一律归到系统资源」的规则里 —— 那条规则会在保存
 * 设置时**自动删掉**被替换掉的旧文件，而那对附件来说是错的。
 */
const KIND_NOUNS: Record<Exclude<SiteAssetKind, "file">, string> = {
  image: "图片文件",
  icon: "图标文件",
  video: "视频文件",
};

/**
 * 上传一个站点媒体文件，返回它的公开路径。
 *
 * 只负责落盘并把 URL 交回去，**不写配置** —— 用户可能上传之后又改主意，或者先传好几
 * 个再挑。真正的保存发生在他们按下保存时。
 *
 * 类型白名单、大小上限、随机文件名都在 `services/site-assets.ts`；这里只做「有没有
 * 选文件」这一层，以及把结果转成 `ActionResult`。
 */
async function uploadSiteAsset(
  kind: Exclude<SiteAssetKind, "file">,
  formData: FormData,
): Promise<ActionResult<{ url: string }>> {
  const auth = await requireEditor();
  if (!auth.ok) return auth;

  const file = formData.get(UPLOAD_FIELD);

  if (!(file instanceof File) || file.size === 0) {
    return fail("VALIDATION", `请先选择一个${KIND_NOUNS[kind]}。`);
  }

  /*
    设置页上传的文件一律归到「系统资源」分类。

    这样做的直接好处是文件页能看到磁盘上都有什么；更实际的好处是下面那条规则 ——
    保存设置时，旧值里被换掉的那些系统资源会被自动删掉（见 `pruneReplacedAssets`）。
    没有这个归属，那条规则就无从判断「这个文件是不是设置页上传的」。
  */
  const result = await saveAndRegister({
    kind,
    collectionSlug: SYSTEM_COLLECTION,
    file,
    uploadedBy: auth.data.id,
    /*
      ⚠️ 走 `requireEditor()` 的就是后台那条路。

      这一行先前**不存在**，于是 `allowSvgInAdmin` 那个开关一直是空转的 ——
      `resolveMediaPolicy()` 里 `options.privileged` 永远拿到 `undefined`，
      打开开关也不会有任何变化，而界面上看不出异常。
    */
    privileged: true,
    probe: {
      width: readProbeNumber(formData.get(MEDIA_PROBE_FIELDS.width)),
      height: readProbeNumber(formData.get(MEDIA_PROBE_FIELDS.height)),
      durationSeconds: readProbeDuration(
        formData.get(MEDIA_PROBE_FIELDS.duration),
      ),
    },
  });

  if (!result.ok) return fail("VALIDATION", result.message);

  return ok({ url: await mediaUrlForSite(result.media.url) });
}

/** 上传一张图片（背景图、自定义社交图标、Hero 的图片或视频封面）。 */
export async function uploadSiteImageAction(
  formData: FormData,
): Promise<ActionResult<{ url: string }>> {
  return uploadSiteAsset("image", formData);
}

/** 上传一个站点图标。与图片的区别是额外接受 SVG。 */
export async function uploadSiteIconAction(
  formData: FormData,
): Promise<ActionResult<{ url: string }>> {
  return uploadSiteAsset("icon", formData);
}

/** 上传一段视频（目前只有首页 Hero 用得到）。 */
export async function uploadSiteVideoAction(
  formData: FormData,
): Promise<ActionResult<{ url: string }>> {
  return uploadSiteAsset("video", formData);
}
