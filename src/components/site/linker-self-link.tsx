import { CopyButton } from "@/components/ui/copy-button";
import { Card, CardContent } from "@/components/ui/card";

/**
 * 这一块用得到的那几个字段。
 *
 * ⚠️ **刻意不从 `@/lib/linker/service` 引 `SelfLinkInfo`。** 那个模块带
 * `server-only`，装进客户端组件会让构建失败；`import type` 虽然会被编译器擦掉、
 * 今天不会炸，但它是一条**靠调用方守规矩**的边界 —— 任何人把那个 `type` 去掉一次，
 * 换来的是一次构建失败，而报错信息里看不出是这一处。
 *
 * 写成结构类型之后，边界由**类型系统**守着：服务端那一侧（`LinkerApplyPage`）
 * 把 `SelfLinkInfo` 传进来，两边对不上时编译器当场说，而且说的是调用点那个文件。
 * `linker-card.tsx` 的 `LinkerCardData` 是同一条路子。
 */
export type SelfLinkView = {
  name: string;
  url: string;
  description: string;
  slogan: string;
  icon: { light: string; dark: string };
  /** 上面这些拼成的 JSON —— 「复制资料」按钮按的就是它。 */
  json: string;
};

/**
 * 「获取本站链接」那一块。
 *
 * 来申请友链的人，填自己那一份之前先要把**我们**的这一份抄走 —— 所以这一块的内容
 * 不是给人读的，是给人**复制**的。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么复制的是 `json`，不是那几个字段
 * ══════════════════════════════════════════════════════════════════════════
 * 字段在服务端拼成一份 JSON（`SelfLinkInfo.json`），按钮复制的就是它 —— 对方拿去
 * 贴进自己那边的表单，一行就够。分五次复制五个字段是同一件事的五倍工作量，而中途
 * 漏掉一个是很自然的事。
 *
 * ── 复制那一段走现成的 `CopyButton` ──────────────────────────────────────
 * 它已经处理了两件容易漏掉的事：点完有反馈，以及剪贴板 API 在非安全上下文里抛错时
 * **不弹错误**（要复制的东西就摆在上面，手动选也一样）。这里不再自己写一遍。
 *
 * 📌 因此这个文件不是一个客户端组件 —— 复制那段在 `CopyButton` 里，它是 `"use client"`，
 * 会自己成为一个客户端小岛。其余部分照旧在服务端渲染。
 */

export function LinkerSelfLink({ self }: { self: SelfLinkView }) {
  const hasIcon = self.icon.light !== "" || self.icon.dark !== "";

  return (
    <Card className="bg-card/60 backdrop-blur-xs">
      <CardContent className="flex flex-col gap-4 sm:flex-row sm:items-start sm:gap-5">
        {/*
          图标按深浅两档各渲染一张，交给 CSS 的 `dark:` 变体去挑 —— 与
          `site-icon.tsx` 同一个做法。在 JS 里读一遍主题再决定渲染哪张的话，
          首屏要先 hydrate 才知道该显示什么，深色模式下会闪一下浅色的图。
        */}
        {hasIcon ? (
          <div className="flex size-12 shrink-0 items-center justify-center">
            {/*
              ⚠️ 两张都可能为空（站主没配图标）。空的那一张不渲染，否则会得到一个
              指向当前页面的 `<img src="">`，浏览器会再请求一次本页。
            */}
            {self.icon.light ? (
              // eslint-disable-next-line @next/next/no-img-element -- 地址来自设置，可能是任意外站，理由见 site-icon.tsx
              <img
                src={self.icon.light}
                alt=""
                className={
                  self.icon.light === self.icon.dark
                    ? "size-12 object-contain"
                    : "size-12 object-contain dark:hidden"
                }
              />
            ) : null}
            {self.icon.dark && self.icon.dark !== self.icon.light ? (
              // eslint-disable-next-line @next/next/no-img-element -- 同上
              <img
                src={self.icon.dark}
                alt=""
                className="hidden size-12 object-contain dark:block"
              />
            ) : null}
          </div>
        ) : null}

        <div className="min-w-0 flex-1">
          <dl className="flex flex-col gap-2 text-sm">
            <Field label="名称" value={self.name} />
            <Field label="地址" value={self.url} mono />
            {self.description ? (
              <Field label="描述" value={self.description} />
            ) : null}
            {self.slogan ? <Field label="标语" value={self.slogan} /> : null}
          </dl>

          {/*
            `withText` 打开：这是一个主行动，只有一个图标不足以让人放心。
            `label` 补的是「复制的是哪一份」—— 这一页上不止一处可以复制。
          */}
          <CopyButton
            value={self.json}
            label="复制本站友链资料"
            withText
            className="mt-4 border border-border"
          />

          {/*
            ⚠️ `unknownTokens`（站主写错了站点变量的那几个）**刻意不在这里渲染**。

            它是配置错误，只有站主能处置，而这一页的读者是来申请友链的访客 ——
            把「你的站点变量写错了」摆给他看，他既看不懂也无从下手，同时还把站内的
            配置细节漏了出去。要标就在后台那六个输入框旁边标。
          */}
        </div>
      </CardContent>
    </Card>
  );
}

/**
 * 一行「标签 + 值」。
 *
 * 用 `<dt>` / `<dd>` 而不是两个 `<div>`：这一块整体就是一份「名称是……地址是……」
 * 的清单，列表语义对读屏是有意义的。地址那一行回退读写字体 —— 它是要被抄走的，
 * 等宽让 `l` 与 `1`、`O` 与 `0` 分得开。
 */
function Field({
  label,
  value,
  mono = false,
}: {
  label: string;
  value: string;
  mono?: boolean;
}) {
  return (
    <div className="flex flex-col gap-0.5 sm:flex-row sm:gap-3">
      <dt className="shrink-0 text-muted-foreground sm:w-12">{label}</dt>
      <dd className={mono ? "font-mono break-all" : "break-words"}>{value}</dd>
    </div>
  );
}
