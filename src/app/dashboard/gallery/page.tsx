import type { Metadata } from "next";

import { GalleryManager } from "@/components/dashboard/gallery-manager";
import { redirectToLogin, requireEditor } from "@/lib/auth/guard";
import { listPhotos } from "@/lib/services/gallery";

/**
 * 后台的相册。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它是**一级入口**，不在「文件」那一组下面（站主 2026-09-12 定的）
 * ══════════════════════════════════════════════════════════════════════════
 * 两者管的不是一回事：「文件」是站点的**资源库**（照片、以后的附件与 release），
 * 「照片」是**相册** —— 从资源里挑出来、加了标题标签、有自己的瀑布流与灯箱的那一套。
 *
 * 把策展功能塞进资源管理下面，会让「文件」那一组承诺一件它不做的事
 * （它不管「哪几张我挑出来展示」）。
 *
 * ── 这一页与「设置 → 文件 → 媒体管理」分工 ─────────────────────────────
 * 那边管**能传什么**（格式、大小、黑白名单），这边管**挑了哪些、它们是什么**。
 * 上传这件事只发生在选择器里（`MediaGalleryModal` 自带），所以这个页面
 * **一个文件输入框都没有** —— 多一个上传入口就多一处格式与大小校验要跟上，
 * 而那一套现在只有「媒体管理」一个住处。
 */
export const metadata: Metadata = { title: "照片" };

export default async function GalleryPage() {
  const auth = await requireEditor();
  if (!auth.ok) redirectToLogin();

  const photos = await listPhotos();

  return (
    <div className="mx-auto w-full max-w-5xl space-y-6">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">照片</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          相册中的照片。前台首页显示其中最新的 7 张；
          <span className="font-mono">/gallery</span> 显示全部。
        </p>
      </header>

      <GalleryManager photos={photos} />
    </div>
  );
}
