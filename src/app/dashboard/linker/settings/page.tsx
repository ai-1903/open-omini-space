import type { Metadata } from "next";

import { LinkerSettingsPanel } from "@/components/dashboard/linker-settings-panel";
import { listDomainRules } from "@/lib/linker/service";

export const metadata: Metadata = { title: "自定义设置 · Linker" };

/**
 * Linker 的「自定义设置」。
 *
 * 0.40 起友链页与申请页由页面记录承载，两个地址改在「页面」里管理；本页只保留
 * Linker 的域名规则。「申请须知」与「获取本站链接」六项仍在「设置」的「App」
 * 分节中，与别的内容型设置放在一起（该处有现成的编辑器与保存栏，此处再抄一套
 * 无意义）。
 *
 * 两套设置放在两个位置，判据是使用对象：本页的规则只影响申请能否进入；设置页的
 * 几项是写给别人看的话。站主改文案时去「设置」，改规则时来本页。
 */
export default async function LinkerSettingsPage() {
  const rules = await listDomainRules();

  return (
    <div className="mx-auto w-full max-w-3xl space-y-6">
      <div>
        <h1 className="text-xl font-medium">自定义设置</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          管理 Linker 的域名规则。页面地址在「页面」中管理；申请须知与站点信息在「设置 → App → Linker」中配置。
        </p>
      </div>

      <LinkerSettingsPanel rules={rules} />
    </div>
  );
}
