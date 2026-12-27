import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { cache } from "react";

import { LinkerApplyPage } from "@/components/site/linker-apply-page";
import { LinkerPage } from "@/components/site/linker-page";
import { LiveTextPage } from "@/components/site/live-text-page";
import { PageRenderer } from "@/components/site/page-renderer";
import { RomanceShelfContent } from "../romance/page";
import { TravelDetailContent } from "../travel/[id]/page";
import { TravelIndexContent } from "../travel/page";
import { getSlotPathValues } from "@/lib/services/site-paths";
import { matchAppPublicPath } from "@/lib/services/public-paths";
import {
  getPublishedPage,
  pageRenderBody,
  type PageDetail,
} from "@/lib/services/pages";
import { seoDescriptionOf, seoTitleOf } from "@/lib/seo";
import { getSiteConfig } from "@/lib/site-settings";
import { matchCustomPath, type PathSlot } from "@/lib/site-paths";

/**
 * 自定义前台地址与独立页面的共享入口。
 *
 * 解析顺序固定：
 *   1. 自定义 App 根地址与子路径；
 *   2. 已配置的功能地址槽位；
 *   3. 已发布独立页面的完整 slug；
 *   4. 都不匹配时 404。
 *
 * 页面的模板、正文与表单渲染交给页面渲染器（pt/renderer）。未发布页面与不存在
 * 的地址表现一致，均为 404，草稿存在性不通过公开读取泄露。
 */

const RENDERERS: Record<string, (props: { path: string }) => React.ReactNode> = {
  "linker.index": () => <LinkerPage />,
  "linker.apply": () => <LinkerApplyPage />,
  "liveText.index": () => <LiveTextPage />,
};

function rendererFor(slot: PathSlot) {
  return RENDERERS[slot.id];
}

type RouteResolution =
  | { kind: "slot"; slot: PathSlot; path: string }
  | { kind: "page"; page: PageDetail }
  | { kind: "app"; app: "travel" | "romance"; rest: string };

const resolveRoute = cache(async (pathname: string): Promise<RouteResolution | null> => {

  /*
    自定义 App 根地址优先于页面 slug。保存根地址时后端已校验其不与页面 slug
    冲突；此处顺序把该约定落成代码。
  */
  const appMatch = await matchAppPublicPath(pathname);
  if (appMatch !== null) {
    return { kind: "app", app: appMatch.app, rest: appMatch.rest };
  }

  const values = await getSlotPathValues();
  const match = matchCustomPath(pathname, values);

  if (match) return { kind: "slot", slot: match.slot, path: match.path };

  /*
    页面的公开地址是根下的整条路径：slug 直接用 `path.join("/")` 精确查找，
    父子页面各占一条完整地址，彼此不吞并。
  */
  const page = await getPublishedPage({ by: { slug: pathname.slice(1) } });

  return page ? { kind: "page", page } : null;
});

export async function generateMetadata(props: {
  params: Promise<{ path: string[] }>;
}): Promise<Metadata> {
  const { path } = await props.params;
  const route = await resolveRoute(`/${path.join("/")}`);

  if (route === null) return {};
  if (route.kind === "app") {
    return {
      title: route.app === "travel" ? "旅闻纪行" : "浪漫绮绘",
    };
  }
  if (route.kind !== "page") return {};

  const config = await getSiteConfig();
  const { page } = route;

  return {
    title: {
      absolute: seoTitleOf({
        seoTitle: page.meta.seoTitle ?? null,
        title: page.title,
        siteTitle: config.title,
      }),
    },
    description: seoDescriptionOf({
      seoDescription: page.meta.seoDescription ?? null,
      excerpt: page.excerpt,
      plainText: page.content,
      fallbackText: config.description,
    }),
  };
}

export default async function CustomPathPage({
  params,
}: {
  params: Promise<{ path: string[] }>;
}) {
  const { path } = await params;

  const route = await resolveRoute(`/${path.join("/")}`);

  if (route === null) notFound();

  if (route.kind === "page") {
    return (
      <PageRenderer
        page={{
          id: route.page.id,
          title: route.page.title,
          subtitle: route.page.subtitle,
          showTitle: route.page.showTitle,
          showSubtitle: route.page.showSubtitle,
          showToc: route.page.showToc,
          immersiveNav: route.page.immersiveNav,
          templateId: route.page.templateId,
          body: pageRenderBody(route.page),
          formData: route.page.formData,
        }}
      />
    );
  }

  if (route.kind === "app") {
    if (route.app === "romance") {
      if (route.rest !== "") notFound();
      return <RomanceShelfContent />;
    }

    if (route.rest === "") return <TravelIndexContent />;

    /* 旅迹详情：rest 只接受单段 uuid；具体形状由详情组件再校验一次。 */
    if (route.rest.startsWith("/") && !route.rest.slice(1).includes("/")) {
      return <TravelDetailContent id={route.rest.slice(1)} />;
    }

    notFound();
  }

  const render = rendererFor(route.slot);

  /*
    槽位存在而渲染器缺失属于代码写漏：新增槽位时忘记注册组件。此时同样 404，
    探针会在合并前拦住该情形。
  */
  if (!render) notFound();

  return render({ path: route.path });
}
