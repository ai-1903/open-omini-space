import "server-only";

import { resolveMediaPolicy } from "@/lib/services/media-policy";
import { registerMedia } from "@/lib/services/media";
import { keyFromUrl, putObject, removeObject } from "@/lib/services/storage";

/**
 * 头像文件。
 *
 * 本模块只负责**校验**与**归类**；真正写文件是 `services/storage.ts` 的事。
 *
 * ── 为什么按用户分目录 ──────────────────────────────────────────────────
 * 存储键形如 `avatars/<userId>/<random>.<ext>`（本地实现下落盘在
 * `storage/uploads/avatars/<userId>/<random>.<ext>`）。分目录不是为了好看：
 *
 *   - 同名覆盖。两个用户都上传 `avatar.png` 时，平铺会互相覆盖。
 *   - 删除与统计。清掉某个用户的全部资源只需要删一个前缀。
 *   - 文件系统性能。单个目录堆到几万文件后，查找会明显变慢。
 *
 * 这些理由在对象存储下依然成立（前缀列举就是按目录列举），所以键的形状不随实现变化。
 *
 * ── 为什么文件名是随机串而不是原名 ──────────────────────────────────────
 * 用户上传的文件名不可信，可能包含路径分隔符、`..`、或者与已有文件冲突。随机名 +
 * 白名单扩展名从根上避免这些问题 —— 随机名的生成在存储层，调用方连文件名都不经手。
 */

/**
 * 允许的图片类型。
 *
 * 白名单而不是黑名单：黑名单永远漏，而 SVG 尤其危险 —— 它可以内嵌脚本，直接当图片
 * 提供等于给自己开了一个 XSS 入口，所以即使它是图片也不收。
 *
 * 注意这与站点图标那条通道不同：那边收 SVG，因为它有 `next.config.ts` 下发的
 * `sandbox` CSP 兜底，而且图标是管理员传的。头像是**用户**传的，风险面完全不同。
 */
/*
  ⚠️ 白名单与大小上限在 2026-09-12 搬到了「设置 → 文件 → 媒体管理」
  （`lib/settings/files.ts` 的 `AVATAR_FORMATS`，读的那一侧是
  `resolveMediaPolicy("avatar")`）。这里不再写常量 —— 那正是那次收口要拆掉的东西。

  ── 有一条判断仍然留在这里，而且**必须**留 ──────────────────────────────
  **SVG 不在头像那一档里**，而它现在也**选不进来**：格式候选由
  `AVATAR_FORMATS` 生成，那一份里没有 SVG，站长在设置页上也找不到它。

  这条差别是有意的：头像是**用户**传的，而 SVG 可以内嵌脚本，直接当图片提供等于给自己
  开一个 XSS 入口。站点图标那条通道之所以收 SVG，是因为图标是管理员传的，且有
  `next.config.ts` 下发的 `sandbox` CSP 兜底 —— 两者风险面完全不同。

  📌 所以「给头像加 SVG」不是改一个下拉框就能做到的事。真要做，得先回答
  「用户传的 SVG 由谁扫、直连时由谁兜」这两个问题。
*/

export type AvatarUploadResult =
  | { ok: true; url: string }
  | { ok: false; message: string };

/**
 * 校验并保存一个头像文件，返回可公开访问的 URL。
 *
 * 不接收路径参数 —— 目标目录由 `userId` 推导，调用方无法借此写到别处。
 */
export async function saveAvatar(
  userId: string,
  file: File,
): Promise<AvatarUploadResult> {
  /*
    格式与上限来自设置 —— 与相册、站点资源、评论配图**同一个函数**
    （`lib/services/media-policy.ts`）。从前这里是本文件自己的一份白名单与常量，
    于是「头像能传多大」有两个可能的答案，而改了设置页那一处这边不会跟着动。
  */
  const policy = await resolveMediaPolicy("avatar", "image");

  const extension = policy.types.get(file.type);

  if (!extension) {
    return {
      ok: false,
      message: `只支持 ${policy.formatsLabel} 格式的图片。`,
    };
  }

  if (file.size === 0) {
    return { ok: false, message: "文件是空的。" };
  }

  if (file.size > policy.maxBytes) {
    return {
      ok: false,
      message: `图片不能超过 ${policy.maxLabel}。`,
    };
  }

  /*
    userId 是数据库生成的 UUID，但仍显式校验一次：这个值会进入存储键，是**唯一一个**
    由调用方提供、且会参与路径拼接的片段。存储层还有一道通用的键校验兜底，但这一道
    更早、也更明确 —— 它说的是「头像目录只按用户分」。
  */
  if (!/^[0-9a-f-]{36}$/i.test(userId)) {
    return { ok: false, message: "无效的用户标识。" };
  }

  try {
    const { url, backendId } = await putObject({
      directory: `avatars/${userId}`,
      extension,
      body: Buffer.from(await file.arrayBuffer()),
    });

    /*
      ⚠️ 这一步原先漏了，而它漏得**没有任何症状**。

      文件确实落盘了、`users.avatar_url` 也确实指着它，所以头像显示得好好的 ——
      但 `media` 表里没有它那一行。于是后台「文件 → 照片」下的那个头像分类**永远是
      空的**，而站主看到的是一个「有分类、没内容」的页面。

      `registerMedia()` 的入参注释里早就写着 `avatar` 这个 slug，它本来就是为这一步
      准备的。漏的原因是头像上传走了一条自己的落盘路径（`putObject` 直接用），而
      没有经过相册那条登记过的路。

      ── 登记失败为什么不回失败 ────────────────────────────────────────────
      文件已经在磁盘上了，用户要的头像也已经在 `users.avatar_url` 里了 —— 那件事
      成了。登记失败只影响「后台那个分类里看不看得到它」，为它把整次上传判成失败，
      会让用户重试并留下一个孤儿文件。所以记日志、继续。

      宽度与高度不传：那两样由浏览器在提交前探测，而这一条路径上没有走那个探测
      （头像显示时由 CSS 约束尺寸，不依赖原始像素）。
    */
    const registered = await registerMedia({
      collectionSlug: "avatar",
      filename: file.name,
      url,
      mimeType: file.type,
      sizeBytes: file.size,
      uploadedBy: userId,
      backendId,
    });

    if (!registered.ok) {
      console.error("[avatars] 头像已保存但没能登记进媒体库:", {
        userId,
        url,
        message: registered.message,
      });
    }

    return { ok: true, url };
  } catch (error) {
    console.error("[avatars] 保存失败:", error);
    return { ok: false, message: "保存图片时出错，请重试。" };
  }
}

/*
  删除不在这里。

  它曾经是 `deleteAvatarFile()`，判断两段路径形状再 unlink。现在归
  `services/storage.ts` 的 `removeObject()`。调用方手上是 URL（`users.avatar_url` 里
  存的就是它），而 URL → 存储键的映射只该有一个实现。
*/

/**
 * 删掉某个人的头像文件 —— **只删得掉他自己那一份**。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么需要一个带头归属校验的删除
 * ══════════════════════════════════════════════════════════════════════════
 * `removeObject()` 收的是一个 URL，转成存储键就删，它没有任何「这个文件是谁的」
 * 的概念 —— 那是它的正确形状，因为它同时服务于媒体表与设置表，那些地方的文件
 * 本来就不按人分。
 *
 * 但头像**按人分目录**，于是这里多出一个别处没有的失败方式：`users.avatar_url`
 * 那一列如果真的存着别人的路径（手工改库、将来某处写错、一次迁移写歪），那么本人
 * 下一次换头像时删掉的会是**别人的**文件 —— 而受害者什么都不会察觉，他只是有一天
 * 发现头像没了。
 *
 * 所以删之前先认一次路径：它必须落在 `avatars/<这个人自己>/` 下面。
 *
 * ── 落在别处时怎么办 ────────────────────────────────────────────────────
 * **不删，但记一条日志**。记日志是因为「这一列写着别人的路径」本身就是一件该被
 * 发现的事，而它不会以别的方式浮出来。不删是因为那时我们并不知道该不该删 ——
 * 宁可留一个孤儿文件（下一轮清理能扫出来），也不要删掉另一个人的头像。
 *
 * 外站链接与随仓库发布的静态资源安静跳过，与 `removeObject()` 同一条判据：
 * 认不出来的地址不在这一层的职责里。
 */
export async function removeAvatarFile(
  userId: string,
  url: string | null,
): Promise<void> {
  if (url === null) return;

  const key = keyFromUrl(url);
  if (key === null) return;

  if (!avatarKeyBelongsTo(key, userId)) {
    console.error(
      "[avatars] 头像路径不属于这个人，已跳过删除（检查 users.avatar_url 那一列）:",
      { userId, key },
    );
    return;
  }

  await removeObject(url);
}

/**
 * 这个存储键是不是属于这个人。
 *
 * ⚠️ 抽成纯函数是为了**它可测**。它是「窜头像」唯一的防线，而它的失败方式很安静
 * —— 判错的方向是「放行」，而放行的后果是删掉别人的文件，受害者只会有一天发现
 * 自己的头像没了。一条能喂任意输入的探针，比一段读起来对的字符串比较可靠。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  两条判据，理由各自不同
 * ══════════════════════════════════════════════════════════════════════════
 * 一、前缀必须是 `avatars/<userId>/`。末尾那个斜杠不能省：少了它，
 *     `avatars/abc/` 会匹配上 `avatars/abc-def/...`（前缀相同），而那正是
 *     「删到别人」最短的一条路。
 *
 * 二、**键里不能有 `..`。** 前缀判定是纯字符串的，它不解析路径 ——
 *     `avatars/<我>/../<别人>/a.png` 确实以自己那一段开头，于是只看前缀的话它会
 *     通过，而它指向的是别人的目录。
 *
 *     📌 这条键现在也过不了存储层：`keyFromUrl()` 里的 `isSafeKey()` 会把它判成
 *     非法并返回 `null`，调用点在那一步就返回了。**但那是另一层的判据，而这一层
 *     不该依赖它** —— 两处的职责不同，存储层管的是「这个键能不能碰」，这里管的是
 *     「这个文件是不是你的」。少了这一句，将来存储层那次校验因为任何原因放宽
 *     （比如为了支持某个带点的目录名），这里会跟着一起失效，而失效方向是放行。
 */
export function avatarKeyBelongsTo(key: string, userId: string): boolean {
  if (key.includes("..")) return false;

  return key.startsWith(`avatars/${userId}/`);
}
