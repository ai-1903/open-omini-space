import { OutboundAnchor } from "@/components/site/outbound-anchor";
import { findArticleLicense, type ArticleLicense as LicenseValue } from "@/lib/license";

/**
 * 正文底部那份版权声明。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它是**服务端**组件，而且不认识任何一份具体的协议
 * ══════════════════════════════════════════════════════════════════════════
 * 名字、说明与官方地址全部来自 `lib/license.ts` 那份纯数据 —— 这里只有排版。所以将来
 * 加一种协议是**改那张表**，不是改这个文件。
 *
 * ⚠️ 它此前是内联在文章详情页里的十几行，而且**只写得出一份协议**（CC BY-NC-SA 4.0，
 * 中英文案写死）。那一处现在抽出来了：声明块在页面上只该有一个出处，否则「改了协议名
 * 但漏改某处」这种事迟早发生 —— 而它不会报错，只会让同一篇文章的两处说法不一致。
 *
 * 📌 `"none"` 与认不出的取值都渲染成 `null`。认不出的回退到**不显示**而不是显示一句
 * 「未知许可」：后者看起来像功能坏了，而前者是「这条数据不该有声明」。
 */
export function ArticleLicense({ value }: { value: LicenseValue }) {
  const license = findArticleLicense(value);

  if (!license || license.value === "none") return null;

  return (
    <footer className="mt-12 rounded-xl bg-muted/40 px-5 py-4 text-xs leading-relaxed text-muted-foreground">
      <p className="font-medium text-foreground">
        {license.url === "" ? (
          license.label
        ) : (
          /*
            官方地址是**外部**链接，所以是 `<a>` 而不是 `SiteLink`（那个走站内路由）。
            `rel` 里那两个值是惯例要求：`noreferrer` 顺带断掉 referrer。
          */
          <OutboundAnchor
            href={license.url}
            className="underline-offset-4 hover:underline"
          >
            {license.label}
          </OutboundAnchor>
        )}
      </p>

      <p className="mt-1">本文采用此许可协议。{license.summary}</p>
    </footer>
  );
}
