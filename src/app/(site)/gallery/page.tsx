import type { Metadata } from "next";

import {
  GalleryOptionsButton,
  GalleryOptionsProvider,
} from "@/components/site/gallery-options";
import { GalleryView } from "@/components/site/gallery-view";
import { listPhotos } from "@/lib/services/gallery";
import { getCommittedSettingValue } from "@/lib/services/settings";
import { signPhotoImages } from "@/lib/services/signed-image";

/**
 * 前台的相册。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它现在是什么，以及还差什么（站主 2026-09-12 提的那一版）
 * ══════════════════════════════════════════════════════════════════════════
 * **这一页有的**：
 *   - 按**原始比例**的瀑布流，每张落进当前最矮的那一列（不是 CSS 多列 ——
 *     那种排法没法虚拟化，理由写在 `gallery-masonry.tsx` 的文件头）；
 *   - **虚拟化**：只渲染视口附近的那几张，页面外的不加载、滚出去的会卸载；
 *   - 分级加载：24 px 的模糊占位先铺底，缩略图到达后淡入；
 *   - 悬停时在下半部分显示标题、标签、格式、清晰度、文件大小；
 *   - 点击从**被点那一格**展开，关掉时收回同一格；原图加载有进度圆环；
 *     滚轮与双指缩放、拖拽平移、右上角的拍摄参数面板；
 *   - 前台的右键、F12、查看源代码拦截（⚠️ 那是**门槛**，不是安全边界，
 *     理由写在 `gallery-view.tsx` 的 `useGalleryGuard()` 上）。
 *
 * ── ⚠️ 这一页的图片地址是**临时**的 ────────────────────────────────────
 * 站主 2026-09-13 定：只有相册走这条路。地址由 `signPhotoImages()` 现签，
 * 72 小时失效。**文章、瞬息、评论的图不走这条** —— 那些要被搜索引擎索引，
 * 给它们上时效等于把 SEO 关掉。
 *
 * 📌 这也意味着「防右键」那三道闸与临时地址是**同一个目的的两面**：提高链接被
 * 留存下来的成本。真要「拿不到图」，得等文件搬进 S3/R2 的私有桶。
 *
 * ── 版心为什么比文章宽 ──────────────────────────────────────────────────
 * 文章那边是 920 px（一行的可读长度有个上限），而相册是**图的排布**：
 * 窗口越宽能并的列越多，没有「一行太长」这回事。
 */

export const metadata: Metadata = { title: "相册" };

export default async function SiteGalleryPage() {
  /*
    ⚠️ 读**已发布**的那一份（`getCommittedSettingValue`），不是工作副本。

    开发模式开着时同一条设置有两个正确答案 ——「管理员现在看到的」与「访客现在
    看到的」—— 而前台必须用后者，否则一次还没「应用」的改动会立刻影响线上访客。
    这条分界写在 `services/settings.ts` 那两个函数名上。
  */
  const [photos, showShotOn] = await Promise.all([
    listPhotos(),
    getCommittedSettingValue("appearance.showShotOn", true),
  ]);

  return (
    <GalleryOptionsProvider>
      <div className="mx-auto w-full max-w-6xl space-y-8 px-4 py-12 sm:px-6">
        <header>
          <div className="flex items-center justify-between gap-4">
            <h1 className="text-2xl font-semibold tracking-tight">相册</h1>
            <GalleryOptionsButton />
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            {photos.length > 0
              ? `共 ${photos.length} 张照片。`
              : "相册中暂无照片。"}
          </p>
        </header>

        {photos.length > 0 ? (
        /*
          ⚠️ 签名是**页面层**的事，不是服务层或契约层的事。

          `listPhotos()` 交出来的仍然是存储的真实地址 —— 那是数据的形状，一处不变。
          「这一页要不要把它换成临时链接」是这一页的呈现决定，所以由这里做。
          后台图库管理页也调 `listPhotos()`，而它拿到的必须是永久地址：那一页是
          登录后的，爬虫进不去，给编辑界面上的图加时效只会在长时间的编辑过程中
          平添「图忽然裂了」。
        */
        <GalleryView
          photos={await signPhotoImages(photos)}
          showShotOn={showShotOn}
        />
        ) : (
          <p className="rounded-xl border border-dashed border-border/70 px-4 py-16 text-center text-sm text-muted-foreground">
            相册中暂无照片。
          </p>
        )}
      </div>
    </GalleryOptionsProvider>
  );
}
