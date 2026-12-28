import { InfoGroup, InfoRow } from "@/components/dashboard/info-list";
import { APP_VERSION } from "@/lib/version";

/** 社区版「通用 / 激活」静态展示面板，不含任何激活密钥或远端校验逻辑。 */
export function ActivationPanel() {
  return (
    <div className="space-y-6">
      <InfoGroup title="激活状态">
        <InfoRow label="状态">
          <span className="inline-flex flex-wrap items-center gap-2">
            <span className="text-sm">无需激活</span>
            <span
              className="relative inline-flex h-5 shrink-0 items-center rounded-full border px-2 text-xs font-medium whitespace-nowrap"
              style={{
                borderColor: "var(--edition-community-fg)",
                color: "var(--edition-community-fg)",
              }}
            >
              社区版
            </span>
          </span>
        </InfoRow>

        <InfoRow label="软件版本" mono>
          {`${APP_VERSION}-community`}
        </InfoRow>
      </InfoGroup>

      <p className="text-sm leading-relaxed text-muted-foreground">
        Omini Space Community 为源码公开的社区版本，无需产品激活密钥，也不连接商业激活服务器。
      </p>
    </div>
  );
}
