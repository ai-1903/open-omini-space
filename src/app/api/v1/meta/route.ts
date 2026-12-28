import { handleV1 } from "@/lib/api-v1/security";
import { getCommittedSettingValue } from "@/lib/services/settings";
import { siteDomainOf } from "@/lib/site-domain";
import { APP_VERSION } from "@/lib/version";

export async function GET(request: Request) {
  return handleV1(request, "app", async () => {
    const [name, language, url] = await Promise.all([
      getCommittedSettingValue("site.title", "Omini Space"),
      getCommittedSettingValue("site.language", "zh-CN"),
      getCommittedSettingValue("site.url", ""),
    ]);
    return { name, version: APP_VERSION, apiVersion: "v1", language, domain: siteDomainOf(url) };
  });
}
