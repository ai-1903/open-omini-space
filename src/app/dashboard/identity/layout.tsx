import { IdentityBetaBanner } from "@/components/dashboard/identity-beta-banner";
import { MobileHierarchyChrome } from "@/components/dashboard/mobile-hierarchy-chrome";

/**
 * 统一身份中心这一层的壳。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它只做一件事：把那条测试功能提示摆在**每一页**顶部
 * ══════════════════════════════════════════════════════════════════════════
 * 站主 2026-09-13：「在后台将所有（包括 OOBE）统一身份中心的页面，添加一个页内的
 * Banner：『统一身份中心为测试功能，请谨慎开启。』」
 *
 * ── 为什么建在 layout 上，而不是十七个页面各加一次 ──────────────────────
 * 这一层下面已经有十几个页面，以后还会加。逐页添加意味着「新页面默认没有提示」，
 * 而那是**错的那一侧** —— 一个测试功能的新页面漏了那条提示，看起来就像它已经稳定。
 * 放在这里默认是「全都有」，将来某页确实不该有，再单独豁免。
 *
 * ⚠️ **判定不在这里。** 这一层只是挂载点，读设置与「该不该显示」在
 * `isIdentityBetaBannerEnabled()`（`lib/identity/beta.ts`）里，OOBE 那一步问的是
 * 同一个函数 —— 一份判定，两处消费。见 `components/dashboard/identity-beta-banner.tsx`。
 *
 * ── ⚠️ 宽度**只加在提示条自己身上**，不要套住 `children` ────────────────
 * 这一层下面的页面各有各的版心：多数是 `max-w-3xl`，四个表格页（授权记录、
 * 审计日志、会话与设备、应用管理）是 `max-w-4xl` / `max-w-5xl`。
 *
 * 所以外面那一层**不能**带 `max-w-*` —— `max-width` 是会被子元素继承生效的，
 * 一个 `max-w-3xl` 的父元素会把里面写着 `max-w-5xl` 的表格页**夹窄**，
 * 而那种故障看起来像「表格页自己缩了」，不像布局层干的。
 *
 * 取多数派的 `max-w-3xl` 是为了让提示条与**多数**页面左右对齐；那几个宽表格页上方，
 * 提示条会比表格窄一段。要改成别的宽度，就改下面那一行 —— 唯一的一处。
 */
export default function IdentityLayout({
  children,
}: LayoutProps<"/dashboard/identity">) {
  return (
    <MobileHierarchyChrome scope="identity">
      <div className="space-y-8">
        <div className="mx-auto w-full max-w-3xl">
          <IdentityBetaBanner />
        </div>

        {children}
      </div>
    </MobileHierarchyChrome>
  );
}
