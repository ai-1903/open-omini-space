"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";

import { loginPageHref } from "@/lib/auth/login-next";
import type { ClientChallenge } from "@/lib/security/challenge";

/*
  同意页的「还没登录」态。

  为什么送去独立登录页，而不是就地弹登录框：授权与 SSO 一类流程不经过站点主页，
  链路要从外部地址回到本站，登录窗的交互形态在其中不成立。判定由服务端的
  `resolveLoginEntry("flow")` 给出，恒为独立登录页。

  返回同意屏靠 `next`：授权流程的中途是最容易丢用户的地方。登录页把 `next` 带回来，
  登录成功后整页回到同意屏；不带的话，用户会落到首页，而回来的链接是一条又长又难看
  的 authorize 地址，多半就找不回来了。

  两个 challenge 参数：登录改走独立登录页之后，本组件不再渲染验证控件；参数由
  同意页传入并由登录页在服务端重新计算。类型里保留，是为了不逼调用点改动。
*/

export function ConsentSignIn({
  appName,
}: {
  appName: string;
  loginChallenge?: ClientChallenge | null;
  registerChallenge?: ClientChallenge | null;
}) {
  const searchParams = useSearchParams();
  const query = searchParams.toString();
  const next = query === "" ? "/identity/consent" : `/identity/consent?${query}`;

  return (
    <div className="w-full max-w-sm rounded-2xl border border-border/70 bg-background p-6 text-center shadow-sm">
      <h1 className="text-lg font-semibold tracking-tight">请先登录</h1>

      <p className="mt-2 text-sm text-muted-foreground">
        <span className="font-medium text-foreground">{appName}</span>{" "}
        想要访问你的账号。登录之后你会回到这里，决定要不要允许。
      </p>

      <Link
        href={loginPageHref(next)}
        className="mt-6 block w-full rounded-lg bg-primary px-4 py-2 text-center text-sm font-medium text-primary-foreground hover:opacity-90"
      >
        登录
      </Link>
    </div>
  );
}
