import { CloudIcon } from "lucide-react";
import type { Metadata } from "next";

import { AppAbout } from "@/components/cloud/app-about";
import { APP_NAMES } from "@/lib/apps";
import { PROJECT_NAME } from "@/lib/brand";
import { APP_VERSION } from "@/lib/version";

export const metadata: Metadata = { title: `关于 · ${APP_NAMES.cloud}` };

/** 云集成的关于页。通用组件只接收图标、应用名、版本号与版权信息。 */
export default function CloudAboutPage() {
  const year = new Date().getFullYear();

  return (
    <div className="mx-auto w-full max-w-3xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">关于</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          应用信息与版本号。
        </p>
      </div>

      <AppAbout
        icon={<CloudIcon className="size-8" />}
        name={APP_NAMES.cloud}
        version={`版本 ${APP_VERSION}`}
        copyright={`© ${year} ${PROJECT_NAME}`}
      />
    </div>
  );
}
