import type { ReactNode } from "react";

import { Reveal } from "@/components/reveal";
import { LinkerApplyForm } from "@/components/site/linker-apply-form";
import { LinkerSelfLink } from "@/components/site/linker-self-link";
import {
  getApplyNotice,
  getSelfLink,
  linkerPageHref,
} from "@/lib/linker/service";

/**
 * 友链申请页。
 *
 * 与展示页一致，本文件是一个组件：地址、标题与副标题由页面记录与渲染器负责；
 * 本文件不 import 路由相关模块，也不渲染页面级 `<h1>`。
 *
 * 顺序：
 *   1. 申请须知（`getApplyNotice()`）
 *   2. 申请规范列表（`rulesSlot`，由渲染器按模板的表单声明渲染）
 *   3. 「获取本站链接」：填写自身资料前，先取走本站的一份
 *   4. 表单
 *
 * 第 3 步排在表单前是有意的：来申请的人第一件动作是复制本站资料，填写自身资料
 * 排在后面。放在表单下方会让读者先滚过全部表单才能找到。
 *
 * `rulesSlot` 为 `null` 或未传时该节不渲染（模板声明 `empty: hidden`，空值由
 * 渲染器挡掉）。本节内容与顺序来自页面记录，本文件不读规范数据。
 */
export async function LinkerApplyPage({
  rulesSlot,
}: {
  rulesSlot?: ReactNode;
}) {
  const [notice, self, indexHref] = await Promise.all([
    getApplyNotice(),
    getSelfLink(),
    linkerPageHref("linker.index"),
  ]);

  return (
    <div className="flex flex-col gap-10">
      {/*
        须知是站主在后台写的一段文案，`getApplyNotice()` 已经在**服务端**把里面的
        站点变量展开过，交到这里的是一段纯文本。作为文本节点交给 React 会被自动
        转义，所以这里没有 XSS 面，也不需要任何转义处理。
      */}
      {notice ? (
        <Reveal>
          <p className="text-sm leading-relaxed text-muted-foreground sm:text-base">
            {notice}
          </p>
        </Reveal>
      ) : null}

      {rulesSlot}

      <Reveal>
        <section>
          <h2 className="mb-3 text-sm font-medium">本站资料</h2>
          <LinkerSelfLink self={self} />
        </section>
      </Reveal>

      <Reveal>
        <section>
          <h2 className="mb-5 text-sm font-medium">你的站点</h2>
          <LinkerApplyForm indexHref={indexHref} />
        </section>
      </Reveal>
    </div>
  );
}
