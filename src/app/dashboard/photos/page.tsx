import { redirect } from "next/navigation";

import { listCollections } from "@/lib/services/media";

/**
 * `/dashboard/photos` 不是一个页面，而是一个入口。
 *
 * 侧边栏那一项本身就指向某个分类的具体地址吗？不 —— 它指向这里。理由是这样一来
 * 侧边栏不需要知道有哪些分类（那是数据），点进来再落到第一个分类上。
 *
 * 优先落到**允许上传**的分类：那是站主最可能想去的地方，而如果第一个恰好是「系统资源」
 * 这种只读的，进来看到的会是一个没有上传入口的页面。
 */
export default async function PhotosIndexPage() {
  const collections = await listCollections();

  const target =
    collections.find((collection) => collection.allowUpload) ?? collections[0];

  if (!target) {
    return (
      <div className="mx-auto w-full max-w-3xl">
        <h1 className="text-2xl font-semibold tracking-tight">照片</h1>
        <p className="mt-2 text-sm text-muted-foreground">尚无媒体分类。</p>
      </div>
    );
  }

  redirect(`/dashboard/photos/${target.slug}`);
}
