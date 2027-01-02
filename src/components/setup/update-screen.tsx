"use client";

import { ArrowLeftIcon, ArrowRightIcon, CheckIcon, Loader2Icon, SparklesIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import * as React from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";

import { BrandMark } from "@/components/brand-mark";
import { useToast } from "@/components/feedback/toast";
import { Button } from "@/components/ui/button";
import { completeUpdateScreenAction } from "@/lib/actions/update-screen";
import { PROJECT_NAME } from "@/lib/brand";
import { EASE, motionDurationMs } from "@/lib/motion";
import type { ReleaseScreenNote } from "@/lib/update/release-screen";

const ENTER_S = motionDurationMs("--duration-base", 200) / 1000;
const EXIT_S = motionDurationMs("--duration-instant", 100) / 1000;

export function UpdateScreenClient({
  note,
  licenseNode,
  nextPath,
}: {
  note: ReleaseScreenNote;
  licenseNode: React.ReactNode | null;
  nextPath: string;
}) {
  const router = useRouter();
  const toast = useToast();
  const reduceMotion = useReducedMotion();
  const [step, setStep] = React.useState<1 | 2>(1);
  const [submitting, setSubmitting] = React.useState(false);

  async function handleConfirmLicense() {
    setSubmitting(true);
    try {
      const result = await completeUpdateScreenAction();
      if (!result.ok) {
        toast.error("确认失败", result.message);
        return;
      }
      router.replace(nextPath);
      router.refresh();
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="relative flex min-h-dvh w-full flex-col bg-card text-foreground dark:bg-background">
      <div
        aria-hidden
        className="pointer-events-none fixed inset-x-0 top-0 h-80 bg-[radial-gradient(ellipse_60%_50%_at_50%_0%,color-mix(in_oklch,var(--chart-editorial)_8%,transparent),transparent_72%)]"
      />

      <header className="sticky top-0 z-20 flex h-16 w-full items-center justify-between gap-4 border-b border-border/50 bg-card/85 px-6 backdrop-blur-md sm:px-10 dark:bg-background/85">
        <div className="flex min-w-0 items-center gap-2.5">
          <BrandMark className="size-6 shrink-0 text-foreground" />
          <span className="truncate text-sm font-semibold tracking-tight">
            {PROJECT_NAME}
          </span>
          <span className="hidden h-3.5 w-px bg-border sm:inline-block" aria-hidden />
          <span className="hidden text-xs text-muted-foreground sm:inline">
            版本更新向导
          </span>
        </div>

        <div className="flex items-center gap-3">
          <span className="text-xs font-medium tabular-nums text-muted-foreground">
            {step} / 2
          </span>
          <div className="hidden items-center gap-1 sm:flex" aria-hidden>
            <span
              className={`block h-1 rounded-full transition-all ${
                step === 1 ? "w-5 bg-primary" : "w-2.5 bg-foreground/65"
              }`}
            />
            <span
              className={`block h-1 rounded-full transition-all ${
                step === 2 ? "w-5 bg-primary" : "w-2.5 bg-border"
              }`}
            />
          </div>
        </div>
      </header>

      <main className="relative z-10 mx-auto flex w-full max-w-2xl flex-1 flex-col justify-center px-6 py-12 sm:px-8 sm:py-16">
        <AnimatePresence mode="wait" initial={false}>
          {step === 1 ? (
            <motion.div
              key="summary"
              initial={{ opacity: 0, x: reduceMotion ? 0 : -16 }}
              animate={{
                opacity: 1,
                x: 0,
                transition: { duration: reduceMotion ? 0 : ENTER_S, ease: EASE.entrance },
              }}
              exit={{
                opacity: 0,
                x: reduceMotion ? 0 : -16,
                transition: { duration: reduceMotion ? 0 : EXIT_S, ease: EASE.exit },
              }}
            >
              <div className="mb-8 border-b border-border/60 pb-6">
                <span className="inline-flex items-center gap-1.5 rounded-full border border-primary/25 bg-primary/8 px-2.5 py-0.5 text-xs font-medium text-primary tabular-nums">
                  <SparklesIcon className="size-3" aria-hidden />
                  v{note.version}
                </span>
                <h1 className="mt-3 text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">
                  {note.title}
                </h1>
                <p className="mt-2.5 text-sm leading-relaxed text-muted-foreground sm:text-[15px]">
                  {note.subtitle}
                </p>
              </div>

              <ul className="space-y-3">
                {note.highlights.map((item) => (
                  <li
                    key={item.title}
                    className="rounded-xl border border-border bg-card p-4"
                  >
                    <p className="text-sm font-medium text-foreground">{item.title}</p>
                    <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                      {item.description}
                    </p>
                  </li>
                ))}
              </ul>

              <div className="mt-8 flex items-center justify-end border-t border-border/50 pt-6">
                <Button type="button" onClick={() => setStep(2)}>
                  继续
                  <ArrowRightIcon data-icon="inline-end" />
                </Button>
              </div>
            </motion.div>
          ) : (
            <motion.div
              key="license"
              initial={{ opacity: 0, x: reduceMotion ? 0 : 16 }}
              animate={{
                opacity: 1,
                x: 0,
                transition: { duration: reduceMotion ? 0 : ENTER_S, ease: EASE.entrance },
              }}
              exit={{
                opacity: 0,
                x: reduceMotion ? 0 : 16,
                transition: { duration: reduceMotion ? 0 : EXIT_S, ease: EASE.exit },
              }}
            >
              <div className="mb-6 border-b border-border/60 pb-5">
                <h1 className="text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">
                  用户许可证
                </h1>
                <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
                  请查阅并确认 {PROJECT_NAME} 用户许可证条款，点击继续即可进入后台。
                </p>
              </div>

              <div className="max-h-[48dvh] overflow-y-auto rounded-xl border border-border bg-card p-5 text-sm leading-relaxed">
                {licenseNode ?? (
                  <p className="text-xs text-muted-foreground">
                    当前无法拉取在线许可证全文；继续使用即表示您同意沿用最新版 {PROJECT_NAME} 用户许可证条款。
                  </p>
                )}
              </div>

              <div className="mt-8 flex items-center gap-3 border-t border-border/50 pt-6 max-sm:grid max-sm:grid-cols-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setStep(1)}
                  disabled={submitting}
                >
                  <ArrowLeftIcon data-icon="inline-start" />
                  返回
                </Button>
                <Button
                  type="button"
                  className="sm:ml-auto"
                  disabled={submitting}
                  onClick={() => void handleConfirmLicense()}
                >
                  {submitting ? (
                    <Loader2Icon className="animate-spin" data-icon="inline-start" />
                  ) : (
                    <CheckIcon data-icon="inline-start" />
                  )}
                  {submitting ? "正在进入…" : "继续"}
                </Button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </main>

      <footer className="relative z-10 mx-auto flex w-full max-w-2xl items-center justify-between gap-4 px-6 py-6 text-xs text-muted-foreground sm:px-8">
        <span>更新已完成，数据库与安全配置均已就绪</span>
        <span className="tabular-nums">v{note.version}</span>
      </footer>
    </div>
  );
}
