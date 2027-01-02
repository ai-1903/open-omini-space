"use client";

import {
  CircleAlertIcon,
  PencilIcon,
  PlugZapIcon,
  PlusIcon,
  PowerIcon,
} from "lucide-react";
import { useRouter } from "next/navigation";
import * as React from "react";

import type { ModalField } from "@/components/feedback/modal";
import { useModal } from "@/components/feedback/modal";
import { useToast } from "@/components/feedback/toast";
import { Button } from "@/components/ui/button";
import {
  countPhotosInBackendAction,
  createStorageBackendAction,
  setStorageBackendEnabledAction,
  testStorageBackendAction,
  updateStorageBackendAction,
} from "@/lib/actions/storage-backends";
import type { StorageBackendRow } from "@/lib/services/storage-backends";
import { isUsablePathPrefix } from "@/lib/validation/storage-backends";

/**
 * 存储目标的列表与增改。
 *
 * 本面板为列表而非表单，原因是每一行都是一个独立的存储目标，可以增、可以改、
 * 可以停用。见 `docs/air-data.md` 第 4.2.1 节。
 *
 * 三条来自服务端的硬形状：
 *
 * 1. 凭据不回传。`StorageBackendRow` 只有 `hasSecret`。表单里的密钥框永远为空，
 *    留空表示保留原密文 —— 若按「回填原值再提交」实现，每次保存都会把密文当作新
 *    密钥再封一层，而该错误要到联调才暴露。
 *
 * 2. 无删除入口。停用是唯一的「拿走」。删掉一个仍有对象的行，其中对象就此失联。
 *
 * 3. 校验只在服务端。本面板不实现任何一条规则，只把返回的字段错误显示出来，
 *    并带着原值重新打开表单。
 */
export function StorageTargetsPanel({
  rows,
  fallbackNotice,
}: {
  rows: StorageBackendRow[];
  fallbackNotice: string;
}) {
  const modal = useModal();
  const toast = useToast();
  const router = useRouter();

  /** 正在等待服务端回答的行。停用整行按钮，避免同一行被连点两次。 */
  const [busyId, setBusyId] = React.useState<string | null>(null);
  const [creating, setCreating] = React.useState(false);

  const formFields = React.useCallback(
    (existing: StorageBackendRow | null): ModalField[] => [
      {
        type: "text",
        name: "label",
        label: "名称",
        placeholder: "主站 R2",
        required: true,
        description: "用于在列表中辨认该项。",
        defaultValue: existing?.label ?? "",
      },
      {
        type: "text",
        name: "endpoint",
        label: "服务地址",
        placeholder: "https://<账号 ID>.r2.cloudflarestorage.com",
        required: true,
        description: "以 http:// 或 https:// 开头。",
        defaultValue: existing?.endpoint ?? "",
      },
      {
        type: "text",
        name: "bucket",
        label: "存储桶名称",
        required: true,
        defaultValue: existing?.bucket ?? "",
      },
      {
        type: "text",
        name: "region",
        label: "区域",
        placeholder: "auto",
        description: "Cloudflare R2 为 auto。腾讯云 COS 等服务需要填写真实区域。",
        defaultValue: existing?.region ?? "",
      },
      {
        type: "text",
        name: "accessKeyId",
        label: "Access Key ID",
        required: true,
        defaultValue: existing?.accessKeyId ?? "",
      },
      {
        type: "secret",
        name: "secretAccessKey",
        label: "访问密钥",
        required: existing === null,
        stored: existing?.hasSecret ?? false,
        description:
          existing === null
            ? "保存之后不再显示。"
            : "留空表示不修改已保存的密钥。",
      },
      {
        type: "text",
        name: "pathPrefix",
        label: "路径前缀",
        placeholder: "ABC/123",
        description:
          "留空表示桶根目录。首尾的斜杠写与不写等价，填 ABC/123 与 /ABC/123/ 结果相同。",
        defaultValue: existing?.pathPrefix ?? "",
        /*
          即时反馈。规则与服务端同一份（`isUsablePathPrefix`），不另写一遍 ——
          两处各写一份的话，界面上说没问题而保存被拒，读起来像服务端坏了。
        */
        validate: (value) =>
          isUsablePathPrefix(value) ? null : "输入值存在错误。",
      },
      {
        type: "text",
        name: "cdnUrl",
        label: "CDN 地址",
        placeholder: "https://cdn.example.com",
        description:
          "可选。填写后，媒体与文件的公开直链改用该基址拼接桶内路径，不再暴露服务地址；留空表示直接使用服务地址。",
        defaultValue: existing?.cdnUrl ?? "",
      },
      {
        type: "select",
        name: "access",
        label: "访问形态",
        defaultValue: existing?.access ?? "private",
        description:
          "私有读写只经本站的两个读地址取用。公有读私有写允许任何人凭地址直接取用。",
        options: [
          { value: "private", label: "私有读写" },
          { value: "public-read", label: "公有读私有写" },
        ],
      },
    ],
    [],
  );

  /**
   * 打开表单并提交。
   *
   * `prefill` 用于失败之后带着原值重开：服务端是校验的唯一权威，本面板不做即时校验，
   * 因此首次提交可能是失败的，而让站主从头再填一遍不可接受。
   */
  const openForm = React.useCallback(
    async (
      existing: StorageBackendRow | null,
      prefill?: Record<string, string>,
    ) => {
      const fields = formFields(existing).map((field) => {
        const value = prefill?.[field.name];
        if (value === undefined) return field;
        // 密钥框不接受回填：原值不在客户端，而留空的含义由服务端解释。
        if (field.type === "secret") return field;
        return { ...field, defaultValue: value };
      });

      const result = await modal.open({
        variant: "form",
        size: "lg",
        title: existing === null ? "添加存储目标" : "编辑存储目标",
        description:
          existing === null
            ? "新添加的目标排在列表末尾，次序靠后的目标最后才被问到。"
            : undefined,
        fields,
        primaryLabel: "保存",
      });

      if (result.action !== "primary" || !result.values) return;

      const values = result.values;

      if (existing === null) {
        setCreating(true);
      } else {
        setBusyId(existing.id);
      }

      try {
        let confirmPublicRead = false;

        /*
          把一个仍有相册照片的目标改成公有读，是本层唯一能把已经受保护的照片变成
          公开的路径，而症状是「相册中的图忽然可被任何人直接引用」—— 签发机制无
          任何异常。所以先问一次张数，再让站主确认一次。

          服务端不依赖本步：标记为假时 `updateStorageBackend` 会再查一遍。
        */
        if (
          existing !== null &&
          values.access === "public-read" &&
          existing.access !== "public-read"
        ) {
          const counted = await countPhotosInBackendAction(existing.id);

          if (counted.ok && counted.data.count > 0) {
            const confirmed = await modal.confirm({
              size: "md",
              variant: "warning",
              title: "改为公有读？",
              description: `该存储目标中有 ${counted.data.count} 张相册照片，改为公有读之后可被任何人直接引用。`,
              primaryLabel: "确认改为公有读",
            });

            if (!confirmed) return;

            confirmPublicRead = true;
          }
        }

        const input = {
          label: values.label ?? "",
          endpoint: values.endpoint ?? "",
          bucket: values.bucket ?? "",
          region: values.region ?? "",
          accessKeyId: values.accessKeyId ?? "",
          secretAccessKey: values.secretAccessKey ?? "",
          pathPrefix: values.pathPrefix ?? "",
          cdnUrl: values.cdnUrl ?? "",
          access: (values.access === "public-read"
            ? "public-read"
            : "private") as "private" | "public-read",
          enabled: existing?.enabled ?? true,
        };

        const result2 =
          existing === null
            ? await createStorageBackendAction(input)
            : await updateStorageBackendAction(existing.id, input, {
                confirmPublicRead,
              });

        if (result2.ok) {
          toast.success(existing === null ? "已添加存储目标" : "已保存");
          router.refresh();
          return;
        }

        toast.error(
          "保存未完成",
          firstFieldMessage(result2.fieldErrors) ?? result2.message,
        );

        // 带着原值重开，站主只需修改真正不合格的字段。
        await openForm(existing, values);
      } finally {
        setCreating(false);
        setBusyId(null);
      }
    },
    [formFields, modal, router, toast],
  );

  const toggleEnabled = React.useCallback(
    async (row: StorageBackendRow) => {
      setBusyId(row.id);
      try {
        const result = await setStorageBackendEnabledAction(row.id, !row.enabled);

        if (result.ok) {
          toast.success(row.enabled ? "已停用" : "已启用");
          router.refresh();
        } else {
          toast.error("操作未完成", result.message);
        }
      } finally {
        setBusyId(null);
      }
    },
    [router, toast],
  );

  const testConnection = React.useCallback(
    async (row: StorageBackendRow) => {
      setBusyId(row.id);
      try {
        const result = await testStorageBackendAction(row.id);

        if (!result.ok) {
          toast.error("测试未完成", result.message);
          return;
        }

        const probe = result.data;

        if (probe.kind === "ok") {
          toast.success("连接正常", "域名解析、网络与凭据均通过。");
          return;
        }

        /*
          四类失败沿用存储层的分类，与读端点同一套。区别不在界面，而在排查方向：
          「连不上」与「凭据被拒」是两件事，合并成一句就会把人带到错的地方。
        */
        const titles: Record<string, string> = {
          unreachable: "无法连接",
          unauthorized: "凭据被拒绝",
          malformed: "响应无法解析",
        };

        toast.error(
          titles[probe.kind] ?? "测试未通过",
          "detail" in probe ? probe.detail : undefined,
        );
      } finally {
        setBusyId(null);
      }
    },
    [toast],
  );

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-4">
        <p className="text-sm text-muted-foreground">
          {rows.length === 0
            ? "尚未添加存储目标。"
            : `共 ${rows.length} 个目标，其中 ${rows.filter((row) => row.enabled).length} 个已启用。`}
        </p>

        <Button
          type="button"
          size="sm"
          disabled={creating}
          onClick={() => void openForm(null)}
        >
          <PlusIcon aria-hidden className="size-4" />
          添加目标
        </Button>
      </div>

      {rows.length === 0 ? (
        <div className="rounded-xl bg-card px-6 py-10 text-center">
          <p className="text-sm text-muted-foreground">
            添加存储目标之后，新上传的文件会优先落在启用的目标上。
          </p>
        </div>
      ) : (
        <ul className="space-y-3">
          {rows.map((row) => (
            <TargetRow
              key={row.id}
              row={row}
              busy={busyId === row.id}
              onEdit={() => void openForm(row)}
              onToggle={() => void toggleEnabled(row)}
              onTest={() => void testConnection(row)}
            />
          ))}
        </ul>
      )}

      <p className="rounded-lg bg-card px-4 py-3 text-xs leading-relaxed text-muted-foreground">
        {fallbackNotice}
      </p>
    </div>
  );
}

function TargetRow({
  row,
  busy,
  onEdit,
  onToggle,
  onTest,
}: {
  row: StorageBackendRow;
  busy: boolean;
  onEdit: () => void;
  onToggle: () => void;
  onTest: () => void;
}) {
  return (
    <li className="rounded-xl border border-border bg-card p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="flex items-center gap-2 text-sm font-medium">
            {row.label}
            <span
              className={
                row.enabled
                  ? "rounded-full bg-muted px-2 py-0.5 text-[11px] text-foreground"
                  : "rounded-full bg-muted/60 px-2 py-0.5 text-[11px] text-muted-foreground"
              }
            >
              {row.enabled ? "已启用" : "已停用"}
            </span>
            <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] text-muted-foreground">
              {row.access === "private" ? "私有读写" : "公有读私有写"}
            </span>
          </p>

          <p className="mt-1 truncate font-mono text-xs text-muted-foreground">
            {row.endpoint}/{row.bucket}
            {row.pathPrefix === "" ? "" : `/${row.pathPrefix}`}
          </p>

          {row.cdnUrl === "" ? null : (
            <p className="mt-1 truncate font-mono text-xs text-muted-foreground">
              CDN {row.cdnUrl}
            </p>
          )}

          <p className="mt-1 text-xs text-muted-foreground">
            区域 {row.region || "auto"}
            {row.hasSecret ? "" : " · 尚未设置访问密钥"}
          </p>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={onTest}
          >
            <PlugZapIcon aria-hidden className="size-3.5" />
            测试连接
          </Button>

          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={onEdit}
          >
            <PencilIcon aria-hidden className="size-3.5" />
            编辑
          </Button>

          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={onToggle}
          >
            <PowerIcon aria-hidden className="size-3.5" />
            {row.enabled ? "停用" : "启用"}
          </Button>
        </div>
      </div>

      {row.hasSecret ? null : (
        <p className="mt-3 flex items-center gap-1.5 text-xs text-amber-600 dark:text-amber-500">
          <CircleAlertIcon aria-hidden className="size-3.5" />
          访问密钥不完整的目标不参与读写，上传的文件会落在列表中的下一个目标上。
        </p>
      )}
    </li>
  );
}

/** 字段错误里最靠前的一条。表单已关闭，能给的只有一句可读的话。 */
function firstFieldMessage(
  fieldErrors: Record<string, string[]> | undefined,
): string | undefined {
  if (!fieldErrors) return undefined;

  for (const messages of Object.values(fieldErrors)) {
    const [first] = messages;
    if (first) return first;
  }

  return undefined;
}
