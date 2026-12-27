"use client";

import { PencilIcon, PlusIcon, Trash2Icon } from "lucide-react";
import { useRouter } from "next/navigation";
import * as React from "react";

import { useModal } from "@/components/feedback/modal";
import { useToast } from "@/components/feedback/toast";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  deleteProductAction,
  saveProductAction,
} from "@/lib/actions/identity-console";
import type { ProductSummary } from "@/lib/identity/console/products";

/**
 * 产品列表与它的增删改。
 *
 * ── 两个产品重名没关系，标识不行 ────────────────────────────────────────
 * `name` 是给站长看的，`slug` 会出现在接入方的配置里，所以只有后者要求唯一。
 * 编辑时**不让改 slug** —— 它一旦被别处引用，改名等于把那些引用悄悄指空，
 * 而没有任何东西会报错。
 *
 * ── 本站自身那个产品：删除按钮**不渲染** ────────────────────────────────
 * ⚠️ 但真正的强制在服务端（`deleteProduct` 会抛 `system_locked`）——
 * 「界面不渲染那个按钮」从来不是安全边界。这里不渲染只是不让站长白点一下。
 */
export function IdentityProducts({
  products,
}: {
  products: readonly ProductSummary[];
}) {
  const toast = useToast();
  const modal = useModal();
  /*
    ⚠️ **这一下才是让列表更新的那一步。**

    这些页是动态渲染的，服务端 Action 里那句 `revalidatePath` 是**空操作**
    （见 `lib/actions/identity-console.ts` 的说明）。少了 `router.refresh()`，
    操作会成功、toast 会弹、而**列表一动不动** —— 站长多半会再点一次。
  */
  const router = useRouter();

  async function openEditor(product: ProductSummary | null) {
    const editing = product !== null;

    const result = await modal.open({
      size: "md",
      variant: "form",
      title: editing ? "编辑产品" : "新建产品",
      fields: [
        {
          type: "text",
          name: "name",
          label: "名称",
          defaultValue: product?.name ?? "",
          placeholder: "产品名称",
          required: true,
        },
        /*
          标识只在新建时能填。

          编辑时它是个纯展示的说明而不是输入框 —— 一个「可以改但最好别改」的输入框，
          迟早会有人改，而后果是一批接入方的配置指向一个不存在的产品。
        */
        ...(editing
          ? []
          : ([
              {
                type: "text" as const,
                name: "slug",
                label: "标识",
                placeholder: "产品标识",
                required: true,
                description:
                  "英文小写字母、数字与连字符。会出现在接入方的配置中，创建后不可修改。",
              },
            ])),
        {
          type: "textarea",
          name: "description",
          label: "描述",
          defaultValue: product?.description ?? "",
          rows: 2,
        },
        {
          type: "text",
          name: "logoUrl",
          label: "图标地址",
          defaultValue: product?.logoUrl ?? "",
          placeholder: "留空则不显示图标",
        },
      ],
      primaryLabel: "保存",
    });

    if (result.action !== "primary") return;

    const saved = await saveProductAction({
      id: product?.id,
      slug: result.values?.slug ?? product?.slug ?? "",
      name: result.values?.name ?? "",
      description: result.values?.description ?? "",
      logoUrl: result.values?.logoUrl ?? "",
    });

    if (saved.ok) {
      router.refresh();
      toast.success(editing ? "产品已更新" : "产品已创建");
    } else {
      toast.error(saved.message);
    }
  }

  async function confirmDelete(product: ProductSummary) {
    const confirmed = await modal.confirm({
      variant: "warning",
      title: `删除产品「${product.name}」？`,
      description:
        product.clientCount > 0
          ? `其下还有 ${product.clientCount} 个应用。服务端将拒绝本次删除，需先删除或转移其下应用。`
          : "此产品下没有应用，删除后无法恢复。",
      primaryLabel: "删除",
      onPrimary: async () => {
        const result = await deleteProductAction(product.id);
        if (result.ok) {
          router.refresh();
          toast.success("产品已删除");
          return;
        }
        toast.error(result.message);
        return false;
      },
    });

    /*
      `onPrimary` 里返回 `false` 会**保持弹窗开着**（见 `modal.tsx` 的说明），
      所以失败时站长看到的是那句原因，而不是弹窗一闪而过、只剩一条 toast。
      成功时 `onPrimary` 返回 `undefined`，弹窗自己关。
    */
    void confirmed;
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">
          一个产品是一个命名空间，其下可包含多个应用。
        </p>

        <Button size="sm" onClick={() => void openEditor(null)}>
          <PlusIcon className="size-4" />
          新建产品
        </Button>
      </div>

      {products.length === 0 ? (
        <EmptyState onCreate={() => void openEditor(null)} />
      ) : (
        <div className="bg-card overflow-hidden rounded-xl border border-border/70">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>名称</TableHead>
                <TableHead>标识</TableHead>
                <TableHead className="w-24 text-right">应用</TableHead>
                <TableHead className="w-28">状态</TableHead>
                <TableHead className="w-24 text-right">操作</TableHead>
              </TableRow>
            </TableHeader>

            <TableBody>
              {products.map((product) => (
                <TableRow key={product.id}>
                  <TableCell className="font-medium">
                    <span className="flex items-center gap-2">
                      {product.name}
                      {product.isSystem ? (
                        <Badge variant="secondary">本站自身</Badge>
                      ) : null}
                    </span>
                  </TableCell>

                  <TableCell className="font-mono text-xs text-muted-foreground">
                    {product.slug}
                  </TableCell>

                  <TableCell className="text-right tabular-nums">
                    {product.clientCount}
                  </TableCell>

                  <TableCell>
                    <StatusBadge status={product.status} />
                  </TableCell>

                  <TableCell>
                    <div className="flex justify-end gap-1">
                      <Button
                        variant="ghost"
                        size="sm"
                        aria-label={`编辑 ${product.name}`}
                        onClick={() => void openEditor(product)}
                      >
                        <PencilIcon className="size-4" />
                      </Button>

                      {/*
                        ⚠️ 本站自身那个产品**不渲染删除按钮**。
                        但真正拦住它的是服务端 —— 见 `deleteProduct` 的 `systemLocked`。
                      */}
                      {product.isSystem ? null : (
                        <Button
                          variant="ghost"
                          size="sm"
                          aria-label={`删除 ${product.name}`}
                          onClick={() => void confirmDelete(product)}
                        >
                          <Trash2Icon className="size-4" />
                        </Button>
                      )}
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </div>
  );
}

function EmptyState({ onCreate }: { onCreate: () => void }) {
  return (
    <div className="bg-card rounded-xl border border-dashed border-border/70 p-8 text-center">
      <p className="text-sm text-muted-foreground">
        尚无产品。创建后即可在其下注册应用。
      </p>
      <Button variant="outline" size="sm" className="mt-4" onClick={onCreate}>
        新建产品
      </Button>
    </div>
  );
}

function StatusBadge({ status }: { status: "active" | "archived" }) {
  return status === "active" ? (
    <Badge variant="secondary">启用</Badge>
  ) : (
    <Badge variant="outline">已归档</Badge>
  );
}
