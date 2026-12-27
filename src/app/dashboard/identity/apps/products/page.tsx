import type { Metadata } from "next";

import { IdentityProducts } from "@/components/dashboard/identity-products";
import { redirectToLogin, requireEditor } from "@/lib/auth/guard";
import { IDENTITY_NAME } from "@/lib/brand";
import { listProducts } from "@/lib/identity/console/products";

/**
 * 产品管理。
 *
 * 服务端把列表读好递给客户端组件 —— 那一层只管交互（弹窗、toast），不碰数据。
 * 与 `categories` / `comments` 那几页同一个分法。
 */

export const metadata: Metadata = { title: `产品管理 · ${IDENTITY_NAME}` };

export default async function IdentityProductsPage() {
  const auth = await requireEditor();
  if (!auth.ok) redirectToLogin();

  const products = await listProducts();

  return (
    <div className="mx-auto w-full max-w-3xl space-y-8">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">产品管理</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          一个产品是一个命名空间，其下可包含多个应用。
        </p>
      </header>

      <IdentityProducts products={products} />
    </div>
  );
}
