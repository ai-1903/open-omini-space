"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { UploadCloud } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { inspectPackage, repoUrl } from "@/lib/apps/store-preflight";
import { tiers } from "@/lib/apps/store-schema";
import { appScopes, isAppScope } from "@/lib/api-v1/scopes";
import { formatBytes } from "@/lib/format";
import { root, panel, action } from "./shared";
const steps = ["选择安装包", "签名与信任", "权限与跨应用访问", "安装结果"];
type PackageInfo = Awaited<ReturnType<typeof inspectPackage>>;
export function Installer() {
  const [step, setStep] = useState(0);
  const [file, setFile] = useState<File>();
  const [source, setSource] = useState("");
  const [info, setInfo] = useState<PackageInfo>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [checked, setChecked] = useState<string[]>([]);
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);
  function choose(file?: File) {
    setFile(file);
    setSource("");
    setError("");
    setChecked([]);
    setInfo(undefined);
  }
  async function inspect() {
    if (!file) {
      if (!repoUrl.safeParse(source).success)
        return setError("请选择安装包或输入有效的侧载源网址。");
      setError("");
      setStep(1);
      return;
    }
    setBusy(true);
    setError("");
    controller.current = new AbortController();
    try {
      const result = await inspectPackage(file, controller.current.signal);
      setInfo(result);
      setStep(1);
    } catch {
      setError(
        "无法读取安装包。请检查 .omniapp 格式、清单和文件大小（上限 64 MB）。",
      );
    } finally {
      setBusy(false);
    }
  }
  const m = info?.data;
  const groups = m
    ? ([
        ["核心权限", m.permissions.coreScopes],
        ["用户权限", m.permissions.userScopes],
        [
          "跨应用调用",
          m.ipc.imports.map((i) => i.targetAppId + " · " + i.capability),
        ],
        ["对外提供的能力", m.ipc.exports.map((e) => e.capability)],
      ] as const)
    : [];
  return (
    <div className={panel + " mx-auto max-w-3xl space-y-6"}>
      <ol className="grid grid-cols-4 gap-2" aria-label="安装进度">
        {steps.map((label, i) => (
          <li
            key={label}
            aria-current={i === step ? "step" : undefined}
            className={
              "border-t-2 pt-2 text-xs " +
              (i <= step ? "border-current" : "text-muted-foreground")
            }
          >
            {i + 1} · {label}
          </li>
        ))}
      </ol>
      <h2 className="text-xl font-semibold">{steps[step]}</h2>
      {step === 0 && (
        <fieldset disabled={busy} className="space-y-5">
          <label
            className="grid min-h-48 cursor-pointer place-items-center content-center gap-3 rounded-2xl bg-background text-sm hover:bg-muted focus-within:ring-2"
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              if (!busy) choose(e.dataTransfer.files[0]);
            }}
          >
            <UploadCloud />
            {file
              ? file.name + " · " + formatBytes(file.size)
              : "拖入或选择 .omniapp 文件"}
            <input
              type="file"
              className="sr-only"
              accept=".omniapp"
              onChange={(e) => choose(e.target.files?.[0])}
            />
          </label>
          <label className="grid gap-2 text-sm">
            或输入侧载源网址
            <Input
              type="url"
              placeholder="https://example.org/apps.json"
              value={source}
              onChange={(e) => {
                choose();
                setSource(e.target.value);
              }}
            />
          </label>
        </fieldset>
      )}
      {error && (
        <p role="alert" className="text-(--caution)">
          {error}
        </p>
      )}
      {step === 1 &&
        (info ? (
          <div className="space-y-3 text-sm">
            <strong>
              {info.data.name} · {info.data.version}
            </strong>
            <p>
              {info.data.id} · 声明来源为{tiers[info.data.trustTier]}
            </p>
            <p className="break-all tabular-nums">SHA-256 · {info.hash}</p>
            <p>
              已读取清单和摘要文件。
              {info.signature
                ? "检测到开发者签名，尚未验证。"
                : "未找到开发者签名。"}
            </p>
            <p>信任等级尚未确认。安装前需由管理器验签。</p>
          </div>
        ) : (
          <p>
            网址格式有效。管理器尚未接入
            omini.sideload-repo/v1，未下载仓库索引，无法验签。
          </p>
        ))}
      {step === 2 && (
        <div className="space-y-4">
          <p>勾选你愿意授予的权限。选择仅用于本次预检。</p>
          {groups.map(([label, values]) => (
            <fieldset key={label} className="space-y-2">
              <legend className="mb-2 font-medium">{label}</legend>
              {!values.length && (
                <p className="text-sm text-muted-foreground">无</p>
              )}
              {values.map((value, i) => {
                const key = label + i;
                return (
                  <label className="flex items-center gap-2 text-sm" key={key}>
                    <input
                      type="checkbox"
                      checked={checked.includes(key)}
                      onChange={(e) =>
                        setChecked(
                          e.target.checked
                            ? [...checked, key]
                            : checked.filter((k) => k !== key),
                        )
                      }
                    />
                    {isAppScope(value) ? appScopes[value] : value}
                  </label>
                );
              })}
            </fieldset>
          ))}
        </div>
      )}
      {step === 3 && (
        <p role="status">
          已完成本地预检，选中 {checked.length}{" "}
          项权限。当前管理器不支持从此处安装，应用未安装，权限未授予。
        </p>
      )}
      <div className="flex gap-3">
        {step > 0 && step < 3 && (
          <Button variant="ghost" onClick={() => setStep(step - 1)}>
            上一步
          </Button>
        )}
        {step === 0 ? (
          <Button disabled={busy} onClick={inspect}>
            {busy ? "正在检查…" : "检查安装包"}
          </Button>
        ) : step === 3 ? (
          <Link href={root + "/mine"} className={action}>
            前往我的
          </Link>
        ) : (
          info && (
            <Button onClick={() => setStep(step + 1)}>
              {step === 1 ? "查看权限" : "完成预检"}
            </Button>
          )
        )}
      </div>
    </div>
  );
}
