import { HeroEditor } from "@/components/dashboard/hero-editor";
import { HeroPanelClient } from "@/components/dashboard/hero-panel-client";
import { HomeModulesEditor } from "@/components/dashboard/home-modules-editor";
import { ProfileEditor } from "@/components/dashboard/profile-editor";
import type { SiteSetting } from "@/lib/db/schema";
import { listHomepageEligiblePages } from "@/lib/services/homepage";
import type { UploadHints } from "@/lib/services/media-policy";
import { getSiteConfig, getSocial } from "@/lib/site-settings";
import { serverTimeZone } from "@/lib/time";
import { parseHomepage } from "@/lib/validation/homepage";

/**
 * 「外观：首页设计」。
 *
 * 顶部新增「首页模式」（经典模式 / 选择页面），其下为「首页屏幕（Hero）」、「站长名片」
 * 与「多功能区」（选择页面模式下仅隐藏多功能区，保留 Hero 与名片作为站点默认配置）。
 */
export async function HeroPanel({
  settings,
  hints,
}: {
  settings: readonly SiteSetting[];
  hints: UploadHints | null;
}) {
  const [config, social, eligiblePages] = await Promise.all([
    getSiteConfig(),
    getSocial(),
    listHomepageEligiblePages(),
  ]);

  const raw = (key: string) =>
    settings.find((setting) => setting.key === key)?.value;

  const initialHomepage = parseHomepage(raw("appearance.homepage"));

  return (
    <HeroPanelClient
      initialConfig={initialHomepage}
      eligiblePages={eligiblePages}
      heroSlot={
        <HeroEditor
          value={raw("appearance.hero")}
          siteName={config.title}
          tagline={config.tagline}
          social={social}
          imageHint={hints?.heroImage ?? null}
          videoHint={hints?.heroVideo ?? null}
        />
      }
      profileSlot={
        <ProfileEditor
          value={raw("appearance.profile")}
          social={social}
          serverZone={serverTimeZone()}
        />
      }
      homeModulesSlot={
        <HomeModulesEditor value={raw("appearance.homeModules")} />
      }
    />
  );
}
