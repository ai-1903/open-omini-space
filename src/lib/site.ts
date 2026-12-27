/**
 * 站点在**还没有任何设置之前**的那一份兜底。
 *
 * ⚠️ 它不再是「页面渲染内容的唯一来源」—— 那句话是脚手架时期的自我描述，
 * 早就不成立了。今天真正决定页面长什么样的是设置系统：站点名、标语、
 * 首页 Hero、站长名片、社交链接全都由后台配置驱动，`lib/site-settings.ts`
 * 在读不到时**退回这里**。
 *
 * ── 这个文件还剩下什么 ──────────────────────────────────────────────────
 * 只有一个 `site`，而且**只有一个读取方**（`lib/site-settings.ts` 的兜底）。
 * 另外两个导出都已经删掉，各有一条理由：
 *
 *   · `profile` —— 站长名片的默认值。它已经搬进设置里（「外观 → 首页 Hero →
 *     站长名片」那份 JSONB，见 `lib/settings/profile.ts` 的 `DEFAULT_PROFILE`）。
 *     留着它的后果是**同一件事有两个默认值**：改了设置里那份，而这个常量还挂着
 *     一句别人看不见的自我介绍。它有一段时间确实没人 import 了，那正是该删的信号。
 *   · `stack` —— 首页页脚那段「How this is built」的技术栈清单。那段模块已经删掉，
 *     它就只剩一个「给某一段说明用」的存在理由。技术栈写在仓库自己的 README 里，
 *     首页不需要再替它说一遍。
 *
 *   📌 更早还有一个 `links`（脚手架的三条默认链接：GitHub、Email、RSS），
 *   与 `profile` 同一次搬进了设置里。顺带记一笔：它那条 RSS 指向 `/rss.xml`，
 *   而在很长一段时间里那个地址并不存在。现在真的有了（`app/rss.xml/route.ts`）。
 */
export const site = {
  name: "Omini Space",
  handle: "omini",
  title: "Omini Space — personal space",
  description:
    "A personal corner of the internet — notes, pictures, and the occasional experiment.",
  // ⚠️ 占位，不是「这个站点在哪」。装好之后由初始化向导写成真实地址
  // （`lib/services/setup.ts` 的 `setSiteUrl`），读不到时 `resolveIssuer()`
  // 会退回请求自己的 origin。曾经写的是 5500 —— 正式测试栈的端口。
  url: "http://localhost:3000",
} as const;
