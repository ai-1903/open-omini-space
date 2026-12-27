"use client";

import {
  ArrowLeftIcon,
  CalendarDaysIcon,
  CheckIcon,
  DownloadIcon,
  ExternalLinkIcon,
  Loader2Icon,
  SendIcon,
  Trash2Icon,
  UndoIcon,
  UploadIcon,
  WandSparklesIcon,
} from "lucide-react";
import type { LexicalEditor } from "lexical";
import Link from "next/link";
import { useRouter } from "next/navigation";
import * as React from "react";

import { ArticleSettings } from "@/components/editor/article-settings";
import {
  applyReviewSuggestion,
  DIGEST_SLUG_TAKEN_MESSAGE,
  DigestFieldButton,
  DigestFieldNotice,
  ReviewPanel,
  selectReviewTarget,
  useDigest,
  useReview,
  type DigestField,
  type DigestWriteResult,
  type ReviewSuggestion,
} from "@/components/editor/ai/entry";
import { pushContentUpdateAction } from "@/lib/actions/realtime";
import { RichTextEditor } from "@/components/editor/rich-text-editor";
import {
  SaveIndicator,
  type SaveState,
} from "@/components/editor/save-indicator";
import { useModal } from "@/components/feedback/modal";
import { useToast } from "@/components/feedback/toast";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { FILL_PREVIEW_LENGTH } from "@/components/editor/seo-section";
import { useEditorToolbar } from "@/hooks/use-editor-toolbar";
import {
  createArticleAction,
  deleteArticleAction,
  patchArticleAction,
  setArticleStatusAction,
} from "@/lib/actions/articles";
import type { Article, ArticleStatus, Media } from "@/lib/db/schema";
import { truncateText } from "@/lib/excerpt";
import { $buildAiTextContext, $readAiContextText } from "@/lib/lexical/ai-context";
import { $readReviewBlocks } from "@/lib/lexical/review-nodes";
import { collectPlainText, firstBlockText } from "@/lib/lexical/plain-text";
import { EMPTY_DOCUMENT } from "@/lib/lexical/config";
import { exportMarkdownFile, importMarkdownFile } from "@/lib/lexical/transfer";
import type { CategoryNode } from "@/lib/services/categories";
import {
  MAX_EXCERPT_LENGTH,
  MAX_TITLE_LENGTH,
  slugFromNow,
  slugify,
} from "@/lib/validation/articles";
import { cn } from "@/lib/utils";
import { formatDate, type TimeContext } from "@/lib/time";

/**
 * 文章编辑器：把 `RichTextEditor`（通用的写作面板）与文章特有的字段、
 * 保存策略、发布操作组合起来。
 *
 * 它住在 `components/editor/` 而不是 `components/dashboard/`，路由也是独立的
 * `/dashboard/editor/<id>` —— 编辑器是一个可以挂到任意页面的模块，不是文章
 * 列表的下级页面。写作面板本身（`rich-text-editor.tsx`）对「文章」一无所知，
 * 换个页面、换个后端保存逻辑都能直接用。
 *
 * 版面自上而下：
 *   1. 标题与 slug —— 全宽，永远可见
 *   2. 编写/预览切换行
 *   3. 正文 —— 占满主区域，工具栏展开时右侧留出内边距
 *   4. 右侧悬浮工具栏 —— 摘要、状态、删除（可折叠）
 *
 * 标题和 slug 放在顶部的理由：它们是每篇文章必然会改的两个字段，收进折叠
 * 面板意味着每次改标题都要先展开一次，这个代价远大于它省下的空间。
 *
 * 工具栏的折叠开关长在顶栏（见 `dashboard-shell.tsx`），状态通过
 * `useEditorToolbar` 与本组件共享。
 *
 * 保存模型（**新建与已有文章不一样**）：
 *
 *   已有文章：
 *     - 正文   → 停止输入 1.5 秒后自动保存，失焦时也存
 *     - 标题/slug → 失焦时保存
 *     - 摘要、状态 → 只改本地，等右侧那个保存按钮
 *   新建（还没创建过）：
 *     - **一律不自动保存**，全部等保存按钮 —— 那时保存等于创建，而标题还是空的，
 *       自动保存只会每 1.5 秒发一次注定失败的请求。见正文 debounce 那一段。
 *
 * 每次保存都有 Toast 反馈；保存失败时字段保持「未保存」状态，下次失焦会重试，
 * 而不是把这次编辑悄悄丢掉。
 */

/**
 * 状态的两个选项。
 *
 * 提出来是因为它要出现在两个地方：`SelectContent` 里渲染成条目，同时整份交给
 * `Select.Root` 的 `items` —— 后者才是收起态能显示中文的原因。分开写两份就会漂移，
 * 而漂移的表现是「打开时是中文、收起后变成 draft」，一个很难归因的症状。
 */
const STATUS_OPTIONS = [
  { value: "draft", label: "草稿 — 不公开" },
  { value: "published", label: "已发布 — 公开可见" },
] as const;

export function ArticleEditor({
  article,
  categoryTree,
  initialCategoryIds,
  initialTags,
  initialRelated,
  albumItems,
  initialCover = null,
  albumTotal,
  time,
  siteTitle,
}: {
  /**
   * 要编辑的文章；`null` 表示尚未落库。
   *
   * 正常入口（`dashboard/editor/new`）在服务端渲染期间就建好草稿并把 id 带进来，
   * 侧栏的封面 / 分类 / 标签因此立即可用。`null` 只出现在创建失败的回退路径上：
   * 编辑器仍可写，保存时再创建（见 `save` 的新建分支）。
   */
  article: Article | null;
  categoryTree: readonly CategoryNode[];
  initialCategoryIds: readonly string[];
  initialTags: readonly string[];
  initialRelated: readonly Article[];
  albumItems: readonly Media[];
  initialCover?: Media | null;
  albumTotal: number;
  /** 站点名。SEO 标题由它与文章标题拼出来。 */
  siteTitle: string;
  /** 时间格式化上下文。见 `ArticleSettings` 里那段说明。 */
  time: TimeContext;
}) {
  const toast = useToast();
  const modal = useModal();
  const router = useRouter();

  /*
    ⚠️ 它在保存成功后**会变**（新建那次保存拿到 id 之后），所以必须是 state，
    不能是「本页面不会切换文章」的那个常量 —— 那句话在新建模式下不成立。
  */
  const [articleId, setArticleId] = React.useState<string | null>(
    article?.id ?? null,
  );
  const isNew = articleId === null;

  const [title, setTitle] = React.useState(article?.title ?? "");
  const [slug, setSlug] = React.useState(article?.slug ?? "");
  const [excerpt, setExcerpt] = React.useState(article?.excerpt ?? "");
  const [content, setContent] = React.useState(
    article?.content ?? EMPTY_DOCUMENT,
  );
  const [status, setStatus] = React.useState<ArticleStatus>(
    article?.status ?? "draft",
  );
  const [publishedAt, setPublishedAt] = React.useState(
    article?.publishedAt ?? null,
  );

  // 与顶栏那个开关共享同一份状态（见 hooks/use-editor-toolbar.ts）。
  const toolbarOpen = useEditorToolbar();
  const [saveState, setSaveState] = React.useState<SaveState>("idle");

  // 与上一次服务端确认的内容是否有差异，用于「离开前提醒」和未保存指示。
  const [dirty, setDirty] = React.useState(false);

  /*
    右侧工具栏那一份草稿的状态。

    ⚠️ 与上面那个 `dirty` **分开两个 state**，不是随手加的：正文那个由输入事件置位，
    而它由保存按钮置位 / 清除。合成一个的话，「保存完了但正文又改了一个字」与
    「正文没动、只是工具栏里改了封面」会走到同一条路上 —— 前者不该清掉后者。

    下面 `hasUnsaved` 是两者或起来的结果，指示器与拦截都用它。
  */
  const [metaDirty, setMetaDirty] = React.useState(false);
  const [externalFreePreview, setExternalFreePreview] = React.useState<{
    count: number;
    token: number;
  } | null>(null);
  const handleStartPayAtBlock = React.useCallback((blockIndex: number) => {
    setExternalFreePreview((prev) => ({
      count: blockIndex,
      token: (prev?.token ?? 0) + 1,
    }));
  }, []);

  /**
   * 右侧工具栏的提交入口。
   *
   * 那块面板的草稿住在 `ArticleSettings` 里（控件与它一一对应），而「什么时候提交」
   * 是这一层的事 —— 保存按钮在这里。中间那一层就是这个 ref，与 `onEditorReady`
   * （编辑器把自己交给这一层）同一条形状。
   *
   * ⚠️ 初值 `null`：第一次渲染时子组件还没注册。`saveEverything` 里用 `?.()` 调用，
   * 而那时它一定已经注册过了（点击发生在挂载之后）。
   */
  const metaCommitRef = React.useRef<(() => Promise<boolean>) | null>(null);

  /**
   * 「有还没落库的东西」—— 指示器、离开前的浏览器拦截、以及新建时那次「先存再走」
   * 的询问都读它。
   *
   * ⚠️ 它是**算出来的**，不是一个自己维护的 state。维护一个的话，两边都可能忘记
   * 置位或复位：工具栏改完封面清掉它，而正文那边还在写 —— 那种漏掉不会报错，
   * 只会让作者在某一次关页面时丢掉东西。
   */
  const hasUnsaved = dirty || metaDirty;

  /*
    服务端当前记着的发布状态。

    右侧工具栏的那个下拉框只改本地 state（见保存按钮那一段），所以 `status`
    会先于数据库变化。判断「状态到底改了没有」得拿这个 ref 比，不能拿 state 比。
  */
  const lastSavedStatus = React.useRef<ArticleStatus>(article?.status ?? "draft");

  /*
    正文编辑器的实例，用来做导入导出 —— 那两个按钮在这一层（`LexicalComposer`
    外面），拿不到 context，所以由编辑器通过 `onEditorReady` 交出来。
  */
  const [editor, setEditor] = React.useState<LexicalEditor | null>(null);

  // slug 默认跟随标题，用户手动改过之后就不再联动。
  const [slugTouched, setSlugTouched] = React.useState(true);

  const [deleting, setDeleting] = React.useState(false);
  const [statusPending, setStatusPending] = React.useState(false);

  /* ---------------------------------------------------------------------- */
  /* 保存                                                                    */
  /* ---------------------------------------------------------------------- */

  /**
   * 持久化一个或多个字段。
   *
   * `patchArticleAction` 会先把补丁合并到数据库中的原记录再整体校验，因此
   * 只保存标题不会误清空正文。
   */
  const save = React.useCallback(
    async (
      patch: Parameters<typeof patchArticleAction>[1],
      /*
        `status` 只在新建分支生效：创建时写入的发布状态。
        已有文章改状态走 `handleStatusChange`，与本参数无关。
      */
      options?: { silent?: boolean; label?: string; status?: ArticleStatus },
    ) => {
      setSaveState("saving");

      try {
        /*
          ── 新建模式：这一次保存就是创建 ────────────────────────────────
          用本地 state 而不是 `patch` —— `patch` 是「改了哪几个字段」的增量，
          而创建需要一份完整的初始值。
        */
        if (articleId === null) {
          const created = await createArticleAction({
            title,
            slug,
            excerpt: excerpt === "" ? undefined : excerpt,
            content,
            /*
              ⚠️ 这一句不能省。

              正文由这个富文本编辑器产出，所以它一定是 Lexical state —— 但这件事
              必须**由这里说出来**，而不是由服务层替所有调用方假设。先前那个假设
              就是「非编辑器的调用方传 Markdown 会被当成 Lexical 存库、读的时候
              静默变空串」的根因。
            */
            contentFormat: "lexical",
            status: options?.status ?? status,
          });

          if (!created.ok) {
            setSaveState("error");
            toast.error("保存失败", created.message);
            return false;
          }

          setArticleId(created.data.id);
          lastSavedStatus.current = options?.status ?? status;

          /*
            ⚠️ `replace` 不是 `push`：作者没有「回到那个空白的新建页」这个需求，
            留下一条历史只会让后退变成一个「又建一篇」的陷阱。
          */
          router.replace(`/dashboard/editor/${created.data.id}`);

          setSaveState("saved");
          setDirty(false);
          toast.success(options?.label ?? "草稿已保存");

          window.setTimeout(() => setSaveState("idle"), 1600);
          return true;
        }

        const result = await patchArticleAction(articleId, patch);

        if (!result.ok) {
          setSaveState("error");
          toast.error("保存失败", result.message);
          return false;
        }

        // slug 可能被服务端去重后调整过，采用服务端返回的最终值。
        setSlug(result.data.slug);
        setTitle(result.data.title);
        setSaveState("saved");
        setDirty(false);

        if (!options?.silent) {
          toast.success(options?.label ?? "已保存");
        }

        window.setTimeout(() => setSaveState("idle"), 1600);
        return true;
      } catch {
        setSaveState("error");
        toast.error("保存失败", "网络异常。请重试。");
        return false;
      }
    },
    [articleId, title, slug, excerpt, content, status, router, toast],
  );

  /* ---------------------------------------------------------------------- */
  /* 正文防抖自动保存                                                        */
  /* ---------------------------------------------------------------------- */

  const contentDirty = React.useRef(false);

  /**
   * 保存函数放进 ref，供定时器调用。
   *
   * 在 effect 里赋值，而不是在渲染期间 —— 渲染期间写 ref 是 React 明确禁止
   * 的行为（并发渲染下会被丢弃或重复）。
   */
  const saveRef = React.useRef(save);
  React.useEffect(() => {
    saveRef.current = save;
  }, [save]);

  React.useEffect(() => {
    if (!contentDirty.current) return;

    /*
      ⚠️ 新建模式**不自动保存**。

      自动保存对一篇已经存在的文章是纯收益：改了什么立刻落地，作者不必想着按。
      但它对一篇还没创建的文章做不到这件事 —— 那时保存就是**创建**，而创建需要
      一个非空的标题，此刻标题多半还是空的。于是每敲 1.5 秒就发一次注定失败的
      请求，作者看到的是「保存失败」一直亮着，而它其实什么都没坏。

      所以新建时的一切都等那个保存按钮。这也正是这次需求要的：**统一在保存
      按钮处触发**。
    */
    if (isNew) return;

    // 短暂的静默窗口：长到正常打字的停顿不会每敲一个字就发请求，短到意外
    // 崩溃损失的输入有限。
    const timer = window.setTimeout(() => {
      contentDirty.current = false;
      void saveRef.current(
        { content, contentFormat: "lexical" },
        { silent: true, label: "正文已自动保存" },
      );
    }, 1500);

    return () => window.clearTimeout(timer);
  }, [content, isNew]);

  function handleContentChange(value: string) {
    setContent(value);
    setDirty(true);
    contentDirty.current = true;
  }

  /** 正文失焦时立刻结清待保存的内容。新建时把待办清掉即可 —— 见上面那段。 */
  function handleContentBlur() {
    if (!contentDirty.current) return;
    contentDirty.current = false;

    if (isNew) return;

    void saveRef.current(
      { content },
      { silent: true, label: "正文已自动保存" },
    );
  }

  /* ---------------------------------------------------------------------- */
  /* 带未保存内容离开                                                        */
  /* ---------------------------------------------------------------------- */

  React.useEffect(() => {
    if (!hasUnsaved) return;

    // 刷新或关闭标签页只能靠浏览器原生对话框拦截 —— 自定义弹窗做不到，
    // 因为脚本能执行时导航已经提交了。返回字符串是标准写法，现代浏览器会
    // 显示自己的通用文案。
    function onBeforeUnload(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = "";
    }

    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [hasUnsaved]);

  /* ---------------------------------------------------------------------- */
  /* 操作                                                                    */
  /* ---------------------------------------------------------------------- */

  async function handleStatusChange(next: ArticleStatus): Promise<boolean> {
    /*
      ⚠️ 比的是**服务端已知的状态**，不是本地的 `status`。

      发布状态那个下拉框已改成「先只改本地、保存时统一提交」，所以走到这里时
      本地的 `status` 早就等于 `next` 了 —— 拿它当判据会让这个函数直接返回，
      保存按钮于是永远提交不了状态的改动。
    */
    /*
      新建模式下没有可改的对象：这篇还不存在。发布状态会跟着第一次保存一起
      提交（见 `save` 的新建分支），不需要在这里单独发一次请求。
    */
    if (articleId === null) return false;

    if (next === lastSavedStatus.current) return false;

    const isPublishing = next === "published";

    const confirmed = await modal.confirm({
      size: isPublishing ? "sm" : "md",
      variant: isPublishing ? "confirm" : "warning",
      title: isPublishing ? "确认发布此文章？" : "确认降级为草稿？",
      description: isPublishing
        ? "发布后，该文章将立即呈现于公开页面。"
        : "降级后，该文章将立即从公开页面隐藏。",
      content: isPublishing
        ? undefined
        : `《${title}》\n\n当前发布时间记录将被清除。`,
      primaryLabel: isPublishing ? "确认发布" : "降级为草稿",
      cancelLabel: "取消",
    });

    if (!confirmed) return false;

    setStatusPending(true);
    try {
      const result = await setArticleStatusAction(articleId, next);

      if (!result.ok) {
        toast.error("操作失败", result.message);
        return false;
      }

      setStatus(next);
      // 服务端现在记的就是这个值 —— 保存按钮以后不必再提交一次。
      lastSavedStatus.current = next;
      setPublishedAt(result.data.publishedAt);
      setDirty(false);

      toast.success(isPublishing ? "文章已发布" : "已降级为草稿");
      return true;
    } finally {
      setStatusPending(false);
    }
  }

  /**
   * 保存按钮做的事：把右侧工具栏的选项与正文一次提交。
   *
   * ⚠️ **先存内容，再改状态**，顺序不能颠倒。反过来的话，一篇文章会先出现在
   * 公开页面上、再补上正文 —— 那个窗口里访客看到的是一份旧内容，而它短到几乎
   * 不会被发现。
   *
   * 两次请求只报一次结果：状态变了就让状态那次的提示负责（后面那次更严重），
   * 没变就由保存本身报。
   */
  /**
   * 保存按钮按下时做的事。**顺序有意义**。
   *
   * ⚠️ 三步，任何一步失败就停在那里：
   *
   *   1. 标题 / slug / 摘要 / 正文（这一层自己的 state）；
   *   2. 右侧工具栏那一份草稿（`ArticleSettings` 的）；
   *   3. 发布状态 —— 它要弹一次确认框，而且它改变的是**别人看得见什么**，
   *      所以放在最后：前面还有没落库的东西时，不该先问「要发布吗」。
   *
   * 反过来的顺序（先发布）有一个具体的坏结果：正文没存上、文章却已经公开了，
   * 读者看到的是一篇短了一截的文章，而作者手上那条「保存失败」还在转。
   */
  /*
    主按钮与「保存草稿」都走本函数。`target` 是本次保存要让数据库落在哪个状态：
    草稿态的主按钮传 published（按钮写着「发布」，按下去就必须真的发布），
    发布态的主按钮传 published（保存并更新），「保存草稿」传 draft。

    收一个明确的状态而不是读状态下拉框：按钮文案随状态变，下拉框只表示界面上的
    选择，两者不一致时以按下的按钮为准。
  */
  async function saveEverything(target: ArticleStatus) {
    const statusChanged = target !== lastSavedStatus.current;

    // 新建分支读取 status；已有文章忽略该项。
    const saved = await save(
      { title, slug: shownSlug, excerpt, content },
      statusChanged
        ? { silent: true, status: target }
        : { label: "全部内容已保存", status: target },
    );

    if (!saved) return;

    /*
      ⚠️ `?.()` 而不是直接调。

      新建模式下工具栏整块不渲染（见下面那段），于是从来没有人注册过这个提交函数。
      直接调会抛 `TypeError`，而它出现在一个 `async` 函数里 —— 表现为「点了保存，
      什么都没发生，控制台里一条红字」。用可选调用，那种情况下它就是「没有这一步」。
    */
    const metaSaved = (await metaCommitRef.current?.()) ?? true;
    if (!metaSaved) return;

    if (statusChanged) {
      await handleStatusChange(target);
    }

    /*
      ── 告诉前台的访客：这一篇改完了 ──────────────────────────────────

      ⚠️ **只有已发布的才推。** 草稿改一百次，访客那边一个字都看不到 ——
      推的话是让所有正在读站的人白刷一次页面。判据与 `notifyArticleChanged`
      一样：这次改动会不会让**别人看见的东西**变了。

      ⚠️ 它在整个序列**全部成功之后**，而不是在 `save()` 里。那个函数同时被失焦
      自动保存与正文防抖用着（写一段正文能触发几十次），在那里通知等于让访客的
      页面在别人打字的整个过程中反复刷新。

      📌 它与保存是**两件事**，所以失败不上报：推送发不出去只意味着「这一刻正在
      读的人没刷到」，而 `revalidatePath` 已经保证了之后来的人拿到的是新的。
      把它变成一条错误提示，会让作者以为这一篇没存上。
    */
    /*
      推送的判据是服务端此刻记着的状态，不是界面上的值：确认框被取消时状态没变，
      `lastSavedStatus` 也就没变。
    */
    if (lastSavedStatus.current === "published") {
      void pushContentUpdateAction("article").catch(() => {
        // 见上：推送失败不影响这次保存的结果。
      });
    }
  }

  async function handleDelete() {
    // 新建模式下没有可删的东西 —— 它还没被创建过。
    if (articleId === null) return;

    const confirmed = await modal.confirm({
      size: "md",
      variant: "warning",
      title: "确认删除此文章？",
      description: "此操作不可撤销。",
      content: (
        <div className="space-y-3">
          <p className="font-medium text-foreground">《{title}》</p>
          <p>
            该文章正文共 {content.length.toLocaleString()} 字符。
            {status === "published"
              ? "删除后，公开链接将立即失效。"
              : "该文章当前为草稿。"}
          </p>
          <p className="text-xs text-muted-foreground">
            删除前，建议先导出内容备份。
          </p>
        </div>
      ),
      primaryLabel: "永久删除",
      cancelLabel: "取消",
    });

    if (!confirmed) return;

    setDeleting(true);
    try {
      await deleteArticleAction(articleId);
    } catch {
      // 成功后 action 会重定向，重定向信号以异常形式抛出，属于正常路径。
    } finally {
      setDeleting(false);
    }
  }

  /**
   * 读正文第一段的纯文本。
   *
   * ⚠️ 必须在 `editor.getEditorState().read()` 里做 —— `firstBlockText` 要遍历整棵
   * 树，而那只在编辑器的上下文里成立。在外面直接调会抛「没有活动的编辑器」。
   *
   * 📌 与 `seo-section.tsx` 里那个 `fillBody` 是同一件事。没有把它抽出来共用，因为
   * 两处拿到的 `editor` 来源不同（那边是 prop，这边是 state），而真正的逻辑只有这一行
   * —— 抽一个「接收 editor、返回字符串」的函数比这行代码本身还长。
   */
  function readFirstBlock(target: LexicalEditor): string {
    return target.getEditorState().read(() => firstBlockText());
  }

  /* ---------------------------------------------------------------------- */
  /* 渲染                                                                    */
  /* ---------------------------------------------------------------------- */

  const suggestedSlug = React.useMemo(() => slugify(title), [title]);
  const shownSlug = slugTouched ? slug : suggestedSlug;

  /*
    蝶儿导读：标题、摘要与 Slug 三个按钮。

    正文取编辑器里的纯文本投影，不读 `content` 存的 Lexical state：投影只做一次
    （理由见 `lib/lexical/project.ts`），而在编辑器上下文里取到的是作者此刻看到的正文。

    写入分两种落库时机，与手工编辑保持一致：标题与 Slug 立即静默保存（手工编辑时为
    失焦保存），摘要只改本地，等右侧的保存按钮；摘要在手工编辑时也走同一条路。
  */
  const readDigestTitle = React.useCallback(() => title, [title]);

  const readDigestText = React.useCallback(
    () => (editor === null ? "" : editor.getEditorState().read(() => collectPlainText())),
    [editor],
  );

  /*
    内容审核发送的是统一上下文投影：发送、定位与写回取同一份函数，两侧逐字一致。
    导读仍走 `collectPlainText`，口径不同，改动另行登记。
  */
  const readReviewText = React.useCallback(
    () => (editor === null ? "" : editor.getEditorState().read(() => $readAiContextText())),
    [editor],
  );

  const readDigestValue = React.useCallback(
    (field: DigestField) =>
      field === "title" ? title : field === "excerpt" ? excerpt : shownSlug,
    [excerpt, shownSlug, title],
  );

  const writeDigestValue = React.useCallback(
    async (field: DigestField, value: string): Promise<DigestWriteResult> => {
      if (field === "title") {
        setTitle(value);
        setDirty(true);

        if (!isNew) void save({ title: value, slug: shownSlug }, { silent: true });

        return { ok: true };
      }

      if (field === "excerpt") {
        setExcerpt(value);
        setDirty(true);
        return { ok: true };
      }

      if (field === "slug") {
        setSlugTouched(true);
        setSlug(value);
        setDirty(true);

        /* 尚未落库的文章不存在唯一约束可查，冲突由第一次保存给出。 */
        if (articleId === null) return { ok: true };

        const result = await patchArticleAction(articleId, { slug: value });

        if (!result.ok) {
          return {
            ok: false,
            message: result.code === "DUPLICATE_SLUG" ? DIGEST_SLUG_TAKEN_MESSAGE : result.message,
          };
        }

        setSlug(result.data.slug);
        return { ok: true };
      }

      return { ok: true };
    },
    [articleId, isNew, save, shownSlug],
  );

  const digest = useDigest({
    kind: "article",
    readTitle: readDigestTitle,
    readFullText: readDigestText,
    readValue: readDigestValue,
    writeValue: writeDigestValue,
  });

  /*
    内容审核：发送同一份正文纯文本投影，写回时在编辑器里替换原文片段。

    写入与扩写插入走同一条路，都在一次 `editor.update` 内完成，因此进入撤销栈。
    建议本身只在内存里，关闭页面即丢弃。
  */
  const readReviewNodes = React.useCallback(
    () =>
      editor === null
        ? null
        : editor.getEditorState().read(() => $readReviewBlocks($buildAiTextContext())),
    [editor],
  );

  const reviewLocate = React.useCallback(
    (suggestion: ReviewSuggestion) =>
      editor === null ? false : selectReviewTarget(editor, suggestion),
    [editor],
  );

  const reviewApply = React.useCallback(
    (suggestion: ReviewSuggestion) =>
      editor === null ? false : applyReviewSuggestion(editor, suggestion),
    [editor],
  );

  const review = useReview({
    readFullText: readReviewText,
    readReviewNodes,
    locateSuggestion: reviewLocate,
    applySuggestion: reviewApply,
  });

  /**
   * 回到文章列表。
   *
   * ⚠️ 「返回」从页面搬进了编辑器，唯一的原因是**要拦住这次导航**。
   *
   * 新建模式下作者可能写了一半就想走，而那时库里还什么都没有 —— 直接离开
   * 就等于把那段字丢掉，且没有任何提示。拦在页面层做不到：那个 `Link` 在
   * 服务端组件里，而「有没有未保存的内容」这个状态只存在于编辑器里。
   *
   * 已有的文章不问：它已经在库里了，最坏情况是丢掉最近这几秒的改动，而
   * `beforeunload` 那条路仍然管着刷新与关标签。
   */
  async function handleBack() {
    if (isNew && dirty) {
      const saveIt = await modal.confirm({
        size: "md",
        title: "保存为草稿？",
        description: "这一篇还没有保存过。离开之前要把它存成草稿吗？",
        primaryLabel: "保存为草稿",
        cancelLabel: "取消",
      });

      if (!saveIt) return;

      const saved = await save({
        title,
        slug: shownSlug,
        excerpt,
        content,
        status,
      });

      // 存失败就留在页面上 —— 走了的话那段内容一样是丢的。
      if (!saved) return;
    }

    router.push("/dashboard/articles");
  }

  return (
    <div className="relative">
      {/* ── 从哪来、能回哪去 ─────────────────────────────────────────── */}
      <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-2">
        <button
          type="button"
          onClick={() => void handleBack()}
          className="group inline-flex items-center gap-1.5 text-xs text-muted-foreground transition-colors hover:text-foreground"
        >
          <ArrowLeftIcon className="size-3.5 transition-transform group-hover:-translate-x-0.5" />
          全部文章
        </button>

        {shownSlug ? (
          <span className="font-mono text-[11px] text-muted-foreground">
            /posts/{shownSlug}
          </span>
        ) : null}

        {status === "published" && shownSlug ? (
          <Link
            href={`/posts/${shownSlug}`}
            target="_blank"
            className="inline-flex items-center gap-1 text-xs text-muted-foreground underline underline-offset-4 transition-colors hover:text-foreground"
          >
            查看公开页面
            <ExternalLinkIcon className="size-3" />
          </Link>
        ) : null}
      </div>

      {/*
        ── 文件操作与保存状态 ────────────────────────────────────────────
        放在标题行**上面**、编辑器**外面**。

        原先它们在编辑器的工具栏里，与格式按钮挤在一行 —— 那是两个节奏不同的
        东西：格式按钮是「我正在改这一句」时按的，而导入导出与保存是「这一篇
        整体」的操作。混在一起时，找格式按钮要先在一排图标里跳过「导入」「导出」。

        它在那个为右侧工具栏让位的容器**之外**：让位是为了正文排版宽度平滑，
        而这一行与正文无关，跟着一起缩进来回跳只会显得晃。

        ⚠️ 导入导出需要 editor 实例，而这里在 `LexicalComposer` 外面，拿不到
        context —— 所以由 `RichTextEditor` 通过 `onEditorReady` 把它交出来。

        ⚠️ 箭头的方向按**用户视角**取：导入是内容进来（向下），导出是内容出去
        （向上）。按「往服务器上传 / 从服务器下载」的视角会正好取反 —— 那个视角
        把服务器当成了主体，而按这两个按钮的是坐在这一端的作者。
      */}
      <div
        className={cn(
          "mb-3 flex flex-wrap items-center gap-2 transition-[padding] duration-(--duration-slow) ease-standard",
          /*
            ⚠️ 这一行**也要**为右侧工具栏让位，先前它没有，理由是「这一行与正文无关，
            跟着一起缩回来回跳只会显得晃」（原注释）。

            那个理由不成立：右侧那个面板是**浮在上面**的，不让位它不是「并排」而是
            **盖住** —— 保存状态就在这一行的最右边（`ml-auto`），展开一次就看不见了。
            而「刚才保存成功没有」正是展开工具栏时最想知道的一件事。

            跟着一起缩进确实会动，但那是**位移**；被盖住是**消失**。两者不是一回事。
          */
          toolbarOpen ? "lg:pr-[21rem]" : "lg:pr-0",
        )}
      >
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={!editor}
          onClick={() => editor && importMarkdownFile(editor)}
          title="读入一个 Markdown 文件，替换当前正文"
        >
          <DownloadIcon className="size-3.5" />
          导入
        </Button>

        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={!editor}
          onClick={() =>
            editor && exportMarkdownFile(editor, `${shownSlug || "article"}.md`)
          }
          title="导出为 Markdown 文件。公式、剧透等扩展节点无法被 Markdown 表达，导出后会变成文本"
        >
          <UploadIcon className="size-3.5" />
          导出
        </Button>

        <div className="ml-auto pl-2">
          <SaveIndicator state={saveState} dirty={hasUnsaved} />
        </div>
      </div>

      {/*
        标题、slug 与正文共用这一个容器，因此三者会一起为右侧工具栏让出空间。
        分成两个容器的话，标题会横穿到工具栏底下，被悬浮面板压住。

        用内边距而非改变宽度：正文的排版宽度平滑变化，不会在折叠瞬间跳一帧。
      */}
      <div
        className={cn(
          "transition-[padding] duration-(--duration-slow) ease-standard",
          toolbarOpen ? "lg:pr-[21rem]" : "lg:pr-0",
        )}
      >
        {/* ── 标题与 slug：始终可见，不在折叠面板内 ──────────────────────── */}
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor="title" className="sr-only">
              标题
            </Label>
            {/*
            带边框的输入框，用更大的字号和高度把标题的层级抬起来 —— 它是这篇
            文章最重要的字段，视觉上不该和 slug 长得一样。

            字号必须在 `md:` 断点重新声明：原生 `input` 也受 Tailwind 的基准字号影响，而
            `cn()` 只是拼接类名、不做冲突合并（它不是 tailwind-merge），所以
            内置的规则会留在最后并生效。这里用同断点的 `md:text-xl` 把它盖掉。
          */}
            {/*
              标题无框，和正文一样。

              ⚠️ 这里用原生 `input`，不用 `ui/input.tsx`。那个组件的边框与高度写在
              它的默认类里，而本仓的 `cn()` 只拼接、不做冲突合并 —— 要盖掉得靠 `!`
              后缀写一串 important。这与 slug 那一行是同一个理由。

              字号仍然比正文大得多：无框之后，**层级只能靠字号与字重表达**了，
              所以这里的对比要比有框时更明确。
            */}
            <div className="flex items-center gap-2">
              <input
                id="title"
                value={title}
                maxLength={MAX_TITLE_LENGTH}
                /* 生成中禁用：结果回来会直接覆盖该字段，两次改写会互相盖掉。 */
                disabled={digest.view("title").status === "loading"}

                onChange={(e) => {
                  const next = e.target.value;
                  setTitle(next);
                  setDirty(true);
                  if (!slugTouched) setSlug(slugify(next));
                }}
                onBlur={() => {
                  // 新建时不自动保存：保存等于创建，而标题仍为空。见正文防抖一节。
                  if (!isNew) void save({ title, slug: shownSlug });
                }}
                placeholder="文章标题"
                className={cn(
                  "h-12 min-w-0 flex-1 bg-transparent text-lg font-semibold tracking-tight outline-none md:h-14 md:text-xl",
                  "placeholder:text-muted-foreground/50",
                )}
              />

              {/* 蝶儿导读的标题按钮。标题没有可见标签，因此落在输入框右端。 */}
              {digest.visible("title") ? (
                <DigestFieldButton
                  field="title"
                  view={digest.view("title")}
                  onRun={() => digest.run("title")}
                />
              ) : null}
            </div>

            <DigestFieldNotice
              view={digest.view("title")}
              undoLabel="标题：撤销生成"
              onUndo={() => digest.undo("title")}
            />
          </div>

          {/*
            ── slug：一个次要字段，视觉上就该是次要的 ────────────────────────
            slug 是「地址长什么样」这件事，绝大部分时候由标题自动决定，作者只在
            偶尔才关心。把它做成一个带边框的输入框，视觉权重会和标题一样高 ——
            而它不值得占用那个位置。

            所以它无框、字号小一号、颜色是次要色，看起来更像一行说明而不是一个
            待填的槽。焦点时才显出输入框的样子（见下面的 focus 样式）。

            ⚠️ 这里用原生 input，不用 `ui/input.tsx` 那个组件。那个组件的边框与
            底色写在它的默认类里，而本仓的 `cn()` 只是拼接、不做冲突合并 ——
            要盖掉得靠 `!` 后缀写一串 important，比直接用原生标签更难读。
          */}
          <div className="flex items-center gap-1.5">
            <span className="shrink-0 font-mono text-[11px] text-muted-foreground/60">
              /posts/
            </span>
            <input
              value={shownSlug}
              /* 生成中禁用，理由同标题。 */
              disabled={digest.view("slug").status === "loading"}
              onChange={(e) => {
                setSlugTouched(true);
                setSlug(e.target.value);
                setDirty(true);
              }}
              onBlur={() => {
                // 新建时不自动保存：那时保存等于创建，而标题还是空的。见正文那段。
                if (!isNew) void save({ title, slug: shownSlug });
              }}
              placeholder="随标题自动生成"
              aria-label="链接标识"
              className={cn(
                "h-6 w-full min-w-0 rounded-md bg-transparent px-1.5",
                "font-mono text-[11px] text-muted-foreground",
                "outline-none transition-colors",
                "placeholder:text-muted-foreground/45",
                // 平时不亮相，聚焦时才给一个淡淡的底，好让人知道可以打字。
                "hover:bg-muted/40 focus:bg-muted/60 focus:text-foreground",
              )}
            />

            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => {
                setSlugTouched(true);
                setSlug(slugFromNow());
                setDirty(true);
              }}
              title="按今天的日期生成一个标识"
              aria-label="按日期生成标识"
              className="size-6 shrink-0 p-0 text-muted-foreground/60 hover:text-foreground"
            >
              <CalendarDaysIcon className="size-3.5" />
            </Button>

            {/* 蝶儿导读的 Slug 按钮。地址段没有可见标签，因此落在本行右端。 */}
            {digest.visible("slug") ? (
              <DigestFieldButton
                field="slug"
                view={digest.view("slug")}
                onRun={() => digest.run("slug")}
              />
            ) : null}
          </div>

          <DigestFieldNotice
            view={digest.view("slug")}
            undoLabel="Slug：撤销生成"
            onUndo={() => digest.undo("slug")}
          />
        </div>

        <div className="mt-4">
          {/* 补偿编辑器与前台两侧内边距的差值：2 × (4rem − 1.5rem)。 */}
          <div className="mx-auto w-full sm:max-w-[calc(var(--article-page-width)+5rem)]">
            <RichTextEditor
              value={content}
              onChange={handleContentChange}
              onBlur={handleContentBlur}
              ariaLabel="正文"
              aiTitle={title}
              onEditorReady={setEditor}
              onStartPayAtBlock={handleStartPayAtBlock}
              collapseAnimation
            />
          </div>

          {/* ── 右侧悬浮工具栏：摘要 / 状态 / 删除 ────────────────────────── */}
          <aside
            /*
              本标记供浮层定位使用，不要删。

              `use-popover-position` 靠本标记把工具栏弹出的浮层让到本栏左边。编辑器
              工具栏一层是 `sticky z-20`，自己构成层叠上下文，浮层写在里面的
              `z-50` 出不去，于是被 DOM 里更靠后的本栏盖住。见该钩子的文件头。
            */
            data-editor-rail=""
            className={cn(
              "z-20 lg:fixed lg:right-6 lg:top-[5.5rem] lg:w-[19rem]",
              "max-lg:mt-4 max-lg:w-full",
              "lg:transition-transform lg:duration-(--duration-base)",
              !toolbarOpen && "lg:translate-x-[calc(100%+1.5rem)]",
            )}
          >
            {/*
              高度上限加滚动。

              面板从左侧顶部固定开始，内容比屏幕高时，底部的按钮会跑到屏幕外面 —— 而
              那里正好是「发布」和「删除」。11 项设置叠起来必然超过一屏，所以这一层不是
              可选的。

              限值比弹窗更保守（扣掉页头与上下留白），因为它贴在 `top-[5.5rem]`，
              可用高度本来就是视口高度减去那个偏移。
            */}
            <div className="max-h-[calc(100dvh-7rem)] space-y-4 overflow-y-auto rounded-xl border border-border/70 bg-card/95 p-4 shadow-sm backdrop-blur-md">
              {/* --- 摘要 --- */}
              {/*
                ⚠️ 摘要**只有这一个框**。

                它此前有两个：这一个，以及 `ArticleSettings` 里「摘要与 SEO」那一
                块的另一个（`#meta-excerpt`）。两份 state、两条写入路径，改的是同一
                个字段 —— 最后一次写入赢，而另一个框还显示着旧值，读起来像「改了没
                生效」。

                归在这里而不是那里，有两个理由：它本来就是**列表页与搜索结果里的
                一句话**，不只是 SEO 元数据（SEO 描述留空时才拿它兜底）；更要紧的是
                新建文章时那一整块面板不渲染（它写的每一项都要 `article.id`），而
                摘要那时就该能填。
              */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <Label htmlFor="excerpt">
                    摘要
                    <span className="ml-1 font-normal text-muted-foreground">
                      可选
                    </span>
                  </Label>

                  {/*
                    「获取」按钮绑在**编辑器**上，不绑在工具栏上：它读的是正文第一段，
                    而正文只有编辑器知道。
                  */}
                  <div className="flex items-center gap-1">
                    {digest.visible("excerpt") ? (
                      <DigestFieldButton
                        field="excerpt"
                        view={digest.view("excerpt")}
                        onRun={() => digest.run("excerpt")}
                      />
                    ) : null}

                    {editor === null ? null : (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-6 px-2 text-[11px] text-muted-foreground"
                        onClick={() => {
                          const text = readFirstBlock(editor);
                          if (text === "") return;
                          setExcerpt(truncateText(text, FILL_PREVIEW_LENGTH));
                          setDirty(true);
                        }}
                      >
                        <WandSparklesIcon className="size-3" />
                        获取
                      </Button>
                    )}
                  </div>
                </div>
                <Textarea
                  id="excerpt"
                  value={excerpt}
                  rows={3}
                  /* 生成中禁用，理由同标题。 */
                  disabled={digest.view("excerpt").status === "loading"}
                  maxLength={MAX_EXCERPT_LENGTH}
                  onChange={(e) => {
                    setExcerpt(e.target.value);
                    setDirty(true);
                  }}
                  placeholder="将呈现于列表页与搜索结果中的一句话。"
                  className="text-xs"
                />

                <DigestFieldNotice
                  view={digest.view("excerpt")}
                  undoLabel="摘要：撤销生成"
                  onUndo={() => digest.undo("excerpt")}
                />
              </div>

              {/* --- 状态：变更即生效 --- */}
              <div className="space-y-1.5">
                <Label htmlFor="status">状态</Label>
                <Select
                  value={status}
                  /*
                    只改本地。落库交给下方的按钮：发布状态、正文、摘要属于同一次保存，
                    分别提交会让「存好与否」变成几个各自独立的问题，而作者关心的是
                    整篇的状态。

                    下方两个按钮各自带明确的目标状态，都立即提交：主按钮按 published
                    提交（草稿态按下即发布），「保存草稿」按 draft 提交。
                  */
                  onValueChange={(value) => {
                    setStatus(value as ArticleStatus);
                    setDirty(true);
                  }}
                  /*
                    `items` 是收起态显示中文标签的必要条件。Base UI 从**已渲染的**
                    `SelectItem` 上取标签，而弹出层要打开才挂载 —— 没有这个 prop，
                    收起时它会退回打印原始值，于是选项卡上写着 `draft` / `published`。
                  */
                  items={STATUS_OPTIONS}
                >
                  <SelectTrigger
                    id="status"
                    className="w-full"
                    disabled={statusPending}
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {STATUS_OPTIONS.map((option) => (
                      <SelectItem key={option.value} value={option.value}>
                        {option.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>

                <div className="flex flex-wrap items-center gap-2 pt-0.5">
                  <Badge
                    variant={status === "published" ? "default" : "secondary"}
                  >
                    {status === "published" ? "已发布" : "草稿"}
                  </Badge>
                  {publishedAt ? (
                    <span className="font-mono text-[11px] text-muted-foreground">
                      {formatDate(publishedAt, time)}
                    </span>
                  ) : null}
                </div>
              </div>

              {/* --- 内容审核：提交后按补充、移除、润色分组列出建议 --- */}
              <ReviewPanel controller={review} />

              {/* --- 文章设置：封面 / 分类 / 标签 / 关联阅读 / 各类声明 --- */}
              {/*
                落库之后才渲染这一块（封面、分类、标签、关联阅读、各种声明）——
                面板里的每一项都以 `article.id` 为键写库。

                正常入口进来时 id 已经有了（见 `dashboard/editor/new/page.tsx`），
                所以正常路径上这一段总是渲染；`null` 只出现在创建失败的回退路径上。
              */}
              {article ? (
              <ArticleSettings
                article={article}
                /*
                  ⚠️ 编辑器实例往下传，给「摘要与 SEO」那两个「获取」按钮用。

                  它们要读正文的第一段，而正文只有编辑器知道。做成工具栏的一个按钮
                  是不行的 —— 工具栏是一根位置固定的横条，与「这个页面上正在编辑的
                  哪篇文档」没有关系。
                */
                editor={editor}
                siteTitle={siteTitle}
                categoryTree={categoryTree}
                initialCategoryIds={initialCategoryIds}
                initialTags={initialTags}
                initialRelated={initialRelated}
                albumItems={albumItems}
                initialCover={initialCover}
                albumTotal={albumTotal}
                time={time}
                /*
                  ⚠️ 这两项是新增的，因为这块面板改成**草稿 + 一次提交**了。

                  草稿住在它自己那里（控件与它一一对应），而「什么时候提交」是这一层
                  的事 —— 保存按钮在这里。上面那个 `commitRef` 就是两者的接口，
                  与 `onEditorReady`（编辑器把自己交给这一层）同一条形状。
                */
                commitRef={metaCommitRef}
                onDirtyChange={setMetaDirty}
                externalFreePreview={externalFreePreview}
              />
              ) : (
                <p className="rounded-lg border border-dashed border-border/70 px-3 py-2.5 text-xs text-muted-foreground">
                  保存之后可以在这里设置封面、分类、标签与关联阅读。
                </p>
              )}

              {/*
                主按钮：右侧工具栏的提交入口。文案随状态变 —— 草稿态是「发布」，
                已发布态是「保存并更新」。

                正文与标题仍然是自动保存的：正文停止输入 1.5 秒落地，标题与短标识
                失焦即存。而面板里的选项（摘要、发布状态、封面等）改了之后只停在本地，
                等按钮提交。

                分开的理由是节奏不同：选项是改完就走的，一次提交比几次各自为政的
                请求更接近作者心里那件事。

                保存时先内容后状态，理由见 `saveEverything`。

                `sticky` 与 `-bottom-4`：滚动时吸附在面板底部，滚到接近末尾就停在
                下方按钮之上。不需要 JS 去算什么时候解除吸附。
              */}
              {/*
                ⚠️ `-bottom-4` 不是随手写的偏移，它修的是一处长期存在的缝。

                这一块吸附时，`bottom-0` 对齐的是滚动容器的 **padding box 底边**，
                而那个容器有 `p-4` —— 于是遮罩下方留着 16px 没有被盖住，滚动的
                内容会从那道缝里透出来。改成负的 `bottom` 让吸附线落到 padding
                区之外，遮罩就贴到面板真正的底边了。

                用 `bottom` 而不是加 `-mb-4`：负 margin 会把下面的「操作」区一起
                上提，两条边贴死；而 `bottom` 只影响吸附位置，自然位置分毫不动。
              */}
              <div className="-bottom-4 -mx-4 sticky z-10 border-t border-border/60 bg-card/95 px-4 pt-3 pb-1 backdrop-blur-md">
                <Button
                  type="button"
                  className="w-full"
                  disabled={saveState === "saving"}
                  /*
                    主按钮按 published 提交：草稿态按下就是发布，已发布态是保存并更新。
                    文案与目标状态都由同一个 status 决定，按下去与按钮上的字一致。

                    顺序与确认框（见 `saveEverything`）：先存正文与侧栏设置，再走状态
                    变更；后者带一次确认，发布是让文章对外可见，与原来「发布文章」按钮
                    走的是同一条路，不新增一层。

                    取消时：正文与侧栏设置已经存好，状态不变，不推送访客刷新，本地状态
                    也不动。按下即发布只由主按钮负责。
                  */
                  onClick={() => void saveEverything("published")}
                >
                  {saveState === "saving" ? (
                    <Loader2Icon className="animate-spin" data-icon="inline-start" />
                  ) : status === "published" ? (
                    <CheckIcon data-icon="inline-start" />
                  ) : (
                    <SendIcon data-icon="inline-start" />
                  )}
                  {saveState === "saving"
                    ? "保存中…"
                    : status === "published"
                      ? "保存并更新"
                      : "发布"}
                </Button>
              </div>

              {/* --- 操作 --- */}
              <div className="flex flex-col gap-2 border-t border-border/60 pt-3">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={statusPending || saveState === "saving"}
                  /*
                    草稿态：存下正文与侧栏设置，状态保持草稿。发布由上方主按钮负责，
                    面板上因此只有一个「发布」。
                    发布态：立即降级为草稿，沿用旧行为，不先保存。
                  */
                  onClick={() =>
                    status === "published"
                      ? void handleStatusChange("draft")
                      : void saveEverything("draft")
                  }
                >
                  {status === "published" ? (
                    <>
                      <UndoIcon data-icon="inline-start" />
                      降级为草稿
                    </>
                  ) : (
                    "保存草稿"
                  )}
                </Button>

                <Button
                  type="button"
                  variant="destructive"
                  size="sm"
                  disabled={deleting}
                  onClick={() => void handleDelete()}
                >
                  <Trash2Icon data-icon="inline-start" />
                  {deleting ? "删除中…" : "删除文章"}
                </Button>
              </div>
            </div>
          </aside>
        </div>
      </div>
    </div>
  );
}

/*
  `SaveIndicator` 与 `SaveState` 已搬到 `save-indicator.tsx` —— 随笔编辑器要用同一个
  标识，理由见那个文件的文件头。
*/
