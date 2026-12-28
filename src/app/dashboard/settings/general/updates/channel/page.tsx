import type { Metadata } from "next";
import { buttonVariants } from "@/components/ui/button";
import { redirectToLogin, requireEditor } from "@/lib/auth/guard";
import { APP_VERSION } from "@/lib/version";

const repositoryUrl = "https://github.com/ai-1903/open-omini-space";

export const metadata: Metadata = { title: "Omini Space Community" };

export default async function UpdateChannelRoutePage() {
  const auth = await requireEditor("admin");
  if (!auth.ok) redirectToLogin();

  return (
    <div className="mx-auto w-full max-w-2xl space-y-6">
      <header>
        <h1 className="text-xl font-semibold tracking-tight">Omini Space Community</h1>
        <p className="mt-1 text-sm text-muted-foreground">开放透明，由你掌控。</p>
      </header>

      <p className="text-sm leading-relaxed">
        你正在运行 <strong>Omini Space Community</strong> —— 一套面向个人与创作者的独立空间系统。社区版提供核心的创作、媒体、站内搜索与统一身份能力，代码公开透明，便于审阅、部署与长期自托管。
      </p>

      <section className="space-y-3">
        <h2 className="text-base font-semibold">关于更新</h2>
        <p className="text-sm leading-relaxed text-muted-foreground">
          社区版不提供自动在线升级服务。你可以随时前往官方代码仓库获取最新稳定版本、查阅变更日志，并按照部署文档完成更新。
        </p>
        <div className="flex flex-wrap gap-2">
          <a
            className={buttonVariants({ size: "lg" })}
            href={repositoryUrl}
            target="_blank"
            rel="noopener noreferrer"
          >
            前往代码仓库
          </a>
          <a
            className={buttonVariants({ variant: "secondary", size: "lg" })}
            href={`${repositoryUrl}/blob/main/docs/DEPLOYMENT.md`}
            target="_blank"
            rel="noopener noreferrer"
          >
            查看部署与更新指南
          </a>
        </div>
      </section>

      <footer className="border-t pt-4 text-xs leading-relaxed text-muted-foreground">
        当前版本：{APP_VERSION}-community · 许可声明：源码公开，保留所有权利（All Rights Reserved）
      </footer>
    </div>
  );
}
