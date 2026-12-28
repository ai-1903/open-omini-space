import { Button } from "@/components/ui/button";
import { APP_VERSION } from "@/lib/version";

const REPOSITORY_URL = "https://github.com/ai-1903/open-omini-space";
const DEPLOYMENT_GUIDE_URL = `${REPOSITORY_URL}/blob/main/docs/DEPLOYMENT.md`;

/** 社区版「通用 → 软件更新」面板，展示版本与官方代码仓库入口。 */
export async function UpdatesPanel() {
  return (
    <div className="mx-auto w-full max-w-2xl space-y-8 py-4">
      <header className="space-y-2">
        <h1 className="text-2xl font-semibold tracking-tight">
          Omini Space Community
        </h1>
        <p className="text-base text-muted-foreground">开放透明，由你掌控。</p>
      </header>

      <div className="space-y-4 text-sm leading-relaxed text-muted-foreground">
        <p>
          你正在运行 Omini Space Community —— 一套面向个人与创作者的独立空间系统。
          社区版提供核心的创作、媒体、站内搜索与统一身份能力，代码公开透明，便于审阅、部署与长期自托管。
        </p>

        <section className="space-y-1.5">
          <h2 className="text-sm font-medium text-foreground">关于更新</h2>
          <p>
            社区版不提供自动在线升级服务。你可以随时前往官方代码仓库获取最新稳定版本、查阅变更日志，并按照部署文档完成更新。
          </p>
        </section>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <Button
          nativeButton={false}
          render={
            <a
              href={REPOSITORY_URL}
              target="_blank"
              rel="noopener noreferrer"
            />
          }
        >
          前往代码仓库
        </Button>
        <Button
          variant="outline"
          nativeButton={false}
          render={
            <a
              href={DEPLOYMENT_GUIDE_URL}
              target="_blank"
              rel="noopener noreferrer"
            />
          }
        >
          查看部署与更新指南
        </Button>
      </div>

      <footer className="border-t pt-4 text-xs text-muted-foreground">
        当前版本：{APP_VERSION}-community · 许可声明：源码公开，保留所有权利（All Rights Reserved）
      </footer>
    </div>
  );
}
