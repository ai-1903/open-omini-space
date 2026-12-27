"use client";

import {
  AlertTriangleIcon,
  ChevronDownIcon,
  PencilIcon,
  PlusIcon,
  RefreshCwIcon,
  Trash2Icon,
  WebhookIcon,
} from "lucide-react";
import { useRouter } from "next/navigation";
import * as React from "react";

import { useModal } from "@/components/feedback/modal";
import { useToast } from "@/components/feedback/toast";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { CopyButton } from "@/components/ui/copy-button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioField } from "@/components/ui/radio-field";
import { SoftModal } from "@/components/ui/soft-modal";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import {
  deleteClientAction,
  testClientWebhook,
  rotateClientSecretAction,
  saveClientAction,
  checkAdminPasswordForSecurityMode,
} from "@/lib/actions/identity-console";
import { IDENTITY_NAME } from "@/lib/brand";
import type { AuthorizationSecurityMode } from "@/lib/db/schema";
import type { ClientSummary } from "@/lib/identity/console/clients";
import type { IdentityScopeDef } from "@/lib/identity/scopes";

/**
 * 应用（OAuth 客户端）列表与它的增删改。
 *
 * secret 仅在创建或轮换时返回明文一次，其余场景均只展示状态。
 */

/** 多行文本 → 数组。一行一个，去空行、去重。 */
function linesToArray(value: string | undefined): string[] {
  if (!value) return [];
  return [
    ...new Set(
      value
        .split("\n")
        .map((line) => line.trim())
        .filter((line) => line.length > 0),
    ),
  ];
}

const ENHANCED_MODE_OPTION = {
  value: "enhanced",
  label: "增强模式",
  description:
    "强制使用 S256 PKCE，防止授权码被截获或恶意兑换。推荐所有现代应用使用此模式。",
} as const;

const STANDARD_MODE_OPTION = {
  value: "standard",
  label: "常规模式（不安全）",
  description:
    "允许不支持 PKCE 的机密客户端进行授权，仅依赖传统授权码流程及客户端身份验证。",
} as const;

export function IdentityClients({
  clients,
  products,
  scopes,
}: {
  clients: readonly ClientSummary[];
  products: readonly { id: string; name: string }[];
  scopes: readonly IdentityScopeDef[];
}) {
  const toast = useToast();
  const modal = useModal();
  const router = useRouter();

  const [editorState, setEditorState] = React.useState<{
    open: boolean;
    client: ClientSummary | null;
    session: number;
  }>({ open: false, client: null, session: 0 });

  async function showSecretOnce(title: string, secret: string, note: string) {
    await modal.open({
      size: "md",
      variant: "info",
      title,
      description: note,
      content: <SecretOnce secret={secret} />,
      primaryLabel: "我已保存",
    });
  }

  function openEditor(client: ClientSummary | null) {
    setEditorState((prev) => ({
      open: true,
      client,
      session: prev.session + 1,
    }));
  }

  function closeEditor() {
    setEditorState((prev) => ({ ...prev, open: false }));
  }

  async function confirmRotate(client: ClientSummary) {
    const confirmed = await modal.confirm({
      variant: "warning",
      title: `轮换「${client.name}」的密钥？`,
      description:
        "旧的密钥立即失效，没有「两边都能用」的过渡期。接入方必须同时更换，否则其下一次请求将被拒绝。",
      primaryLabel: "轮换",
    });

    if (!confirmed) return;

    const result = await rotateClientSecretAction(client.id);
    if (!result.ok) {
      toast.error(result.message);
      return;
    }

    router.refresh();

    await showSecretOnce(
      "新的密钥，请保存",
      result.data.clientSecret,
      "旧密钥已失效。新密钥仅显示一次。",
    );
  }

  async function handleTestWebhook(client: ClientSummary) {
    const result = await testClientWebhook({ for: client.clientId });
    if (!result.ok) {
      toast.error(result.message);
      return;
    }
    router.refresh();
    if (!result.data.ok) {
      toast.error(`连通测试失败：${result.data.error ?? "从站不可达"}`);
      return;
    }
    toast.success("从站 Webhook 连通正常");
  }

  async function confirmDelete(client: ClientSummary) {
    await modal.confirm({
      variant: "warning",
      title: `删除应用「${client.name}」？`,
      description:
        client.activeConsentCount > 0
          ? `已有 ${client.activeConsentCount} 个用户授权此应用。删除将连同已发出的授权码、令牌与授权记录一并删除，相关用户下次访问时需重新授权。`
          : "删除后无法恢复。已发出的授权码、令牌与授权记录将一并删除。",
      primaryLabel: "删除",
      onPrimary: async () => {
        const result = await deleteClientAction(client.id);
        if (!result.ok) {
          toast.error(result.message);
          return false;
        }
        router.refresh();
        toast.success("应用已删除");
      },
    });
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">
          接入{IDENTITY_NAME}的应用。每个应用需配置 App ID、白名单域与回调地址。
        </p>

        <Button
          size="sm"
          disabled={products.length === 0}
          onClick={() => openEditor(null)}
        >
          <PlusIcon className="size-4" />
          注册应用
        </Button>
      </div>

      {products.length === 0 ? (
        <div className="bg-card rounded-xl border border-dashed border-border/70 p-8 text-center">
          <p className="text-sm text-muted-foreground">
            尚无产品。应用必须归属于某个产品，请先在「产品管理」中创建。
          </p>
        </div>
      ) : clients.length === 0 ? (
        <div className="bg-card rounded-xl border border-dashed border-border/70 p-8 text-center">
          <p className="text-sm text-muted-foreground">
            尚无应用。注册后即可接入{IDENTITY_NAME}。
          </p>
        </div>
      ) : (
        <div className="bg-card overflow-hidden rounded-xl border border-border/70">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>名称</TableHead>
                <TableHead>App ID</TableHead>
                <TableHead className="w-28">类型</TableHead>
                <TableHead className="w-20 text-right">授权</TableHead>
                <TableHead className="w-32">状态</TableHead>
                <TableHead className="w-36 text-right">操作</TableHead>
              </TableRow>
            </TableHeader>

            <TableBody>
              {clients.map((client) => (
                <TableRow key={client.id}>
                  <TableCell className="font-medium">
                    <span className="flex flex-col gap-0.5">
                      <span className="flex items-center gap-2">
                        {client.name}
                        {client.isSystem ? (
                          <Badge variant="secondary">本站自身</Badge>
                        ) : null}
                      </span>
                      <span className="text-xs font-normal text-muted-foreground">
                        {client.productName}
                      </span>
                    </span>
                  </TableCell>

                  <TableCell className="font-mono text-xs text-muted-foreground">
                    {client.clientId}
                  </TableCell>

                  <TableCell>
                    <div className="flex flex-col items-start gap-1">
                      <Badge variant="outline">
                        {client.clientType === "public" ? "公开" : "机密"}
                      </Badge>
                      {client.authorizationSecurityMode === "standard" ? (
                        <span
                          className="inline-flex items-center gap-1 rounded-full border border-caution/30 bg-caution/10 px-2 py-0.5 text-[11px] font-medium text-caution"
                          title="已开启常规模式（允许无 PKCE 授权）"
                        >
                          <AlertTriangleIcon className="size-3" />
                          不安全
                        </span>
                      ) : null}
                    </div>
                  </TableCell>

                  <TableCell className="text-right tabular-nums">
                    {client.activeConsentCount}
                  </TableCell>

                  <TableCell>
                    <div className="flex flex-wrap items-center gap-1">
                      {client.status === "active" ? (
                        <Badge variant="secondary">启用</Badge>
                      ) : (
                        <Badge variant="outline">已停用</Badge>
                      )}
                      {client.webhookUrl ? (
                        <Badge
                          variant={
                            client.webhookOnline ? "outline" : "destructive"
                          }
                          title={client.webhookLastError ?? client.webhookUrl}
                        >
                          {client.webhookOnline
                            ? "Webhook 在线"
                            : "Webhook 离线"}
                        </Badge>
                      ) : null}
                    </div>
                  </TableCell>

                  <TableCell>
                    <div className="flex justify-end gap-1">
                      {client.webhookUrl ? (
                        <Button
                          variant="ghost"
                          size="sm"
                          aria-label={`测试 ${client.name} 的 Webhook`}
                          title="测试 Webhook 连通性"
                          onClick={() => void handleTestWebhook(client)}
                        >
                          <WebhookIcon className="size-4" />
                        </Button>
                      ) : null}

                      <Button
                        variant="ghost"
                        size="sm"
                        aria-label={`编辑 ${client.name}`}
                        onClick={() => openEditor(client)}
                      >
                        <PencilIcon className="size-4" />
                      </Button>

                      {client.clientType === "confidential" ? (
                        <Button
                          variant="ghost"
                          size="sm"
                          aria-label={`轮换 ${client.name} 的密钥`}
                          onClick={() => void confirmRotate(client)}
                        >
                          <RefreshCwIcon className="size-4" />
                        </Button>
                      ) : null}

                      {client.isSystem ? null : (
                        <Button
                          variant="ghost"
                          size="sm"
                          aria-label={`删除 ${client.name}`}
                          onClick={() => void confirmDelete(client)}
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

      <ClientEditorModal
        key={editorState.session}
        open={editorState.open}
        client={editorState.client}
        products={products}
        scopes={scopes}
        onClose={closeEditor}
        onSaved={async ({ editing, clientSecret }) => {
          closeEditor();
          router.refresh();
          if (clientSecret) {
            await showSecretOnce(
              "应用已创建。请保存此密钥",
              clientSecret,
              "应用的 client secret，仅显示一次。关闭窗口后无法再次查看；如已丢失，只能轮换。",
            );
          } else {
            toast.success(editing ? "应用已更新" : "应用已创建");
          }
        }}
      />
    </div>
  );
}

/* 应用注册与编辑弹窗 */

function ClientEditorModal({
  open,
  client,
  products,
  scopes,
  onClose,
  onSaved,
}: {
  open: boolean;
  client: ClientSummary | null;
  products: readonly { id: string; name: string }[];
  scopes: readonly IdentityScopeDef[];
  onClose: () => void;
  onSaved: (result: { editing: boolean; clientSecret: string | null }) => Promise<void>;
}) {
  const toast = useToast();
  const editing = client !== null;
  const isSystem = client?.isSystem ?? false;

  const initialMode: AuthorizationSecurityMode =
    client?.authorizationSecurityMode ?? "enhanced";

  const [productId, setProductId] = React.useState(
    client?.productId ?? products[0]?.id ?? "",
  );
  const [name, setName] = React.useState(client?.name ?? "");
  const [clientId, setClientId] = React.useState(client?.clientId ?? "");
  const [clientType, setClientType] = React.useState<"confidential" | "public">(
    client?.clientType ?? "confidential",
  );
  const [allowedOrigins, setAllowedOrigins] = React.useState(
    (client?.allowedOrigins ?? []).join("\n"),
  );
  const [redirectUris, setRedirectUris] = React.useState(
    (client?.redirectUris ?? []).join("\n"),
  );
  const [allowedScopes, setAllowedScopes] = React.useState(
    (client?.allowedScopes ?? ["openid", "profile"]).join(" "),
  );
  const [logoUrl, setLogoUrl] = React.useState(client?.logoUrl ?? "");
  const [webhookUrl, setWebhookUrl] = React.useState(client?.webhookUrl ?? "");
  const [securityMode, setSecurityMode] =
    React.useState<AuthorizationSecurityMode>(initialMode);

  // 渐进式展开：常规模式默认隐藏，需验证管理员密码后才显示
  const [standardUnlocked, setStandardUnlocked] = React.useState(
    initialMode === "standard",
  );
  const [showPasswordPrompt, setShowPasswordPrompt] = React.useState(false);
  const [passwordInput, setPasswordInput] = React.useState("");
  const [verifiedPassword, setVerifiedPassword] = React.useState("");
  const [passwordError, setPasswordError] = React.useState<string | null>(null);
  const [verifying, setVerifying] = React.useState(false);
  const [submitting, setSubmitting] = React.useState(false);

  function handleClientTypeChange(nextType: "confidential" | "public") {
    setClientType(nextType);
    if (nextType === "public") {
      setSecurityMode("enhanced");
      setStandardUnlocked(false);
      setShowPasswordPrompt(false);
      setPasswordError(null);
    }
  }

  async function handleVerifyAdminPassword() {
    if (verifying) return;
    setPasswordError(null);
    setVerifying(true);
    try {
      const res = await checkAdminPasswordForSecurityMode({ with: passwordInput });
      if (!res.ok) {
        setPasswordError(res.message);
        return;
      }
      setVerifiedPassword(passwordInput);
      setStandardUnlocked(true);
      setShowPasswordPrompt(false);
      setPasswordInput("");
    } finally {
      setVerifying(false);
    }
  }

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (submitting) return;
    setSubmitting(true);

    try {
      const saved = await saveClientAction({
        id: client?.id,
        productId: productId || products[0]?.id || "",
        name,
        clientId,
        description: "",
        logoUrl,
        allowedOrigins: linesToArray(allowedOrigins),
        redirectUris: linesToArray(redirectUris),
        allowedScopes: allowedScopes
          .split(/[\s,]+/)
          .map((scope) => scope.trim())
          .filter(Boolean),
        webhookUrl,
        clientType,
        authorizationSecurityMode:
          clientType === "public" ? "enhanced" : securityMode,
        adminPassword: verifiedPassword || undefined,
      });

      if (!saved.ok) {
        toast.error(saved.message);
        return;
      }

      await onSaved({ editing, clientSecret: saved.data.clientSecret });
    } finally {
      setSubmitting(false);
    }
  }

  const canRevealStandard =
    clientType === "confidential" && !isSystem && !standardUnlocked;

  const radioOptions = standardUnlocked
    ? [ENHANCED_MODE_OPTION, STANDARD_MODE_OPTION]
    : [ENHANCED_MODE_OPTION];

  return (
    <SoftModal
      open={open}
      onClose={onClose}
      title={editing ? "编辑应用" : "注册应用"}
      width={560}
      footer={
        <div className="flex justify-end gap-2">
          <Button
            type="button"
            variant="ghost"
            disabled={submitting}
            onClick={onClose}
          >
            取消
          </Button>
          <Button
            type="submit"
            form="identity-client-editor-form"
            disabled={submitting}
          >
            {submitting ? "保存中…" : "保存"}
          </Button>
        </div>
      }
    >
      <form
        id="identity-client-editor-form"
        onSubmit={(e) => void handleSubmit(e)}
        className="space-y-4"
      >
        {!editing ? (
          <div className="space-y-1.5">
            <Label htmlFor="client-product-id">所属产品</Label>
            <select
              id="client-product-id"
              value={productId}
              onChange={(e) => setProductId(e.target.value)}
              required
              className="border-input bg-background ring-offset-background focus-visible:ring-ring flex h-9 w-full rounded-md border px-3 py-1 text-sm focus-visible:ring-2 focus-visible:outline-none"
            >
              {products.map((product) => (
                <option key={product.id} value={product.id}>
                  {product.name}
                </option>
              ))}
            </select>
          </div>
        ) : null}

        <div className="space-y-1.5">
          <Label htmlFor="client-name">应用名称</Label>
          <Input
            id="client-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="接入应用的名称"
            required
          />
        </div>

        {!editing ? (
          <>
            <div className="space-y-1.5">
              <Label htmlFor="client-id">App ID</Label>
              <Input
                id="client-id"
                value={clientId}
                onChange={(e) => setClientId(e.target.value)}
                placeholder="留空则自动生成"
              />
              <p className="text-xs text-muted-foreground">
                对外公开的应用标识。留空则由系统生成。
              </p>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="client-type">应用类型</Label>
              <select
                id="client-type"
                value={clientType}
                onChange={(e) =>
                  handleClientTypeChange(
                    e.target.value as "confidential" | "public",
                  )
                }
                className="border-input bg-background ring-offset-background focus-visible:ring-ring flex h-9 w-full rounded-md border px-3 py-1 text-sm focus-visible:ring-2 focus-visible:outline-none"
              >
                <option value="confidential">
                  机密（Confidential）· 持有 client_secret（服务端应用）
                </option>
                <option value="public">
                  公开（Public）· 无 secret（SPA / 原生 App）
                </option>
              </select>
              <p className="text-xs text-muted-foreground">
                公开类型的应用不能持有 secret，必须强制使用 S256 PKCE。
              </p>
            </div>
          </>
        ) : (
          <div className="flex items-center justify-between rounded-lg border border-border/70 bg-muted/30 px-3 py-2 text-xs">
            <span className="text-muted-foreground">应用类型</span>
            <Badge variant="outline">
              {clientType === "public"
                ? "公开（Public）"
                : "机密（Confidential）"}
            </Badge>
          </div>
        )}

        <div className="space-y-1.5">
          <Label htmlFor="client-origins">白名单域</Label>
          <Textarea
            id="client-origins"
            value={allowedOrigins}
            onChange={(e) => setAllowedOrigins(e.target.value)}
            rows={2}
            required
            placeholder="https://app.example.com"
          />
          <p className="text-xs text-muted-foreground">
            一行一个，须带协议且不带路径。
          </p>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="client-redirects">回调地址</Label>
          <Textarea
            id="client-redirects"
            value={redirectUris}
            onChange={(e) => setRedirectUris(e.target.value)}
            rows={2}
            required
            placeholder="https://app.example.com/callback"
          />
          <p className="text-xs text-muted-foreground">
            一行一个，须与接入方提供的内容逐字符一致，不支持前缀匹配与通配。
          </p>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="client-scopes">允许的权限</Label>
          <Input
            id="client-scopes"
            value={allowedScopes}
            onChange={(e) => setAllowedScopes(e.target.value)}
            placeholder="openid profile"
          />
          <p className="text-xs text-muted-foreground">
            空格分隔。可用的有：
            {scopes.map((scope) => `${scope.id}（${scope.label}）`).join("、")}
            。
          </p>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="client-logo">图标地址</Label>
          <Input
            id="client-logo"
            value={logoUrl}
            onChange={(e) => setLogoUrl(e.target.value)}
            placeholder="留空则不显示图标"
          />
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="client-webhook">
            Webhook 地址
          </Label>
          <Input
            id="client-webhook"
            value={webhookUrl}
            onChange={(e) => setWebhookUrl(e.target.value)}
            placeholder="https://app.example.com/icerya-id/webhook"
          />
          <p className="text-xs text-muted-foreground">
            选填。主站使用此地址检测从站的 Webhook 连通性。
          </p>
        </div>

        {/* 授权安全模式（PKCE 策略） */}
        <div className="space-y-3 rounded-xl border border-border/70 p-3.5">
          <RadioField
            id="client-auth-security-mode"
            name="authorizationSecurityMode"
            label="授权安全模式"
            options={radioOptions}
            value={securityMode}
            onChange={(next) =>
              setSecurityMode(next as AuthorizationSecurityMode)
            }
          />

          {canRevealStandard ? (
            <div className="space-y-2.5 pt-1">
              <button
                type="button"
                onClick={() => {
                  setShowPasswordPrompt((prev) => !prev);
                  setPasswordError(null);
                }}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
              >
                <ChevronDownIcon
                  className={`size-3.5 transition-transform ${
                    showPasswordPrompt ? "rotate-180" : ""
                  }`}
                />
                显示更多
              </button>

              {showPasswordPrompt ? (
                <div className="space-y-2 rounded-lg border border-border/70 bg-muted/30 p-3">
                  <p className="text-xs text-muted-foreground">
                    展开不安全的兼容模式前，请先验证当前管理员密码。
                  </p>
                  <div className="flex items-center gap-2">
                    <Input
                      type="password"
                      value={passwordInput}
                      onChange={(e) => setPasswordInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          void handleVerifyAdminPassword();
                        }
                      }}
                      placeholder="输入管理员密码"
                      autoComplete="current-password"
                      className="h-8 text-xs"
                    />
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      disabled={verifying || passwordInput.trim().length === 0}
                      onClick={() => void handleVerifyAdminPassword()}
                    >
                      {verifying ? "验证中…" : "验证"}
                    </Button>
                  </div>
                  {passwordError ? (
                    <p className="text-xs text-destructive" role="alert">
                      {passwordError}
                    </p>
                  ) : null}
                </div>
              ) : null}
            </div>
          ) : null}

          {securityMode === "standard" ? (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-xl border border-caution/30 bg-caution/10 p-3.5 text-xs leading-relaxed"
            >
              <AlertTriangleIcon className="mt-0.5 size-4 shrink-0 text-caution" />
              <div className="space-y-1">
                <p className="font-semibold text-caution">
                  此模式会降低应用的安全性
                </p>
                <p className="text-foreground/90">
                  仅在接入不支持 PKCE 的第三方应用时使用。Omini ID 将不再强制要求此应用提供 PKCE 证明。
                </p>
              </div>
            </div>
          ) : null}
        </div>
      </form>
    </SoftModal>
  );
}

/* 密钥展示 */

function SecretOnce({ secret }: { secret: string }) {
  return (
    <div className="space-y-2">
      <div className="flex items-start gap-2">
        <code className="min-w-0 flex-1 break-all rounded-lg border border-border/70 bg-muted/50 p-3 font-mono text-xs">
          {secret}
        </code>

        <CopyButton value={secret} label="复制密钥" withText />
      </div>

      <p className="text-xs text-muted-foreground">此密钥不可再次查看。</p>
    </div>
  );
}
