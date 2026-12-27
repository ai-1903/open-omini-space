import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { CollectionTabs } from "@/components/media/collection-tabs";
import { MediaLibrary } from "@/components/media/media-library";
import { redirectToLogin, requireEditor } from "@/lib/auth/guard";
import {
  attachDirectMediaUrls,
  countMedia,
  EXTERNAL_MEDIA_VIEW_SLUG,
  externalMediaViewCollection,
  getCollectionBySlug,
  listCollections,
  listMedia,
} from "@/lib/services/media";
import { acceptExtensionsOf } from "@/lib/media-extensions";
import { resolveExtensionPolicy } from "@/lib/services/media-policy";
import { listStorageTargetLabels } from "@/lib/services/storage-backends";
import { getTimeContext } from "@/lib/site-settings";

/**
 * 一个媒体分类的照片页。
 *
 * ── 分类是动态段 ────────────────────────────────────────────────────────
 * 媒体分类是一张真表，站主可以自己加。加完之后这一页自动认得它、Tab 里自动多一格 ——
 * 不需要改代码。
 *
 * ── 首屏由服务端渲染，后续批次由客户端追加 ──────────────────────────────
 * 这里只取第一页（30 个），剩下的交给 `MediaLibrary` 的「加载更多」。首屏因此不必等
 * 一次往返，而库里有几千个文件时也不会把整张表塞进 HTML。
 */

/** 首屏取多少个。与 `MediaLibrary` 里 `PAGE_SIZE` 一致。 */
const FIRST_PAGE = 30;

/**
 * 媒体那一侧允许的 MIME。
 *
 * ⚠️ 这一份是**写死**的，与上面那个从设置里算出来的扩展名清单不同 —— 差别在于
 * 「这一页收哪些媒体格式」不该由这一页说了算，而它现在只是选择框上的一个便利过滤
 * （真正拦人的是 `saveAsset()` 里那张按通道分的 MIME 表）。
 *
 * 📌 图片与视频各自的清单**按通道不同**（头像收 GIF、相册不收；图标另有自己那份），
 * 而这一页是跨分类的通用入口，拿不到「这次属于哪个通道」—— 那要等用户选完文件、
 * 由上传那一步按 MIME 算。所以这里给的是它们的并集：宁可让选择框宽一点，
 * 也不要让站主选不出一个服务端本来会收的文件。
 */
const MEDIA_ACCEPT = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/avif",
  "image/svg+xml",
  "video/mp4",
  "video/webm",
] as const;

export async function generateMetadata(
  props: PageProps<"/dashboard/photos/[collection]">,
): Promise<Metadata> {
  const { collection } = await props.params;

  if (collection === EXTERNAL_MEDIA_VIEW_SLUG) {
    return { title: "外部资源 · 照片" };
  }

  const meta = await getCollectionBySlug(collection);

  return { title: meta ? `${meta.label} · 照片` : "照片" };
}

export default async function PhotosCollectionPage(
  props: PageProps<"/dashboard/photos/[collection]">,
) {
  const { collection } = await props.params;

  /*
    外部资源是视图而非库里的分类：判据是媒体行的来源，跨所有分类。
    分类不存在就直接 404，而不是回退到第一个 —— 一个拼错的地址该说不存在。
  */
  const isExternalView = collection === EXTERNAL_MEDIA_VIEW_SLUG;
  const meta = isExternalView
    ? externalMediaViewCollection()
    : await getCollectionBySlug(collection);
  if (!meta) notFound();

  const auth = await requireEditor();
  if (!auth.ok) redirectToLogin();

  const extensionPolicy = await resolveExtensionPolicy({ privileged: true });

  /*
    ⚠️ 这里必须是**唯一**一处决定「选择框让挑什么」的地方。

    它先前写死在 `MediaLibrary` 里，列的是图片与视频那七个 MIME —— 于是站主在
    「设置 → 文件 → 媒体扩展」里放行了 zip 之后，那个选择框仍然只让他挑图片和视频，
    他压根选不出一个 zip 来。症状指向后端，而后端那一步已经是对的。

    所以它与服务端判定**同源**：两边都读 `resolveExtensionPolicy()`。
    空数组表示名单没设限，那时**整个不给 `accept`**（`accept=""` 会变成什么都不让选）。
  */
  const accept = [
    ...MEDIA_ACCEPT,
    ...acceptExtensionsOf(extensionPolicy.list),
  ];

  const [collections, rows, total, time, storageTargets] = await Promise.all([
    listCollections(),
    isExternalView
      ? listMedia({ source: "external", limit: FIRST_PAGE })
      : listMedia({ collectionSlug: collection, limit: FIRST_PAGE }),
    isExternalView
      ? countMedia(undefined, undefined, undefined, "external")
      : countMedia(collection),
    getTimeContext(),
    listStorageTargetLabels(),
  ]);

  // 伪分类无数据库行，选项卡在此补上；放在最后，与 sortOrder 的大值一致。
  const tabs = isExternalView ? [...collections, meta] : collections;

  /*
    首屏与「加载更多」必须给同一种形状（`Media & { directUrl }`），否则第一页的详情
    无直链、后续批次反而有，同一文件在两屏之间表现不一致。解析在服务层完成，
    页面只把结果递下去，与 `loadMediaPageAction` 共用同一条路径。
  */
  const items = await attachDirectMediaUrls(rows);

  return (
    <div className="mx-auto w-full max-w-5xl">
      <h1 className="text-2xl font-semibold tracking-tight">照片</h1>
      <p className="mt-1 text-sm text-muted-foreground">
        站点所使用的全部图片与视频。
      </p>

      {/*
        选项卡吸顶。

        `top-14` 对应后台顶栏的高度（`h-14`）—— 顶栏本身是 sticky 的，所以选项卡要贴在
        它下面而不是盖住它。滚动浏览几十张图时，切换分类这个动作随时可用，不需要先滚回
        页首；而筛选项一旦滚出视野，人就会忘记自己正在看的是哪一个分类。
      */}
      <div className="console-toolbar sticky top-14 z-30 mt-4 py-3">
        <CollectionTabs collections={tabs} activeSlug={meta.slug} />
      </div>

      {meta.description ? (
        <p className="mb-4 text-xs leading-relaxed text-muted-foreground">
          {meta.description}
        </p>
      ) : null}

      <MediaLibrary
        accept={accept.length === MEDIA_ACCEPT.length ? null : accept.join(",")}
        collectionSlug={meta.slug}
        collectionLabel={meta.label}
        allowUpload={meta.allowUpload}
        initialItems={items}
        total={total}
        time={time}
        storageTargets={storageTargets}
        uploadCollections={collections.map((item) => ({
          slug: item.slug,
          label: item.label,
        }))}
      />
    </div>
  );
}
