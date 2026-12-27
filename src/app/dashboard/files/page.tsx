import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { MediaLibrary } from "@/components/media/media-library";
import { SegmentedLinkTabs } from "@/components/ui/segmented-picker";
import { redirectToLogin, requireEditor } from "@/lib/auth/guard";
import { acceptExtensionsOf } from "@/lib/media-extensions";
import {
  attachDirectMediaUrls,
  countMedia,
  EXTERNAL_MEDIA_VIEW_SLUG,
  getCollectionBySlug,
  listCollections,
  listMedia,
} from "@/lib/services/media";
import { resolveExtensionPolicy } from "@/lib/services/media-policy";
import { listStorageTargetLabels } from "@/lib/services/storage-backends";
import { FILES_COLLECTION } from "@/lib/settings/content";
import { getTimeContext } from "@/lib/site-settings";

/**
 * 「文件 → 文件管理」：媒体之外的那些文件。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它与「文件 → 媒体」是两页，不是同一页的两个筛选项
 * ══════════════════════════════════════════════════════════════════════════
 * 两者回答的是两个问题：
 *
 *   媒体        「我的图与视频都有些什么」—— 一个**看**的地方，网格铺开，
 *                缩略图、适龄遮罩、瀑布流那一套。
 *   文件管理     「我传上来的附件都堆在哪儿」—— 一个**管**的地方，压缩包、
 *                文档、安装包，按类别着色，靠文件名与体积辨认。
 *
 * 合成一页再给一个开关的话，那个开关会在每一次进入时都挡在你要找的东西前面；
 * 而分开之后，两页各自可以只做自己那件事 —— 这一页收文件、那一页收图片视频。
 *
 * 📌 判据是 `kind`（「它是什么」），不是分类（「它是干什么用的」）。分类也会用上，
 * 但它只是上传时的归属 —— 一个传错了分类的 `.zip` 仍然该在这里出现。
 */

/** 首屏取多少个。与 `MediaLibrary` 里 `PAGE_SIZE` 一致。 */
const FIRST_PAGE = 30;

export const metadata: Metadata = { title: "文件管理" };

export default async function FilesPage(
  props: PageProps<"/dashboard/files">,
) {
  const params = await props.searchParams;
  const externalView = params.view === "external";

  const auth = await requireEditor();
  if (!auth.ok) redirectToLogin();

  const meta = await getCollectionBySlug(FILES_COLLECTION);
  if (!meta) notFound();

  const extensionPolicy = await resolveExtensionPolicy({ privileged: true });

  /*
    ⚠️ 这一页的 `accept` **只有扩展名，没有媒体那七个 MIME**。

    与相册那一页正好相反：那边是媒体为主、附件是后加的，这边是附件为主、而媒体
    根本不收。把 `image/jpeg` 留在这一页的选择框里，等于告诉站主「这里可以放图片」
    —— 而它会被下面的 `kind: "file"` 从列表里筛掉，变成一次「传成功了但看不见」。

    空数组表示名单没设限，那时**整个不给 `accept`**（`accept=""` 会变成什么都不让选）。
  */
  const extensionAccept = acceptExtensionsOf(extensionPolicy.list);

  /*
    「外部资源」视图按来源取数，跨所有分类：外链登记时归在哪个分类由登记入口决定，
    而站主要找的是所有带云朵角标的文件。其余视图保持按文件分类过滤。
  */
  const [rows, total, time, storageTargets, collections] = await Promise.all([
    externalView
      ? listMedia({ source: "external", kind: "file", limit: FIRST_PAGE })
      : listMedia({
          collectionSlug: FILES_COLLECTION,
          kind: "file",
          limit: FIRST_PAGE,
        }),
    externalView
      ? countMedia(undefined, "file", undefined, "external")
      : countMedia(FILES_COLLECTION, "file"),
    getTimeContext(),
    listStorageTargetLabels(),
    // 拖拽上传前要让站主选分类，所以要一份分类清单。
    listCollections(),
  ]);

  /*
    首屏与「加载更多」必须给同一种形状（`Media & { directUrl }`），否则第一页的详情
    无直链、后续批次反而有，同一文件在两屏之间表现不一致。解析在服务层完成，
    页面只把结果递下去，与 `loadMediaPageAction` 共用同一条路径。
  */
  const items = await attachDirectMediaUrls(rows);

  return (
    <div className="mx-auto w-full max-w-5xl">
      <header className="mb-6">
        <h1 className="text-xl font-semibold tracking-tight">文件管理</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          {externalView
            ? "从外部地址登记进来的文件，字节不在本站。"
            : meta.description}
        </p>
      </header>

      <div className="console-toolbar mb-4 flex flex-wrap items-center gap-2 rounded-xl px-3 py-2">
        <SegmentedLinkTabs
          ariaLabel="文件来源"
          items={[
            {
              href: "/dashboard/files",
              label: "全部文件",
              active: !externalView,
            },
            {
              href: "/dashboard/files?view=external",
              label: "外部资源",
              active: externalView,
            },
          ]}
        />
      </div>

      <MediaLibrary
        accept={
          externalView
            ? null
            : extensionAccept.length === 0
              ? null
              : extensionAccept.join(",")
        }
        collectionSlug={externalView ? EXTERNAL_MEDIA_VIEW_SLUG : meta.slug}
        collectionLabel={externalView ? "外部资源" : meta.label}
        allowUpload={externalView ? false : meta.allowUpload}
        kind="file"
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
