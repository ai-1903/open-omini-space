import type { Metadata } from "next";
import { connection } from "next/server";
import { cache, Suspense } from "react";

import { Hero } from "@/components/hero";
import { PageRenderer } from "@/components/site/page-renderer";
import { HomeModules } from "@/components/site/home-modules";
import { LiveTextWidget } from "@/components/site/live-text-widget";
import { ProfileCard } from "@/components/site/profile-card";
import { Separator } from "@/components/ui/separator";
import { requireInitialized } from "@/lib/auth/require-setup";
import { listPublishedLiveTexts } from "@/lib/live-text/service";
import { getPublishedPage, pageRenderBody } from "@/lib/services/pages";
import { getCommittedSettingValue } from "@/lib/services/settings";
import {
  getHero,
  getHomepageConfig,
  getHomeModules,
  getProfile,
  getSiteConfig,
  getSocial,
} from "@/lib/site-settings";

const getSelectedHomepage = cache(async () => {
  const { mode, pageId } = await getHomepageConfig();
  return mode === "page" && pageId ? getPublishedPage({ by: { id: pageId } }) : null;
});

export async function generateMetadata(): Promise<Metadata> {
  await connection();

  const [config, page] = await Promise.all([getSiteConfig(), getSelectedHomepage()]);
  return {
    title: { absolute: page?.meta.seoTitle?.trim() || config.title },
    description: page?.meta.seoDescription?.trim() || config.description,
  };
}

/**
 * 首页。
 *
 * 经典模式的结构为「首屏海报、站长名片、一言、多功能区」。多功能区的顺序与内容来自
 * 设置 `appearance.homeModules`（后台「外观：首页设计」），未配置时回退到默认顺序
 * （标题、文章列表、相册标题、相册），与改动前的首页一致。
 */
export default async function Home() {
  /*
    `connection()` 显式声明本页面依赖请求时的状态。首页渲染期间要读数据库，而
    构建机不提供数据库；缺了该句，`next build` 会把首页当成可预渲染页并失败。
  */
  await connection();

  // 首次部署时数据库里还没有管理员，先引导用户完成初始化。
  await requireInitialized();

  const page = await getSelectedHomepage();
  if (page) {
    return (
      <PageRenderer
        page={{
          id: page.id,
          title: page.title,
          subtitle: page.subtitle,
          showTitle: page.showTitle,
          showSubtitle: page.showSubtitle,
          showToc: page.showToc,
          immersiveNav: page.immersiveNav,
          templateId: page.templateId,
          body: pageRenderBody(page),
          formData: page.formData,
        }}
      />
    );
  }

  const [
    config,
    hero,
    social,
    profile,
    modules,
    homeLiveText,
    openDetail,
    liveTexts,
  ] = await Promise.all([
    getSiteConfig(),
    getHero(),
    // 首屏海报底部一排社交入口。与页脚、与名片上的「一键应用」读的是同一份清单。
    getSocial(),
    getProfile(),
    // 多功能区的有序模块列表。
    getHomeModules(),
    /*
      `apps.liveText.homeScreen`：首页一言的总开关。关闭时两处都不出现。
    */
    getCommittedSettingValue<boolean>("apps.liveText.homeScreen", true),
    /** 关闭时挂件不可点 —— 与列表卡片同一条判据。 */
    getCommittedSettingValue<boolean>("apps.liveText.openDetail", true),
    listPublishedLiveTexts({ limit: 6 }),
  ]);

  /*
    首页一言。两种摆法共用一份数据与一个组件，差别只在摆放位置，以及外层壳。
  */
  const liveTextWidget = homeLiveText
    ? (variant: "capsule" | "banner") => (
        <LiveTextWidget
          items={liveTexts.items}
          variant={variant}
          openDetail={openDetail}
        />
      )
    : null;

  return (
    <>
      {/*
        Hero 在 <main> 之外：全屏海报形态要铺满视口宽度，而 main 是 max-w-5xl
        居中的。横幅形态自带版心，看上去与原来一致。
      */}
      <Hero
        hero={hero}
        siteName={config.title}
        tagline={config.tagline}
        social={social}
        // 全屏海报形态在社交图标上方显示；横幅形态不显示。
        liveText={liveTextWidget?.("capsule")}
      />

      <main className="mx-auto w-full max-w-5xl px-4 sm:px-6">
        <ProfileCard profile={profile} social={social} />

        {/*
          常规版首页的那一条一言，摆在名片的社交按钮下方。

          只有首屏是横幅形态时才摆：全屏海报时一言已经在上面的海报上，两处都摆会让
          同一句话在一屏里出现两次，而且两个实例各自轮转。
        */}
        {liveTextWidget && hero.form !== "fullscreen" ? (
          <div className="pt-8">{liveTextWidget("banner")}</div>
        ) : null}

        <Separator className="my-14" />

        <Suspense fallback={null}>
          <HomeModules modules={modules} />
        </Suspense>
      </main>
    </>
  );
}
