import type { Metadata } from "next";

import { IdentityClients } from "@/components/dashboard/identity-clients";
import { redirectToLogin, requireEditor } from "@/lib/auth/guard";
import { IDENTITY_NAME } from "@/lib/brand";
import { listClients } from "@/lib/identity/console/clients";
import { listProducts } from "@/lib/identity/console/products";
import { listScopes } from "@/lib/identity/scopes";

/**
 * 应用管理。
 *
 * ⚠️ `listScopes()` **必须在服务端读**：`lib/identity/scopes.ts` 带 `server-only`，
 * 客户端组件不能 import 它（那里只有 `import type` 是安全的，类型会被编译掉）。
 * 所以 scope 表由这一页读好、当普通数据递下去 —— 这也是它要做成 `readonly` 纯数据
 * 的原因之一。
 */

export const metadata: Metadata = { title: `应用管理 · ${IDENTITY_NAME}` };

export default async function IdentityClientsPage() {
  const auth = await requireEditor();
  if (!auth.ok) redirectToLogin();

  const [clients, products] = await Promise.all([
    listClients(),
    listProducts(),
  ]);

  return (
    <div className="mx-auto w-full max-w-4xl space-y-8">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">应用管理</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          接入{IDENTITY_NAME}的应用。每个应用需填写 App ID、白名单域与回调地址。
        </p>
      </header>

      <IdentityClients
        clients={clients}
        products={products.map((product) => ({
          id: product.id,
          name: product.name,
        }))}
        scopes={listScopes()}
      />
    </div>
  );
}
