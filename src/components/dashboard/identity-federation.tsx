"use client";

import { AlertTriangleIcon, CheckIcon, Link2OffIcon, PlugZapIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import * as React from "react";

import { useModal } from "@/components/feedback/modal";
import { useToast } from "@/components/feedback/toast";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  connectFederationAction,
  disconnectFederationAction,
  testFederationConnectionAction,
} from "@/lib/actions/identity-console";
import { IDENTITY_NAME } from "@/lib/brand";
import type { FederationConfig } from "@/lib/identity/federation";

/**
 * 站点互联 —— 本站**作为从站**连另一台身份中心。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它连的是什么，以及**不**连什么
 * ══════════════════════════════════════════════════════════════════════════
 * 冰糖 2026-09-12 把这一块改向了：原来设计过一套自研的站点间协议
 * （`interkey/handshake` / `directory` / `exchange`），**那三个端点取消了**。
 *
 * 理由：**从站要做的每一件事，标准 OIDC 里都已经有答案了。**
 * 连上主站 = 主站发的 `client_id` + `client_secret`；用户登录 = 跳
 * `主站/authorize` → 回调 → `主站/token`；知道「这人是谁」= ID Token 的 `sub`
 * 或用户信息端点；首次见到某人 = JIT 建号；校验令牌 = 拉 `主站/.well-known/jwks.json`。
 *
 * 其中「拉用户目录」尤其不做 —— 它本质上是**主从同步数据库**，
 * 而 JIT 让两边没有数据库依赖。自研协议最贵的地方从来不是握手那几行 HMAC，
 * 是它会让两个站点的**数据演化绑在一起**。
 *
 * ── 所以这一页上的「连接测试」其实只是**拉一次发现文档** ─────────────────
 * 那正是标准协议白拿的好处：「能连上」这件事本身就是标准定义好的，
 * 不需要我们发明任何东西，也不会与真正的登录流程走岔 —— 它探的是同一条路。
 */

export function IdentityFederation({
  federation,
}: {
  federation: FederationConfig | null;
}) {
  const toast = useToast();
  const modal = useModal();
  const router = useRouter();

  const [testing, setTesting] = React.useState(false);
  const [result, setResult] = React.useState<TestOutcome>(null);

  /**
   * 连接 / 重新连接。
   *
   * ⚠️ Secret 用的是 `ModalField` 的 **`secret` 档**（密码框、不回显），
   * 而不是 `text` —— 拿明文框收一个站点密钥，它与「密钥只显示一次」那一整套
   * 处理自相矛盾。
   *
   * 📌 **这里没有用「留空 = 不修改」那个约定**（设置系统那边是那样）。因为
   * `connectFederation` 收的就是一个完整凭据：留空不等于「别动旧的」，而是
   * 「没填」。所以 `secret` 一档只负责渲染，空串怎么解释由调用方定 ——
   * 这句话写在 `ModalField` 的注释里，这里就是那个「调用方」。
   */
  async function openForm() {
    const editing = federation !== null;

    const response = await modal.open({
      size: "md",
      variant: "form",
      title: editing
        ? `重新连接远端${IDENTITY_NAME}`
        : `连接远端${IDENTITY_NAME}`,
      fields: [
        {
          type: "text",
          name: "label",
          label: "名称",
          defaultValue: federation?.label ?? "",
          placeholder: "远端名称",
          required: true,
        },
        {
          type: "text",
          name: "issuer",
          label: "主站地址",
          defaultValue: federation?.issuer ?? "",
          placeholder: "https://id.example.com",
          required: true,
          description:
            "主站的对外地址。授权与换令牌均由此派生。末尾斜杠可有可无。",
        },
        {
          type: "text",
          name: "clientId",
          label: "App ID",
          defaultValue: federation?.clientId ?? "",
          placeholder: "ice_…",
          required: true,
          description: "主站创建的应用的 App ID。",
        },
        {
          type: "secret",
          name: "clientSecret",
          label: "Secret",
          required: true,
          description: editing
            ? "重新连接时须重新填写。原值不可读取。"
            : "主站创建应用时仅显示一次的值。",
        },
      ],
      primaryLabel: editing ? "重新连接" : "连接",
    });

    if (response.action !== "primary") return;

    const saved = await connectFederationAction({
      label: response.values?.label ?? "",
      issuer: response.values?.issuer ?? "",
      clientId: response.values?.clientId ?? "",
      clientSecret: response.values?.clientSecret ?? "",
    });

    if (!saved.ok) {
      toast.error(saved.message);
      return;
    }

    router.refresh();
    toast.success("已连接。");
  }

  async function test() {
    setTesting(true);
    setResult(null);

    try {
      const response = await testFederationConnectionAction();

      setResult(
        response.ok
          ? response.data
          : {
              ok: false,
              description:
                response.message.length > 0
                  ? response.message
                  : "连接测试没能完成。",
            },
      );
    } finally {
      setTesting(false);
    }
  }

  async function disconnect(id: string, label: string) {
    const confirmed = await modal.confirm({
      variant: "warning",
      title: `断开与「${label}」的连接？`,
      description:
        `断开后本站不再委托给该远端${IDENTITY_NAME}。用户改为使用本站账号登录。原凭据将标记为作废。`,
      primaryLabel: "断开",
      onPrimary: async () => {
        const response = await disconnectFederationAction(id);
        if (!response.ok) {
          toast.error(response.message);
          return false;
        }
        router.refresh();
        toast.success("已断开。");
      },
    });

    void confirmed;
  }

  /* ------------------------------ 未连接 ------------------------------- */
  if (!federation) {
    return (
      <div className="bg-card rounded-xl border border-dashed border-border/70 p-5">
        <p className="text-sm font-medium">尚未连接远端{IDENTITY_NAME}</p>
        <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
          本站当前即为{IDENTITY_NAME}。如需委托给另一台（成为从站），
          填写该台提供的 App ID 与 Secret。
        </p>
        <Button size="sm" className="mt-4" onClick={() => void openForm()}>
          连接远端
        </Button>
      </div>
    );
  }

  /* ------------------------------ 已连接 ------------------------------- */
  return (
    <div className="space-y-3">
      <div className="bg-card rounded-xl border border-border/70 p-5">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-medium">{federation.label}</span>
          <Badge variant="secondary">已连接</Badge>
        </div>

        <dl className="mt-3 space-y-2 text-xs">
          <div className="flex items-center gap-2">
            <dt className="w-16 shrink-0 text-muted-foreground">主站</dt>
            <dd className="truncate font-mono">{federation.issuer}</dd>
          </div>
          <div className="flex items-center gap-2">
            <dt className="w-16 shrink-0 text-muted-foreground">App ID</dt>
            <dd className="truncate font-mono">{federation.clientId}</dd>
          </div>
        </dl>

        <div className="mt-4 flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            variant="outline"
            disabled={testing}
            onClick={() => void test()}
          >
            <PlugZapIcon className="size-4" />
            {testing ? "测试中…" : "测试连接"}
          </Button>

          <Button size="sm" variant="ghost" onClick={() => void openForm()}>
            重新连接
          </Button>

          <Button
            size="sm"
            variant="ghost"
            onClick={() => void disconnect(federation.id, federation.label)}
          >
            <Link2OffIcon className="size-4" />
            断开
          </Button>
        </div>
      </div>

      {result ? <TestResult result={result} /> : null}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* 测试结果                                                                    */
/* -------------------------------------------------------------------------- */

type TestOutcome =
  | {
      ok: true;
      issuer: string;
      authorizationEndpoint: string;
      tokenEndpoint: string;
      jwksUri: string;
    }
  | { ok: false; description: string }
  | null;

/**
 * 连接测试的结果。
 *
 * ⚠️ **成功那一屏必须把「它不证明什么」说出来。**
 *
 * 这个测试只证明了「那台主站在、而且它说的话我们听得懂」——
 * 它**不验证凭据**。`client_id` / `client_secret` 对不对，只有走一次真实授权
 * 才知道（而那需要用户在浏览器里点同意，不该在「测试」里做）。
 *
 * 不写这句话的话，「测试通过」会被读成「配好了」，而下一次真实登录失败时，
 * 站长会从「明明测过是通的」开始查 —— 那是一条查不通的路。
 */
function TestResult({ result }: { result: NonNullable<TestOutcome> }) {
  if (!result.ok) {
    return (
      <div className="flex items-start gap-3 rounded-xl border border-dashed border-destructive/50 bg-destructive/5 p-4">
        <AlertTriangleIcon
          aria-hidden
          className="mt-0.5 size-4 shrink-0 text-destructive"
        />
        <div className="min-w-0 text-xs leading-relaxed">
          <p className="font-medium text-destructive">连不上</p>
          <p className="mt-1 text-muted-foreground">{result.description}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="bg-card rounded-xl border border-border/70 p-4">
      <p className="flex items-center gap-2 text-xs font-medium">
        <CheckIcon aria-hidden className="size-3.5 text-muted-foreground" />
        远端响应正常
      </p>

      <dl className="mt-3 space-y-1.5 text-xs">
        {(
          [
            ["issuer", result.issuer],
            ["授权端点", result.authorizationEndpoint],
            ["令牌端点", result.tokenEndpoint],
            ["验签公钥", result.jwksUri],
          ] as const
        ).map(([label, value]) => (
          <div key={label} className="flex items-start gap-2">
            <dt className="w-20 shrink-0 text-muted-foreground">{label}</dt>
            <dd className="min-w-0 break-all font-mono">{value}</dd>
          </div>
        ))}
      </dl>

      <p className="mt-3 text-xs leading-relaxed text-muted-foreground">
        本项仅确认
        <strong className="font-medium">远端可达，且发现文档可读</strong>，
        <strong className="font-medium">不验证凭据</strong>。
        App ID 与 Secret 是否正确，需通过一次真实登录确认。
      </p>
    </div>
  );
}
