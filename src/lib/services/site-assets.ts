import "server-only";

import { extensionOf, judgeExtension } from "@/lib/media-extensions";
import type { MediaChannel } from "@/lib/settings/files";
import {
  resolveExtensionPolicy,
  resolveMediaPolicy,
} from "@/lib/services/media-policy";
import { putObject } from "@/lib/services/storage";
import { inspectSvg } from "@/lib/validation/svg";

/**
 * 站点级媒体资源：背景图、自定义社交图标、首页 Hero 的图片与视频。
 *
 * 本模块只负责**校验**（白名单、大小、SVG 内容扫描）与**命名归类**；真正写文件是
 * `services/storage.ts` 的事。上一行那个分工是刻意的 —— 校验规则会随业务变（多收一种
 * 格式、调一个上限），而「文件存在哪儿」不该跟着变。
 *
 * 与按用户分目录的头像不同，这里平铺一层就够：文件名是 16 字节随机串，不存在同名
 * 覆盖，也没有「清掉某个用户的全部资源」这种需求。因此目录键就是一个 `site`。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 校验规则现在来自**设置**，不写在这里（2026-09-12，桃子）
 * ══════════════════════════════════════════════════════════════════════════
 * 这一版之前，本文件里有三个模块级常量（图片 6 MB / 图标 1 MB / 视频 50 MB）与
 * 三张写死的 MIME 白名单。它们现在住在两个地方：
 *
 *   - **候选与出厂值** → `lib/settings/files.ts`（纯数据，登记在设置注册表里）
 *   - **读到的那一份** → `lib/services/media-policy.ts`（`resolveMediaPolicy()`）
 *
 * 于是「一张图能有多大」这个问题**只有后者一个答案**。想调上限请去
 * 「设置 → 文件 → 媒体管理」，不要再往这个文件里写常量 —— 那正是这次重构要拆掉的东西。
 *
 * ── `purpose` 而不是 `kind` ─────────────────────────────────────────────
 * 从前这个文件按「文件类型」分档（image / icon / video），而调用方用 `maxBytesOverride`
 * 把评论配图的上限传进来。现在改成按**用途**：同一个「位图」档里，相册要收手机原图
 * （6 MB），头像只能 2 MB，评论配图另有自己的数字 —— 那是三条不同的上限。
 * 格式则相反，只有三份白名单（见 `files.ts` 的文件头，那里把这条正交关系写全了）。
 */

/**
 * 上传的文件属于哪一大类。
 *
 * ⚠️ 它是**浏览器的 MIME 归出来的类**，不是「用途」—— 用途那一条轴在
 * `media-upload.ts` 的 `purposeFor()` 里，而大小上限认的是后者。
 * 两个概念都有用：这个决定「要不要扫 SVG 内容」，那个决定「能多大、收哪些格式」。
 */
export type SiteAssetKind = "image" | "icon" | "video" | "file";

export type SiteAssetUploadResult =
  | {
      ok: true;
      url: string;
      /**
       * 字节所属的存储目标，`null` 表示本地盘。
       *
       * 由 `putObject` 回传，本层只负责带给调用方 —— 媒体行要记下该值，图片选择器
       * 据此按访问形态过滤。见 `docs/air-data.md` 第 4.2.4 节。
       */
      backendId: string | null;
      /**
       * 存成了，但有话要说。
       *
       * 眼下只有一个取值：这次传的是一个可执行文件（`.dmg`、`.apk`……）。判定那
       * 一头对它是**放行**的，只附这条警告 —— 拦下来只会逼上传者去别处找办法，
       * 而那个办法通常更糟。调用方可以据此在界面上说一句，也可以忽略。
       */
      warning?: "executable";
    }
  | { ok: false; message: string };

/**
 * 落盘用的扩展名允许哪些字符。
 *
 * ⚠️ 这道闸是**必须**的，因为它防的不是我们自己的判断，而是 `putObject` 的
 * `isSafeKey` —— 那一条在键不合规时**抛异常**，症状是用户拿到一句「保存文件时出错」，
 * 而不是「这个文件名不对」。异常与拒绝在这里是两件事：一个是我们的疏漏，一个是
 * 用户的输入。
 *
 * 字符集比 `isSafeKey` 窄：这里只允许字母与数字。扩展名没有理由含点或横杠
 * （`tar.gz` 取到的本来就是 `gz`），收窄之后 `..` 这一类的形状根本进不来。
 */
const SAFE_EXTENSION = /^[a-z0-9]{1,16}$/;

/**
 * 四个 saveSite* 共用的调用方声明。
 *
 * 全部由调用方传入，服务层不自行推导：同一个上传通道服务多个入口，从通道推不出
 * 调用方的意图。三项各自的来历见 media-upload.ts 与 storage.ts 的 putObject。
 */
export type SiteAssetOptions = {
  /** 是否为后台入口。 */
  privileged?: boolean;
  /** 是否只能落私有读写的目标。 */
  requirePrivate?: boolean;
  /** 指定落哪个目标，null 为本机存储。 */
  targetId?: string | null;
};

/**
 * 保存一张图（站点资源 / 相册 / 评论配图）。
 *
 * ⚠️ **默认 `"system"`**：这个函数绝大多数调用来自后台设置页那几个图片字段
 * （背景、Hero、社交图标）。相册与评论那两条路必须**显式**传自己的用途 ——
 * 默认值的选取是「最不容易出错的那一个」，而一个忘记传参的相册上传会得到 6 MB
 * 而不是它自己那一档的上限，所以 `media-upload.ts` 在那里显式传了。
 */
export async function saveSiteImage(
  file: File,
  channel: Extract<MediaChannel, "album" | "system" | "commentImage"> = "system",
  /**
   * ⚠️ 这个参数**必须由调用方一路传下来**，不能省。
   *
   * 它决定 `allowSvgInAdmin` 那个开关算不算数。先前三个 `saveSite*` 都没有这一项，
   * 于是那条策略里的 `options.privileged` 永远是 `undefined` —— 开关打开也没用，
   * 而界面上看不出任何异常。
   */
  options: SiteAssetOptions = {},
): Promise<SiteAssetUploadResult> {
  return saveAsset(channel, "image", file, options);
}

/**
 * 站点图标。
 *
 * 与位图唯一的区别是**它允许 SVG** —— 而那条差别现在住在设置里（`files.icon.formats`），
 * 不在这个文件里。落盘前多一道内容扫描仍然在这里做（见下面）。
 */
export async function saveSiteIcon(
  file: File,
  options: SiteAssetOptions = {},
): Promise<SiteAssetUploadResult> {
  return saveAsset("icon", "image", file, options);
}

export async function saveSiteVideo(
  file: File,
  options: SiteAssetOptions = {},
): Promise<SiteAssetUploadResult> {
  return saveAsset("video", "video", file, options);
}

/**
 * 保存一个**非媒体文件**（附件）：`.zip`、`.pdf`、`.dmg` 之类。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 它是 `saveAsset()` 的**兄弟**，不是它的一个分支
 * ══════════════════════════════════════════════════════════════════════════
 * 两者的判据是**两条不同的轴**，硬合成一个函数会同时动到图片与视频那条已经跑稳的
 * 准入，而那是安全边界：
 *
 *   saveAsset      按 **MIME** 判。白名单是一张 MIME→扩展名的表，因为「图片」与
 *                  「视频」的格式列得完。
 *   saveSiteFile   按 **扩展名**判。因为 `.zip` 的 MIME 在三个浏览器里可能是
 *                  `application/zip`、`application/x-zip-compressed` 或者空串，
 *                  而 `.dmg` 大概率就是 `application/octet-stream`（「我不知道」）。
 *                  拿 MIME 判的后果是「站主在白名单里写了 dmg，传上去却被拒」。
 *
 * 📌 两条轴各自的规则来源也不同：那一条是 `resolveMediaPolicy()`，这一条是
 * `resolveExtensionPolicy()`。两者都住在 `services/media-policy.ts`。
 *
 * ── 落盘扩展名直接取自文件名 ────────────────────────────────────────────
 * `saveAsset` 用的是**白名单表里**那个扩展名，不是用户文件名里的。这里没有表可查，
 * 所以用的是文件名里那一段 —— 但先过 `SAFE_EXTENSION`：它只允许字母与数字，
 * 于是 `putObject` 的 `isSafeKey` 不会因为一个畸形扩展名而抛异常。
 */
export async function saveSiteFile(
  file: File,
  options: SiteAssetOptions = {},
): Promise<SiteAssetUploadResult> {
  const policy = await resolveExtensionPolicy(options);

  const extension = extensionOf(file.name);

  if (extension === "") {
    return { ok: false, message: "文件没有扩展名，无法判断类型。" };
  }

  if (!SAFE_EXTENSION.test(extension)) {
    return { ok: false, message: "文件的扩展名含有不支持的字符。" };
  }

  /*
    ⚠️ 判定用**文件名**，不是上面那个 `extension`。

    `judgeExtension()` 内部自己会取一次扩展名，而两次取法的规则必须同源 —— 传
    文件名进去，那条规则就只有一处。
  */
  const verdict = judgeExtension(file.name, policy.list);

  if (!verdict.allowed) {
    /*
      两句提示分开写，因为它们是两件事：
        denied        站主把它单独禁了
        not-allowed   它不在允许的那份名单里
      合成一句的话，站主把一项加进黑名单之后看到的提示，会和他什么都没配时一样，
      而那时他多半正想确认「我刚才那一改生效了没有」。
    */
    return {
      ok: false,
      message:
        verdict.reason === "denied"
          ? `不允许上传 .${extension} 文件。`
          : `不支持 .${extension} 格式的文件。`,
    };
  }

  if (file.size === 0) {
    return { ok: false, message: "文件是空的。" };
  }

  if (file.size > policy.maxBytes) {
    return { ok: false, message: `文件不能超过 ${policy.maxLabel}。` };
  }

  try {
    const buffer = Buffer.from(await file.arrayBuffer());

    const { url, backendId } = await putObject({
      directory: "site",
      extension,
      body: buffer,
      targetId: options.targetId,
    });

    // 警告是**附在成功上**的，不是拒绝 —— 理由见 `SiteAssetUploadResult` 那段。
    return verdict.warning === undefined
      ? { ok: true, url, backendId }
      : { ok: true, url, backendId, warning: verdict.warning };
  } catch (error) {
    console.error("[site-assets] 保存附件失败:", error);
    return { ok: false, message: "保存文件时出错，请重试。" };
  }
}

/**
 * 校验并落盘。
 *
 * ⚠️ `channel` 与 `kind` 是两条不同的轴：**通道决定「多大、收哪些」，
 * 类型决定「这次比的是图片那一套还是视频那一套」**。图标就是一个例子 ——
 * 它的通道是 `icon`（有自己的一份格式清单），而它比的是图片那一套限制。
 */
async function saveAsset(
  channel: MediaChannel,
  kind: "image" | "video",
  file: File,
  options: SiteAssetOptions = {},
): Promise<SiteAssetUploadResult> {
  const policy = await resolveMediaPolicy(channel, kind, options);

  /*
   * 按 `file.type` 判断，也就是浏览器报上来的 MIME。
   *
   * 它是客户端提供的，理论上可以伪造 —— 所以这里挡的是「用户不小心选错了文件」，
   * 不是「有人在攻击」。真正的防线有两层：`next.config.ts` 的 CSP 让上传的文件
   * 不可能以本站源执行脚本，而 SVG 还有下面那道内容扫描。
   *
   * ⚠️ `policy.types` **已经把黑名单扣掉了**（`media-policy.ts` 里做的），
   * 所以这里不必再判一次「这个格式是不是被禁了」—— 判两次的话，两处迟早会有
   * 一处忘了改，而症状是「界面上说支持，传上去被拒」。
   */
  const extension = policy.types.get(file.type);

  if (!extension) {
    return { ok: false, message: `只支持 ${policy.formatsLabel} 格式。` };
  }

  if (file.size === 0) {
    return { ok: false, message: "文件是空的。" };
  }

  if (file.size > policy.maxBytes) {
    /*
      上限的写法由 `formatMaxSize()` 统一 —— 它管着「不足 1 MB 时换成 KB」
      与「整数不带小数点」这两件事。这里不再自己拼那句话：上一版就是这么写的，
      而它那句 `Math.round(mb)` 在站长把图标上限调到 0.5 MB 之后会显示成「0 MB」。
    */
    return { ok: false, message: `文件不能超过 ${policy.maxLabel}。` };
  }

  try {
    const buffer = Buffer.from(await file.arrayBuffer());

    /*
     * SVG 的内容扫描必须在落盘之前。写进去再删掉是一个更长的窗口 —— 删除失败、
     * 进程中断，都会留下一个可直连的带脚本文件。
     *
     * 它是**第二道**防线。第一道是 `next.config.ts` 给 `/uploads/:path*` 下发的
     * `Content-Security-Policy: sandbox`（直连时以唯一源加载、禁止脚本执行），
     * 那道是浏览器强制的。这一道让「上传了一个含脚本的文件」在界面上立刻被拒，
     * 而不是等有人去访问它才发现。
     */
    if (extension === "svg") {
      const rejection = inspectSvg(buffer.toString("utf8"));
      if (rejection) return { ok: false, message: rejection };
    }

    /*
      是否强制落私有读写的目标，由调用方声明。

      原先按通道判：album 即私密。理由是相册的图经签名地址取用，对象若落在公有读的
      目标里，桶地址本身就能取，签名失去意义。该判据把两个使用者混成了一种 ——
      album 通道既服务文件组下的媒体相册（应当允许公开目标），也服务照片一级入口的
      私密调用（只能私有）。混用的后果是前者也被判成私密，而只有公有读目标时，前者
      上传的图找不到合用目标，静默落到本机存储，界面上看不出异常。

      改由调用方声明，与 privileged 同一形状：服务层不自行推导。并无合用的私有目标
      时落本地，本地也是私有的一侧。见 docs/air-data.md 第 4.2.3 节。
    */
    const { url, backendId } = await putObject({
      directory: "site",
      extension,
      body: buffer,
      requirePrivate: options.requirePrivate === true,
      targetId: options.targetId,
    });

    return { ok: true, url, backendId };
  } catch (error) {
    console.error("[site-assets] 保存失败:", error);
    return { ok: false, message: "保存文件时出错，请重试。" };
  }
}

/*
  删除不在这里。

  它曾经是 `deleteSiteAsset()`：判断 URL 是不是本模块生成的形状，然后 unlink。现在那
  两件事都归 `services/storage.ts` 的 `removeObject()` —— 包括路径形状校验那道安全闸。
  留一份在这里意味着同一条规则有两个实现，而它们迟早会在某次改动后分叉。
*/
