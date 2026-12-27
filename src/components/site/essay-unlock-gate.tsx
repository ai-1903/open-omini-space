"use client";

import { ArrowLeftIcon, CheckIcon, LockIcon } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import * as React from "react";
import { useActionState } from "react";

import { Markdown } from "@/components/markdown";
import { ContentBody } from "@/components/site/content-body";
import { LinkIconScope } from "@/components/site/link-icon-scope";
import { ShareButton } from "@/components/site/share-button";
import { Button } from "@/components/ui/button";
import { submitEssayUnlock } from "@/lib/actions/essay-unlock";
import type { UnlockedEssayPayload } from "@/lib/data/essay-read";
import type { EssayGateHeader } from "@/lib/services/essay-gate";

/**
 * 私密随笔的密码门 + 就地展开。
 *
 * 锁态首屏由 401 页面下发，只包含公开的标题与门头；验证通过后 action 才返回正文。
 * 表单直接绑定服务端 action（useActionState），无 JS 或未水合时也会以 POST 提交，
 * 不会把密码带入地址栏。正文按 height / opacity 在约 240ms 内就地展开。
 */

function errorMessage(code: string): string {
  switch (code) {
    case "VALIDATION":
      return "请输入访问密码";
    case "RATE_LIMITED":
      return "尝试过于频繁，请稍后再试";
    case "FORBIDDEN":
      return "密码不正确";
    default:
      return "验证失败，请稍后重试";
  }
}

export function EssayUnlockGate({ header }: { header: EssayGateHeader }) {
  const router = useRouter();
  const [state, formAction, pending] = useActionState(
    submitEssayUnlock.bind(null, { for: header.slug }),
    null,
  );

  const payload: UnlockedEssayPayload | null =
    state && state.ok ? state.data : null;
  const error = state && !state.ok ? errorMessage(state.code) : null;

  const inputRef = React.useRef<HTMLInputElement>(null);
  const revealRef = React.useRef<HTMLDivElement>(null);
  const headingRef = React.useRef<HTMLHeadingElement>(null);
  const refreshRequestedRef = React.useRef(false);

  const title = header.title.trim() || "私密随笔";

  // 展开过渡结束后再触发软刷新，由服务端渲染完整详情页；只触发一次。
  const requestDetailRefresh = React.useCallback(() => {
    if (refreshRequestedRef.current) return;
    refreshRequestedRef.current = true;
    React.startTransition(() => {
      router.refresh();
    });
  }, [router]);

  // 错误出现后把焦点交回密码输入框，方便直接重试。
  React.useEffect(() => {
    if (state && !state.ok) inputRef.current?.focus();
  }, [state]);

  // 成功展开后把焦点移到正文标题，不改变当前滚动位置。
  React.useEffect(() => {
    if (!payload) return;
    headingRef.current?.focus({ preventScroll: true });
  }, [payload]);

  React.useLayoutEffect(() => {
    if (!payload) return;
    const element = revealRef.current;
    if (!element) return;

    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      element.style.height = "auto";
      element.style.opacity = "1";
      requestDetailRefresh();
      return;
    }

    element.style.height = "0px";
    element.style.opacity = "0";

    // 过渡被系统或浏览器跳过时的兜底，避免停在预览态不再接管详情页。
    const fallback = window.setTimeout(requestDetailRefresh, 320);
    const frame = window.requestAnimationFrame(() => {
      element.style.height = `${element.scrollHeight}px`;
      element.style.opacity = "1";
    });

    return () => {
      window.cancelAnimationFrame(frame);
      window.clearTimeout(fallback);
    };
  }, [payload, requestDetailRefresh]);

  function handleRevealTransitionEnd(
    event: React.TransitionEvent<HTMLDivElement>,
  ) {
    if (event.propertyName === "height" && revealRef.current) {
      revealRef.current.style.height = "auto";
      requestDetailRefresh();
    }
  }

  return (
    <>
      <Link href="/essays" className="essay-back-link">
        <ArrowLeftIcon className="size-3.5" aria-hidden />
        全部随笔
      </Link>

      {payload ? (
        <div
          ref={revealRef}
          className="essay-unlock-reveal"
          onTransitionEnd={handleRevealTransitionEnd}
        >
          <article>
            <header className="essay-message-head">
              {header.sender || header.recipient ? (
                <div className="essay-message-from">
                  {header.sender ? <p>From {header.sender}</p> : null}
                  {header.recipient ? <p>To {header.recipient}</p> : null}
                </div>
              ) : null}

              <h1
                ref={headingRef}
                tabIndex={-1}
                className="essay-unlock-heading text-3xl font-semibold tracking-tight text-balance sm:text-4xl"
              >
                {title}
              </h1>

              <p
                className="essay-unlock-status"
                role="status"
                aria-live="polite"
              >
                <CheckIcon className="size-3.5" aria-hidden />
                已验证
              </p>
            </header>

            <div className="essay-message-body reading-font">
              <LinkIconScope>
                {payload.contentFormat === "lexical" ? (
                  <ContentBody document={payload.content} />
                ) : (
                  <Markdown content={payload.content} />
                )}
              </LinkIconScope>
            </div>

            <footer className="essay-message-footer">
              <Link href="/essays" className="essay-footer-link">
                <ArrowLeftIcon className="size-3.5" aria-hidden />
                返回全部随笔
              </Link>

              <ShareButton
                variant="pill"
                labels={{ idle: "分享", active: "已复制链接" }}
                path={`/essays/${header.slug}`}
                title={title}
              />
            </footer>
          </article>
        </div>
      ) : (
        <section className="essay-gate-card" aria-labelledby="essay-gate-title">
          <h1 className="essay-gate-title" id="essay-gate-title">
            {title}
          </h1>
          <p className="essay-gate-desc">输入访问密码以查看内容。</p>

          <form
            className="mt-6"
            action={formAction}
            method="post"
            noValidate
          >
            <div
              className="essay-gate-field"
              data-invalid={error ? "true" : undefined}
            >
              <LockIcon
                className="size-3.5 shrink-0 text-muted-foreground"
                aria-hidden
              />
              <input
                ref={inputRef}
                id="essay-gate-password"
                name="password"
                type="password"
                autoFocus
                autoComplete="off"
                data-1p-ignore
                aria-label="访问密码"
                placeholder="访问密码"
                aria-invalid={error ? true : undefined}
                aria-describedby={error ? "essay-gate-error" : undefined}
                className="essay-gate-input"
              />
            </div>

            <p
              id="essay-gate-error"
              className="essay-gate-error"
              role="alert"
              aria-live="polite"
            >
              {error ?? ""}
            </p>

            <Button
              type="submit"
              size="lg"
              disabled={pending}
              className="mt-2 h-11 w-full rounded-xl"
            >
              {pending ? "验证中…" : "解锁"}
            </Button>
          </form>
        </section>
      )}
    </>
  );
}
