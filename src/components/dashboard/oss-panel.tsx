import {
  OssLicenseExplorer,
  type OssPackageMeta,
} from "@/components/dashboard/oss-license-explorer";
import {
  OSS_PACKAGES,
  ossLicenseSummary,
  ossLicenseUrl,
  ossUnlicensed,
} from "@/lib/legal/oss";

/**
 * 「设置 -> 通用 -> 法律与监管 -> 开放源代码许可说明」。
 *
 * 内容来自本地生成的清单（见 lib/legal/oss.ts），不经激活服务器下发 —— 判据写在
 * 该文件头：清单必须与本站当前版本的依赖严格一致。
 *
 * 取数与投影只在本层完成：把清单收成客户端交互层需要的形状，协议原文只对「不在
 * 公开协议表里」的少数条目带上。筛选、搜索与分批展开在 `OssLicenseExplorer` 里完成。
 *
 * 两个按钮的去处不同：协议是公开协议时跳官方站点（新标签页），否则开弹窗读本地全文。
 * 分岔点是 ossLicenseUrl，见 lib/legal/oss.ts 的白名单。
 */
export function OssPanel() {
  const summary = ossLicenseSummary();
  const unlicensed = ossUnlicensed();

  const packages: OssPackageMeta[] = OSS_PACKAGES.map((item) => {
    const licenseUrl = ossLicenseUrl(item.license);

    return {
      name: item.name,
      version: item.version,
      description: item.description,
      license: item.license,
      homepage: item.homepage,
      licenseUrl,
      /* 公开协议跳官方站点，原文不需要进入页面载荷。 */
      text: licenseUrl === null ? item.text : "",
    };
  });

  return (
    <OssLicenseExplorer
      packages={packages}
      summary={summary}
      stats={{
        total: OSS_PACKAGES.length,
        licenseMissing: unlicensed.length,
        textMissing: OSS_PACKAGES.filter((item) => item.text === "").length,
      }}
    />
  );
}
