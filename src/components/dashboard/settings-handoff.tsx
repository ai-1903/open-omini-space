import { ArrowUpRightIcon } from "lucide-react";
import Link from "next/link";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  descriptorsForSection,
  getGroup,
  getSection,
  type SettingGroupId,
} from "@/lib/settings/registry";

/**
 * 「这一页在设置里」—— 指向设置页的交接页。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它解决的是什么问题
 * ══════════════════════════════════════════════════════════════════════════
 * 身份中心控制台与设置系统各有一条侧边栏，而「基础文本」「外观设计」这两组字段
 * 两边的导航里**都有一格**（站主 2026-09-12 指出）。两个入口本身没错 ——
 * 站在身份中心里的人不该被要求先去设置里找 —— 错的是**两个入口各自长了一张表单**：
 * 改了一处忘了另一处，不会有任何提示。
 *
 * 所以这一页不删、也不放第二份表单，只留一个明确的指路。**表单只有一份**，
 * 在设置里；这一页负责说清它去哪了，以及那边有哪些字段。
 *
 * ── 字段清单为什么是算出来的 ────────────────────────────────────────────
 * 从注册表读 `descriptorsForSection()`，而不是把「显示名 / 图标 / 描述…」抄一遍。
 * 抄一遍的话，冰糖在设置里加一个字段，这一页会安静地少一个 —— 而它的用途恰恰是
 * 「告诉站长那边有什么」，少一个就等于说了假话。
 *
 * ── ⚠️ 它不渲染任何设置**值** ──────────────────────────────────────────
 * 只读描述符（label / description），不碰 `listSettings()`。设置值里可能有
 * 只写控件（密钥），而它们的值一旦进了 RSC 载荷就等于泄露 —— 见
 * `settings/[group]/[section]/page.tsx` 里那段「只写控件的值必须提前抹掉」。
 * 这里不读值，就不存在那道题。
 */
export function SettingsHandoff({
  group,
  section,
}: {
  group: SettingGroupId;
  section: string;
}) {
  const groupMeta = getGroup(group);
  const sectionMeta = getSection(group, section);

  /*
    这里**故意抛异常**，不 `return null`。

    两个调用点写的都是字面量，所以走到这一步只可能是「section 名字打错了」——
    一个编程错误，不是用户输错了地址。渲染成空白的话，症状是「这一页什么都没了」，
    而根因在另一个文件里；抛出会把文件名和那个错的名字一起说出来。

    （对比：`settings/[group]/[section]/page.tsx` 那里该用 `notFound()` ——
    那边的 id 来自 URL，是用户输入。）
  */
  if (!groupMeta || !sectionMeta) {
    throw new Error(
      `SettingsHandoff：设置注册表里没有 "${group}/${section}" 这一节。` +
        `可用的是 ${group} 组下的 SECTIONS。`,
    );
  }

  const descriptors = descriptorsForSection(group, section);

  return (
    <div className="mx-auto w-full max-w-3xl space-y-8">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">
          {sectionMeta.label}
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          {sectionMeta.description}
        </p>
      </header>

      <Card>
        <CardHeader>
          <CardTitle>
            在「{groupMeta.label} › {sectionMeta.label}」中填写
          </CardTitle>
          <CardDescription>
            本页仅提供入口，设置字段在对应分组中填写。
          </CardDescription>
        </CardHeader>

        <CardContent className="space-y-4">
          {descriptors.length > 0 ? (
            <div className="space-y-2">
              <p className="text-xs text-muted-foreground">
                对应分组包含 {descriptors.length} 项：
              </p>

              <ul className="flex flex-wrap gap-1.5">
                {descriptors.map((descriptor) => (
                  <li key={descriptor.key}>
                    <Badge variant="outline">{descriptor.label}</Badge>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          <Button
            variant="outline"
            size="sm"
            nativeButton={false}
            render={
              <Link
                href={`/dashboard/settings/${groupMeta.id}/${sectionMeta.id}`}
              />
            }
          >
            打开设置
            <ArrowUpRightIcon data-icon="inline-end" />
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}
