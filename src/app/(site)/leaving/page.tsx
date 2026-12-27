import { noindexRobots } from "@/lib/seo/indexable";
import type { Metadata } from "next";
import Link from "next/link";
import { ExternalLinkIcon, ShieldAlertIcon } from "lucide-react";

import { OutboundContinue } from "@/components/outbound-continue";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { decideOutboundFor } from "@/lib/outbound-policy";

/**
 * 站外链接的中转页。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它在这条链路上的位置
 * ══════════════════════════════════════════════════════════════════════════
 * 站内的每一处外链都指到 `?to=<目标>`，由这一页决定放行还是拦下。它**不是**每个
 * 链接上各挂一次提示 —— 那样的话同一个地址会被解释几十遍，而改名、改名单之后
 * 那些解释全部过期。判定只在这里发生一次，链接那边只负责把它指过来。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠️ 它是一个**开放重定向端点**，而且这是它的用途
 * ══════════════════════════════════════════════════════════════════════════
 * 「把用户送到 `?to=` 指定的地址去」与开放重定向在行为上逐字相同。区别在**谁在
 * 给这个地址**：这里只从本站自己的页面收到它，而且下面两道检查挡在中间。
 *
 * 所以 `safeTarget()` 是这一页最要紧的一段，它只有一条规则：**认不出的方案一律
 * 拒绝，绝不渲染**。少了它，`?to=javascript:...` 会被原样放进 `href` —— 而那是
 * 一个能在本站源上执行代码的链接。React 会转义引号，转义挡不住这一条：
 * `javascript:` 不需要引号就能生效。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  不做 Cookie 缓存
 * ══════════════════════════════════════════════════════════════════════════
 * 「这个域名已经问过了，别再问」是一种很自然、也很容易做出来的优化。不做它，是因为
 * 它会把黑名单变成一份**迟到的**名单：站主把一个域名加进去之后，所有在此前点过它的人
 * 在缓存过期前照旧放行。而这件事没有报错、界面上也看不出区别，站主只会觉得
 * 「我明明加了，还是能跳」。
 *
 * 代价是每次点击多一次服务端判定。那个判定读的是已经 `cache()` 过的一份设置，
 * 不查库。
 */

export const metadata: Metadata = {
  title: "站外链接",
  /*
    ⚠️ `noindex` 与 `nofollow` 都要。

    这一页的内容对每个 `?to=` 都不同，而搜索引擎能顺着站内任意什么看到它 ——
    于是它可以变成一组「本站承认的站外地址」的索引。这是本站最不该被收录的一页。
  */
  robots: noindexRobots(),
};

/**
 * 参数变成可以安全渲染的地址。认不出返回 `null`。
 *
 * ⚠️ **只放行 http 与 https。** 白名单，不是黑名单 —— 见文件头。这里不放行
 * `mailto:` / `tel:` 之类的方案，虽然它们是安全的：那类地址**根本不会指向这一页**
 * （判定给它们的是 `native`，链接原样交给浏览器），所以落在这一页上的它们只可能是
 * 手工构造的，而那时拒绝是唯一说得过去的行为。
 */
function safeTarget(raw: string): string | null {
  try {
    const url = new URL(raw);

    if (url.protocol !== "http:" && url.protocol !== "https:") return null;

    return url.toString();
  } catch {
    // 相对地址（`/posts/x`）也落在这里。站内链接不走中转页，见文件头。
    return null;
  }
}

/** 目标地址那一段。主机名一行、完整地址一行。 */
function TargetBox({ target }: { target: string }) {
  /*
    ⚠️ 完整地址原样显示，不截断到只剩主机名。

    用户判断「要不要继续」靠的是完整地址 —— `github.com` 与
    `github.com.evil.test` 的区别全在后半截上，而它们在只看主机名时**几乎一样**。
    所以主机名那一行负责让人一眼认出「是不是我认识的地方」，下面那行负责让人
    核实。
  */
  const host = new URL(target).hostname;

  return (
    <div className="rounded-lg border border-border bg-muted/40 px-3 py-2.5 text-left">
      <p className="truncate text-sm font-medium">{host}</p>
      <p className="mt-0.5 break-all font-mono text-xs leading-relaxed text-muted-foreground">
        {target}
      </p>
    </div>
  );
}

/** 这一页的外壳。三种结果共用，差别只在图标、文案与下面那排按钮。 */
function Frame({
  icon,
  title,
  description,
  children,
}: {
  icon: React.ReactNode;
  title: string;
  description: string;
  children: React.ReactNode;
}) {
  return (
    <div className="mx-auto flex min-h-[60vh] w-full max-w-md items-center px-4">
      <Card className="w-full">
        <CardContent className="space-y-4 py-10 text-center">
          <div className="flex justify-center text-muted-foreground">{icon}</div>
          <h1 className="text-lg font-semibold tracking-tight">{title}</h1>
          <p className="text-sm leading-relaxed text-muted-foreground">{description}</p>
          {children}
        </CardContent>
      </Card>
    </div>
  );
}

export default async function LeavingPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const target = safeTarget(typeof params.to === "string" ? params.to : "");

  if (target === null) {
    return (
      <Frame
        icon={<ShieldAlertIcon className="size-6" />}
        title="认不出这个地址"
        description="它可能不完整，或者不是本站能转达的地址类型。"
      >
        <div className="pt-2">
          <Button nativeButton={false} render={<Link href="/" />}>
            回到首页
          </Button>
        </div>
      </Frame>
    );
  }

  const decision = await decideOutboundFor(target);

  /*
    ⚠️ 只有 `block` 走拦截那一支，其余全部继续。

    `allow` 是放行；`internal` 与 `native` 是**不该出现在这一页**的两种 —— 前者的
    链接根本不会指过来，后者交给浏览器。它们落到这里只可能是有人手工构造了地址，
    而那时把用户送到他要求去的地方，比多给一个错误页面好。

    `disabled`（功能关着）也继续：开关管的是「链接要不要经过这一页」，不管「这一页
    存不存在」。已经打开的旧标签页里那些指向中转页的链接，不该因为站主关掉了功能
    而变成一堵墙。
  */
  if (decision.kind === "block") {
    return (
      <Frame
        icon={<ShieldAlertIcon className="size-6" />}
        title="已阻止前往这个地址"
        description="本站的拦截名单上有这个站点，因此不会把你送过去。"
      >
        <TargetBox target={target} />
        <div className="pt-2">
          <Button variant="outline" nativeButton={false} render={<Link href="/" />}>
            回到首页
          </Button>
        </div>
      </Frame>
    );
  }

  return (
    <Frame
      icon={<ExternalLinkIcon className="size-6" />}
      title="即将前往站外"
      description="下面的地址由其它站点提供，不在本站的管理范围之内。"
    >
      <TargetBox target={target} />
      {/*
        ⚠️ 自动继续只是**省一次点击**，真正的那条路是下面这个按钮。

        禁用脚本、或者脚本还没跑起来时，用户靠的就是它。所以它必须是一个真的
        `<a href>`，而不是一个 `onClick` 里调 `location` 的东西。
      */}
      <OutboundContinue to={target} />
      <div className="flex justify-center pt-2">
        <Button nativeButton={false} render={<a href={target} rel="noopener noreferrer" />}>
          继续前往
        </Button>
      </div>
    </Frame>
  );
}
