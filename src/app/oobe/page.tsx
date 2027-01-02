import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { connection } from "next/server";

import { Markdown } from "@/components/markdown";
import { OobeWizard, type OobeWizardData } from "@/components/setup/oobe-wizard";
import { requireEditor } from "@/lib/auth/guard";
import { DEFAULT_BRAND_PRESET } from "@/lib/settings/theme";
import { getDescriptor } from "@/lib/settings/registry";
import { isIdentityBetaBannerEnabled } from "@/lib/identity/beta";
import { isSystemKeyConfigured } from "@/lib/identity/system-key";
import { getLegalDocuments } from "@/lib/legal/documents";
import { getCommittedSettingValue } from "@/lib/services/settings";
import { getOobeProgress } from "@/lib/services/oobe";
import { checkDatabase, detectSiteOrigin, isInitialized } from "@/lib/services/setup";
import { hasAdmin } from "@/lib/services/users";
import { noindexRobots } from "@/lib/seo/indexable";

export const metadata: Metadata = {
  title: "初始化",
  // 初始化页不该被搜索引擎收录。
  robots: noindexRobots(),
};

/*
  首次运行向导。

  ══════════════════════════════════════════════════════════════════════════
  两道门，顺序不能反
  ══════════════════════════════════════════════════════════════════════════

  1. **已经初始化完** → 跳回首页。否则任何人访问 /oobe 都能看到一个
     「创建管理员」表单。真正的把关在各 action 里，这里的跳转只是别让用户
     看到一个必然失败的表单。

  2. ⚠️ **已经建出管理员、但还没走完** → 必须有后台会话才能继续。

     这一条是 2026-09-13 拆 13 步时新加的，而且**必须有**：
     「创建管理员」在第 10 步，而 `system.initialized` 要到第 13 步才写 ——
     中间那三步 `/oobe` 仍是可达的。没有这一道的话，一个匿名访客可以直接
     打开 /oobe，跳过前面全部步骤，落在第 12/13 步上。

     那三步的 action 自己会拒（它们走 `requireEditor()`），所以**数据是安全的** ——
     但不摆出一个按下去必然失败的表单，是这一页自己的责任。

  这一页**不能**像页头页脚那样降级到默认值：它存在的意义就是查数据库状态。
  数据库读不到时它应该报错，而不是摆出一个永远建不成的表单。所以这里声明为
  动态渲染，让 `next build` 不要尝试在构建期预渲染它 —— 构建机上通常没有数据库。
*/
export default async function OobePage() {
  await connection();

  if (await isInitialized()) {
    redirect("/");
  }

  if (await hasAdmin()) {
    const auth = await requireEditor();
    if (!auth.ok) redirect("/");
  }

  const [
    progress,
    detectedOrigin,
    siteUrl,
    timeZone,
    siteTitle,
    siteDescription,
    indexable,
    themeMode,
    brandLight,
    brandDark,
    brandLinked,
    icons,
    database,
    identityBeta,
    legal,
  ] = await Promise.all([
    getOobeProgress(),
    detectSiteOrigin(),
    getCommittedSettingValue<string>("site.url", ""),
    getCommittedSettingValue<string>("site.timezone", ""),
    getCommittedSettingValue<string>("site.title", ""),
    getCommittedSettingValue<string>("site.description", ""),
    getCommittedSettingValue<boolean>("seo.indexable", true),
    getCommittedSettingValue<string>("appearance.themeMode", "system"),
    getCommittedSettingValue<string>("appearance.brandLight", DEFAULT_BRAND_PRESET.light),
    getCommittedSettingValue<string>("appearance.brandDark", DEFAULT_BRAND_PRESET.dark),
    getCommittedSettingValue<boolean>("appearance.brandLinked", false),
    getCommittedSettingValue<unknown>("site.icons", {}),
    checkDatabase(),
    /*
      ⚠️ 第 9 步那条「测试功能」提示要不要显示，**在这里算好**。
      向导是客户端组件，读设置的函数挂着 `server-only` —— 它自己读不了。
      判定与后台那一层共用 `isIdentityBetaBannerEnabled()`，只有一份。
    */
    isIdentityBetaBannerEnabled(),
    getLegalDocuments(),
  ]);

  const data: OobeWizardData = {
    progress,
    detectedOrigin,
    /*
      ⚠️ 出厂设置（`pnpm db:seed`）**会写 `site.url`** —— 写的是注册表那个默认值。
      直接用它的话，第 4 步会预填一个不是这个站点的地址，而用户多半不会注意到。

      首次运行时那个值**不代表任何东西**：它是种子脚本照注册表填的，不是谁选的。
      所以与默认值相同就当作「没设过」，改用探测出来的访问地址。

      ⚠️ 与默认值比较，而不是「非空就当作设过」—— 后者正是这个 bug。
      默认值从注册表拿（`getDescriptor`），不在这里再写一个字面量。
    */
    siteUrl: siteUrl === SITE_URL_DEFAULT ? detectedOrigin : siteUrl,
    timeZone,
    siteTitle,
    siteDescription,
    indexable,
    // 认不出的值退回「跟随系统」，与后台那一条同一条判据。
    themeMode:
      themeMode === "light" || themeMode === "dark" ? themeMode : "system",
    brandLight,
    brandDark,
    brandLinked,
    icons,
    databaseReachable: database.ok,
    hasSystemKey: isSystemKeyConfigured(),
    identityBeta,
  };

  /*
    ⚠️ 第 9 步启用主站时要 provision 本站自身的客户端三件套，那需要**站点名**。
    而站点名是第 12 步才填的 —— 所以这里给一个兜底：站点地址的主机名。
    它只是一个 name 字段（不参与任何校验），站长在第 12 步或后台都能改。
  */
  const fallbackSiteName =
    siteTitle.trim() || hostOf(siteUrl) || hostOf(detectedOrigin) || "本站点";

  /*
    许可正文在服务端渲染成节点再交给向导。

    向导是客户端组件，而读取层（lib/legal/documents.ts）带 server-only，自己读
    不了；把正文当字符串传下去、在客户端 import 渲染器，则会把 Markdown 整套
    拽进 OOBE 的客户端 chunk。直接传节点，两头都不必。

    取不到正文（连不上激活服务器、或者该份还没写）时传 undefined，由该步骤自己
    显示重试 —— 与后台法律页同一条口径。

    内测许可协议只有内测版表会用到，而正式版的文稿清单里没有该标识，
    所以下面取不到是正常的，不是失败。
  */
  const documentOf = (id: "license" | "nda") =>
    legal.cache?.documents.find((item) => item.id === id);

  const licenseBody = documentOf("license")?.body.trim();
  const ndaBody = documentOf("nda")?.body.trim();

  return (
    <OobeWizard
      data={data}
      fallbackSiteName={fallbackSiteName}
      documents={{
        license: licenseBody ? <Markdown content={licenseBody} /> : undefined,
        nda: ndaBody ? <Markdown content={ndaBody} /> : undefined,
      }}
      /*
        版本标识与正文取自同一次取数，所以「看到的版本」与「回执里报的版本」
        必然一致。内测许可协议的回执要报版本标识，用户许可证眼下不需要，一并
        传着，将来用户许可证要回执时不必再动本层。
      */
      revisions={{
        license: documentOf("license")?.revision,
        nda: documentOf("nda")?.revision,
      }}
    />
  );
}

/** 注册表里 `site.url` 的默认值 —— 与它相同就当作「没设过」。 */
const SITE_URL_DEFAULT = String(getDescriptor("site.url")?.default ?? "");

/** 从地址里取主机名。取不到返回空串（调用方还有下一层兜底）。 */
function hostOf(url: string): string {
  if (url.trim().length === 0) return "";
  try {
    return new URL(url).host;
  } catch {
    return "";
  }
}
