"use client";
import Image from "next/image";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  BadgeCheck,
  ChevronDown,
  Link2,
  Unlink,
  X,
} from "lucide-react";
import { SideDrawer } from "@/components/ui/side-drawer";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { formatBytes } from "@/lib/format";
import {
  formatCompatibilityLine,
  tiers,
  type StoreApp,
} from "@/lib/apps/store-schema";
import { Icon, root, action } from "./shared";

function Preview({ images }: { images: string[] }) {
  const track = useRef<HTMLDivElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const [selected, setSelected] = useState("");
  useEffect(() => {
    const el = track.current;
    if (!el) return;
    function wheel(event: WheelEvent) {
      if (
        !el ||
        event.ctrlKey ||
        Math.abs(event.deltaX) >= Math.abs(event.deltaY)
      )
        return;
      const delta =
        event.deltaY *
        (event.deltaMode === 1
          ? 16
          : event.deltaMode === 2
            ? el.clientWidth
            : 1);
      if (
        delta < 0
          ? el.scrollLeft <= 0
          : el.scrollLeft + el.clientWidth >= el.scrollWidth - 1
      )
        return;
      event.preventDefault();
      el.scrollLeft += delta;
    }
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, []);
  return (
    <section className="py-7">
      <h2 className="mb-4 text-xl font-semibold">预览</h2>
      <div
        ref={track}
        className="-mx-4 flex gap-4 overflow-x-auto px-4 pb-3 sm:-mx-6 sm:px-6"
      >
        {images.map((src, i) => (
          <button
            key={src}
            type="button"
            className="shrink-0 cursor-zoom-in"
            onClick={() => {
              setSelected(src);
              dialog.current?.showModal();
            }}
          >
            <Image
              unoptimized
              referrerPolicy="no-referrer"
              src={src}
              alt={`放大预览图 ${i + 1}`}
              width={1280}
              height={800}
              className="h-[clamp(15rem,38vw,32rem)] w-auto max-w-none rounded-2xl"
            />
          </button>
        ))}
      </div>
      <dialog
        ref={dialog}
        className="m-auto max-h-[96dvh] max-w-[96vw] rounded-2xl bg-card backdrop:bg-black/70"
        onClick={() => dialog.current?.close()}
      >
        <Button
          aria-label="关闭预览"
          className="absolute right-3 top-3"
          size="icon"
        >
          <X />
        </Button>
        {selected && (
          <Image
            unoptimized
            referrerPolicy="no-referrer"
            src={selected}
            alt="应用预览"
            width={1920}
            height={1080}
            className="max-h-[95dvh] w-auto object-contain"
          />
        )}
      </dialog>
    </section>
  );
}
const groups = [
  ["linkedData", "与你关联的数据", Link2],
  ["unlinkedData", "与你无关的数据", Unlink],
] as const;
function Privacy({ data }: { data: NonNullable<StoreApp["privacy"]> }) {
  const [open, setOpen] = useState(false);
  return (
    <section className="space-y-5 py-7">
      <div className="flex items-center justify-between">
        <h2 className="text-xl font-semibold">App 隐私</h2>
        <Button variant="ghost" onClick={() => setOpen(true)}>
          查看详细信息
        </Button>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        {groups.map(([key, label, Symbol]) => (
          <div key={key} className="space-y-3 rounded-2xl bg-background p-6">
            <Symbol />
            <h3 className="font-semibold">{label}</h3>
            <p className="text-sm text-muted-foreground">
              {[...new Set(data[key].map((d) => d.category))].join("、") ||
                "未收集"}
            </p>
          </div>
        ))}
      </div>
      <SideDrawer open={open} onOpenChange={setOpen} title="App 隐私">
        {groups.map(([key, label]) => (
          <section key={key} className="mb-7 space-y-4">
            <h3 className="font-semibold">{label}</h3>
            {!data[key].length && <p>未收集</p>}
            {[...new Set(data[key].map((d) => d.purpose))].map((purpose) => (
              <div key={purpose} className="space-y-2">
                <h4 className="font-medium">{purpose}</h4>
                {data[key]
                  .filter((d) => d.purpose === purpose)
                  .map((d, i) => (
                    <div key={i} className="text-sm">
                      <p>
                        {d.category} · {d.items.join("、")}
                      </p>
                      <p className="text-muted-foreground">{d.detail}</p>
                    </div>
                  ))}
              </div>
            ))}
          </section>
        ))}
        <h3 className="font-semibold">数据如何与你关联？</h3>
        <p className="mt-2 text-sm">
          可通过账号、设备或身份信息识别你的数据属于关联数据，例如绑定账号的购买记录。无法追溯到个人的汇总使用统计属于非关联数据。
        </p>
      </SideDrawer>
    </section>
  );
}
export function Detail({
  app: a,
  installed,
}: {
  app: StoreApp;
  installed?: string;
}) {
  const [history, setHistory] = useState(false);
  const dev = a.developer;
  const size = a.sizeBytes == null ? "未知" : formatBytes(a.sizeBytes);
  const languages = a.languages.join("、") || "未知";
  const compat = a.compatibility;
  const stats = [
    ["版本", a.version],
    ["开发者", dev?.displayName],
    ["类别", a.category],
    ["语言", languages],
    ["大小", size],
  ];
  const info = [
    [
      "提供者",
      dev?.website ? (
        <a href={dev.website}>{dev.displayName}</a>
      ) : (
        dev?.displayName
      ),
    ],
    ["大小", size],
    ["类别", a.category],
    [
      "兼容性",
      compat && (
        <details>
          <summary className="flex cursor-pointer items-center gap-1">
            {compat.compatible ? "可在此核心上使用" : "与此核心不兼容"}
            <ChevronDown size={14} />
          </summary>
          {formatCompatibilityLine(compat).map(
            (line) =>
              line && (
                <p className="mt-2" key={line}>
                  {line}
                </p>
              ),
          )}
        </details>
      ),
    ],
    ["语言", languages],
    ["开源协议", a.license],
    ["版权", a.copyright],
    ["签名信息", a.signingKid],
  ] as const;
  return (
    <>
      <Link href={root} className="inline-flex items-center gap-2 text-sm">
        <ArrowLeft size={16} />
        返回商店
      </Link>
      <article className="-mx-4 divide-y bg-card px-4 sm:-mx-6 sm:px-6">
        <header className="flex items-center gap-5 py-7">
          <Icon src={a.icon} large />
          <div className="min-w-0 space-y-2">
            <h1 className="text-2xl font-semibold sm:text-3xl">{a.name}</h1>
            <p className="text-muted-foreground">{a.subtitle || a.summary}</p>
            <div className="flex flex-wrap items-center gap-3">
              {installed ? (
                <Link
                  className={action}
                  href={
                    installed === "active"
                      ? "/dashboard/apps/" + a.appId
                      : root + "/mine"
                  }
                >
                  {installed === "active" ? "打开" : "管理"}
                </Link>
              ) : compat?.compatible === false ? (
                <Button disabled>不兼容</Button>
              ) : (
                <Link className={action} href={root + "/sideload"}>
                  侧载安装
                </Link>
              )}
              <Badge>{tiers[a.trustTier]}</Badge>
            </div>
          </div>
        </header>
        <dl className="flex divide-x overflow-auto py-5 text-center tabular-nums">
          {stats.map(([key, value]) => (
            <div className="min-w-32 flex-1 px-3" key={key}>
              <dt className="text-xs text-muted-foreground">{key}</dt>
              <dd className="mt-1 font-medium">
                {value || "未知"}
                {key === "开发者" && dev?.verified && (
                  <BadgeCheck
                    aria-label="已认证"
                    className="ml-1 inline size-4"
                  />
                )}
              </dd>
            </div>
          ))}
        </dl>
        <section className="flex justify-between gap-4 py-7">
          <div>
            <h2 className="mb-3 text-xl font-semibold">新功能</h2>
            <p className="whitespace-pre-line text-sm">
              {a.releaseNotes || "暂无更新说明"}
            </p>
          </div>
          <div className="shrink-0 text-right text-sm">
            <button
              className="font-medium hover:underline"
              onClick={() => setHistory(true)}
            >
              版本历史记录
            </button>
            <p className="mt-2 text-muted-foreground">
              {a.updatedAt && a.updatedAt.slice(0, 10) + " · "}
              {a.version}
            </p>
          </div>
          <SideDrawer
            title="版本历史记录"
            open={history}
            onOpenChange={setHistory}
          >
            {!a.versionHistory.length && <p>暂无历史版本</p>}
            {a.versionHistory.map((v) => (
              <div className="space-y-2 border-b py-4" key={v.version}>
                <strong>{v.version}</strong> · {v.updatedAt.slice(0, 10)}
                <p className="whitespace-pre-line">{v.releaseNotes}</p>
              </div>
            ))}
          </SideDrawer>
        </section>
        {!!a.screenshots.length && <Preview images={a.screenshots} />}
        {a.privacy ? (
          <Privacy data={a.privacy} />
        ) : (
          <section className="py-7">
            <h2 className="text-xl font-semibold">App 隐私</h2>
            <p className="mt-3 text-muted-foreground">
              开发者尚未提供隐私信息。
            </p>
          </section>
        )}
        <section className="py-7">
          <h2 className="mb-5 text-xl font-semibold">信息</h2>
          <dl className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
            {info.map(([key, value]) => (
              <div key={key}>
                <dt className="text-sm text-muted-foreground">{key}</dt>
                <dd className="mt-1">{value || "未知"}</dd>
              </div>
            ))}
          </dl>
          <div className="mt-8 flex gap-5 text-sm underline">
            {dev && <a href={dev.privacyPolicyUrl}>隐私政策</a>}
            {(a.reportUrl || dev?.website) && (
              <a href={a.reportUrl || dev?.website}>报告问题</a>
            )}
          </div>
        </section>
      </article>
    </>
  );
}
