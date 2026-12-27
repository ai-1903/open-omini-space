"use client";

import { useRouter } from "next/navigation";
import * as React from "react";

import { Button } from "@/components/ui/button";
import { logoutAction } from "@/lib/actions/auth";
import { resendEmailVerificationAction } from "@/lib/actions/email";

/**
 * 等待验证页上的两个动作：重新发送验证信、退出登录。
 *
 *
 *  为什么两个都留（而且并排）
 *
 * 该页只有一条出路（验证）和一条退路（退出）。退路不能省：邮箱填错、或者根本
 * 收不到信的人，需要一个明确的方式离开该账号 —— 而不是只能关闭标签页。
 *
 * ── 为什么重发要原样显示服务端该句话
 * 限流有两档：60 秒冷却（等一会儿再点）与每日上限（今天到此为止）。两者的处置
 * 完全不同，抹成一句「发送失败」会让第二种人一直点下去。服务端已经把上述两句话
 * 分开写了，此处照搬。
 *
 * ── 为什么成功后不禁用按钮
 * 禁用会让「刚才该封实际没收到」的人找不到再发一次的入口（他分不清是冷却还是
 * 按钮坏了）。继续可点，限流由服务端判，界面上只说清楚结果。
 */
export function EmailPendingActions() {
  const router = useRouter();
  const [busy, setBusy] = React.useState<"resend" | "logout" | null>(null);
  const [feedback, setFeedback] = React.useState<{
    tone: "success" | "error";
    message: string;
  } | null>(null);
  const [sent, setSent] = React.useState(false);

  async function resend(): Promise<void> {
    setBusy("resend");
    setFeedback(null);

    try {
      const result = await resendEmailVerificationAction();

      if (!result.ok) {
        setFeedback({ tone: "error", message: result.message });
        return;
      }

      setSent(true);
      setFeedback({
        tone: "success",
        message: "验证邮件已重新发送。",
      });
    } finally {
      setBusy(null);
    }
  }

  async function logout(): Promise<void> {
    setBusy("logout");
    setFeedback(null);

    try {
      const result = await logoutAction();

      if (!result.ok) {
        setFeedback({ tone: "error", message: result.message });
        return;
      }

      /*
 退出之后回首页：该页对未登录访客会 redirect 到 `/login`，所以直接
 `refresh()` 会让用户落在登录页 —— 该是「刚退出」之后合理的位置，但
        `replace("/")` 更明确：首页对未登录访客是公开的，看得见站点还在。
      */
      router.replace("/");
      router.refresh();
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-col gap-2 sm:flex-row sm:justify-center">
        <Button
          type="button"
          onClick={() => void resend()}
          disabled={busy !== null}
        >
          {busy === "resend" ? "正在发送…" : sent ? "再次发送" : "重新发送"}
        </Button>
        <Button
          type="button"
          variant="outline"
          onClick={() => void logout()}
          disabled={busy !== null}
        >
          {busy === "logout" ? "正在退出…" : "退出登录"}
        </Button>
      </div>

      {feedback === null ? null : (
        <p
          role={feedback.tone === "error" ? "alert" : "status"}
          className={
            feedback.tone === "error"
              ? "text-xs leading-relaxed text-destructive"
              : "text-xs leading-relaxed text-muted-foreground"
          }
        >
          {feedback.message}
        </p>
      )}
    </div>
  );
}
