"use client";

import {
  ArrowLeftIcon,
  ExternalLinkIcon,
  Loader2Icon,
  SaveIcon,
  Trash2Icon,
} from "lucide-react";
import type { LexicalEditor } from "lexical";
import { useRouter } from "next/navigation";
import * as React from "react";

import {
  applyReviewSuggestion,
  DigestFieldButton,
  DigestFieldNotice,
  ReviewPanel,
  reviewLocateTextIndex,
  reviewReplaceText,
  selectReviewTarget,
  useDigest,
  useReview,
  type DigestField,
  type DigestWriteResult,
  type ReviewSuggestion,
} from "@/components/editor/ai/entry";
import {
  SaveIndicator,
  type SaveState,
} from "@/components/editor/save-indicator";
import { Section, ToggleRow } from "@/components/editor/settings-primitives";
import { RichTextEditor } from "@/components/editor/rich-text-editor";
import { EDITOR_NAME } from "@/lib/brand";
import { $buildAiTextContext, $readAiContextText } from "@/lib/lexical/ai-context";
import { $readReviewBlocks } from "@/lib/lexical/review-nodes";
import { collectPlainText } from "@/lib/lexical/plain-text";
import { useModal } from "@/components/feedback/modal";
import { useToast } from "@/components/feedback/toast";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useEditorToolbar } from "@/hooks/use-editor-toolbar";
import { createPage, deletePage, updatePage } from "@/lib/actions/pages";
import { checkPathAvailability } from "@/lib/actions/paths";
/* 表单编辑器来自 pt/renderer：本分支单独检出时该模块不存在，合并后可用。 */
import { PageFormEditor } from "@/lib/apps/page-forms-editor";
import type { FieldErrors } from "@/lib/errors";
import {
  clearPageDraft,
  getPageDraftSnapshot,
  getServerPageDraftSnapshot,
  subscribePageDraft,
  writePageDraft,
  type PageDraftFields,
} from "@/lib/page-draft";
import type { PageStatus, PageTemplateOption } from "@/lib/services/pages";
import { normalizePageSlug } from "@/lib/validation/pages";
import { cn } from "@/lib/utils";

/** 编辑器需要的页面数据。时间与正文格式在服务端取出，此处不重复读取。 */
export type EditablePage = {
  id: string;
  title: string;
  subtitle: string;
  /** 前台是否显示标题。新建页面默认显示。 */
  showTitle: boolean;
  /** 前台是否显示副标题。新建页面默认显示。 */
  showSubtitle: boolean;
  /** 前台是否显示右侧目录。新建页面默认显示。 */
  showToc?: boolean;
  /** 页面级沉浸式导航栏。新建页面默认关闭。 */
  immersiveNav?: boolean;
  /** 是否被设为站点首页（锁定路径，禁止删除与退回草稿）。 */
  isHomepage?: boolean;
  slug: string;
  status: PageStatus;
  content: string;
  contentFormat: "markdown" | "lexical";
  excerpt: string;
  templateId: string;
  formData: Record<string, unknown>;
  seoTitle: string;
  seoDescription: string;
  sortOrder: number;
};

/**
 * Markdown 正文输入框的标识。
 *
 * 内容审核的「定位」要在 Markdown 正文里选中原文片段，而输入框由表单值驱动、不对外
 * 暴露句柄。标识因此定义在模块顶部，供定位按片段下标设置选区。
 */
const PAGE_CONTENT_ID = "page-content";

const CONTENT_FORMATS = [
  { id: "markdown", label: "Markdown" },
  { id: "lexical", label: EDITOR_NAME },
] as const;

/** 页面状态下拉的选项。新建页面默认发布。 */
const STATUS_OPTIONS: ReadonlyArray<{ value: PageStatus; label: string }> = [
  { value: "published", label: "发布" },
  { value: "draft", label: "草稿" },
];

function errorFor(errors: FieldErrors, field: string): string | undefined {
  return errors[field]?.[0];
}

type SlugCheck =
  | { status: "idle" }
  | { status: "checking" }
  | { status: "available"; path: string }
  | {
      status: "conflict";
      path: string;
      kind: string;
      message: string;
    };

/** 冲突种类转换为给人看的类别。具体说明仍用动作返回的 message。 */
function deriveSlugReason(kind: string): string {
  switch (kind) {
    case "route":
      return "与系统页面冲突";
    case "reserved":
      return "系统保留地址";
    case "slot":
      return "已被其他功能占用";
    case "page":
      return "已被其他页面占用";
    case "duplicate":
      return "已存在同一地址";
    case "shape":
      return "地址格式不合规";
    default:
      return "地址不可用";
  }
}

/** 整页编辑的状态。保存、草稿、离开提醒均以同一份为准。 */
type PageForm = PageDraftFields;

/**
 * 表单初值：服务端的一份，加上新建页面的默认值。
 *
 * 新建页面默认发布：站主建页面通常就是要把内容放出去，先存草稿再回列表发布是多余的
 * 一步。既有页面保持原状态。
 */
function formFrom(
  page: EditablePage | null,
  templates: PageTemplateOption[],
): PageForm {
  const firstAvailable = templates.find((template) => template.available);

  return {
    title: page?.title ?? "",
    subtitle: page?.subtitle ?? "",
    showTitle: page?.showTitle ?? true,
    showSubtitle: page?.showSubtitle ?? true,
    showToc: page?.showToc ?? true,
    immersiveNav: page?.immersiveNav ?? false,
    status: page?.status ?? "published",
    slug: page?.slug ?? "",
    excerpt: page?.excerpt ?? "",
    content: page?.content ?? "",
    contentFormat: page?.contentFormat ?? "markdown",
    templateId: page?.templateId ?? firstAvailable?.id ?? "system.default",
    formData: page?.formData ?? {},
    seoTitle: page?.seoTitle ?? "",
    seoDescription: page?.seoDescription ?? "",
    sortOrder: String(page?.sortOrder ?? 0),
  };
}

/**
 * 两份表单值是不是同一份。
 *
 * 逐项比较要列十四个字段，而漏掉一项的表现是「改了某项，保存按钮旁边的状态还显示
 * 已保存」—— 此类遗漏不会报错。两边都由 `formFrom` 的键顺序构造，所以直接比序列化
 * 结果是成立的。
 */
function sameForm(left: PageForm, right: PageForm): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

/**
 * 页面编辑器。
 *
 * 页面由「模板」决定外壳与正文位置：模板正文档位为 `HIDE` 时隐藏正文编辑区，
 * 但正文数据照常保留 —— 切回需要正文的模板后恢复显示。
 *
 * 模板声明的表单在正文下方逐个编辑；该批表单同时供前台渲染器使用。
 * 新建时可选正文格式（Markdown 或富文本），既有页面保持原格式，不提供互转。
 *
 * 版面
 *
 * 与文章、随笔两个编辑器同一套骨架（侧栏件取自 `settings-primitives.tsx`，
 * 保存状态取自 `save-indicator.tsx`，右侧栏是同一份固定定位的 `aside`）：
 *
 *   1. 顶部 —— 只有「回列表」与「查看页面」。两项都是导航，不该跟着保存状态走。
 *   2. 主内容区 —— 标题、副标题、正文、模板表单。各块按页面实际的排版呈现，
 *      作者看到的就是访客看到的。
 *   3. 右侧栏 —— 页面显示、地址与模板、摘要与推流，底部吸附条里是页面状态、保存
 *      与删除。三块决定「存成什么、能不能访问、什么时候生效」，与正文的写作节奏
 *      不同，放在一起才不会在打字时被误触。
 *
 * 唯一的例外是模板表单：模板表单留在主内容区。模板可能很长（由模板自身声明的字段），
 * 塞进 19rem 的侧栏会只剩一条一行十个字的输入框，而输入框承载的正是需要编辑的字段。
 *
 * 保存模型
 *
 * 整页显式保存：标题、正文、右栏每一项、页面状态都是同一份提交。右栏的改动只停在
 * 本地，等底部按钮按下。与文章编辑器不同，文章编辑器的正文与标题是自动保存的 ——
 * 页面编辑器保持原有模型，本次只搬位置。
 *
 * 未保存的内容不会悬空：改动在停手 400ms 后写进浏览器本地草稿，返回、刷新、关闭页面
 * 之后重新进入同一页面时恢复；保存成功时清掉。见 `lib/page-draft.ts`。
 */
export function PageEditor({
  page,
  templates,
}: {
  page: EditablePage | null;
  templates: PageTemplateOption[];
}) {
  const router = useRouter();
  const toast = useToast();
  const modal = useModal();

  // 与顶栏开关共享同一份状态（见 hooks/use-editor-toolbar.ts）。
  const toolbarOpen = useEditorToolbar();

  /*
    表单值的底稿：服务端的一份，加上新建页面的默认值。
  */
  const baseline = React.useMemo(
    () => formFrom(page, templates),
    [page, templates],
  );

  /*
    草稿按页面分键；新建页面共用一格（新建时尚无 id）。见 `lib/page-draft.ts`。
  */
  const draftKey = page?.id ?? null;

  /*
    草稿是 React 之外的一份状态（localStorage），读取走 `useSyncExternalStore`：
    服务端快照恒为「无草稿」，所以首帧 HTML 与客户端第一次渲染一致，随后再切到
    真实值。用 effect + setState 读取会被 `react-hooks/set-state-in-effect` 拦下，
    也会多触发一轮渲染。
  */
  const draft = React.useSyncExternalStore(
    subscribePageDraft,
    () => getPageDraftSnapshot(draftKey),
    getServerPageDraftSnapshot,
  );

  /*
    表单值的三层
    服务端的一份（`baseline`）打底，本地草稿覆盖，用户本次的编辑最后覆盖。
    顺序不能反：用户正在打的字必须压过草稿，草稿必须压过库里的一份。

    `edits` 只记「改过的键」，因此「用户清空了输入」与「未改过」分得开 —— 用
    `undefined` 表示前者会被 `??` 吞掉，草稿又会自行长回来。
  */
  const [edits, setEdits] = React.useState<Partial<PageForm>>({});
  const values = React.useMemo(
    () => ({ ...baseline, ...(draft ?? {}), ...edits }),
    [baseline, draft, edits],
  );

  /*
    上一次保存时的一份。该值与 `values` 的差就是「是否存在未保存的改动」——
    指示器、草稿写入与离开前的拦截都读同一个判据。
  */
  const [saved, setSaved] = React.useState<PageForm>(baseline);
  const dirty = React.useMemo(() => !sameForm(values, saved), [values, saved]);

  const {
    title,
    subtitle,
    showTitle,
    showSubtitle,
    showToc,
    immersiveNav,
    status,
    slug,
    excerpt,
    content,
    contentFormat,
    templateId,
    formData,
    seoTitle,
    seoDescription,
    sortOrder,
  } = values;

  /*
    表单补丁。包一层 useCallback 是为了给下方依赖该函数的回调一个稳定的引用：
    React Compiler 会拿依赖数组与推断结果比对，`update` 每次渲染都换身份会让
    推断结果与写在依赖里的不一致。
  */
  const update = React.useCallback((patch: Partial<PageForm>) => {
    setEdits((current) => ({ ...current, ...patch }));
  }, []);

  /* 正文编辑器的实例。富文本正文的纯文本投影由该实例取。 */
  const [editor, setEditor] = React.useState<LexicalEditor | null>(null);

  const [errors, setErrors] = React.useState<FieldErrors>({});
  const [pending, setPending] = React.useState(false);
  const [saveState, setSaveState] = React.useState<SaveState>("idle");
  const [slugCheck, setSlugCheck] = React.useState<SlugCheck>({ status: "idle" });

  const selectedTemplate = templates.find(
    (template) => template.id === templateId,
  );

  /*
    已注册模板之外还可能有历史 id（模板下线、App 卸载）：选择器补一条占位项，
    避免下拉展示空白；该项不可选，页面照常列出并标注不可用。
  */
  const templateChoices = React.useMemo(() => {
    if (templates.some((template) => template.id === templateId)) {
      return templates;
    }

    return [
      ...templates,
      {
        id: templateId,
        appId: "",
        label: templateId,
        description: null,
        available: false,
        body: null,
        forms: [],
      } satisfies PageTemplateOption,
    ];
  }, [templates, templateId]);

  const templateAvailable = selectedTemplate?.available ?? false;
  const hideBody = selectedTemplate?.body === "HIDE";
  const forms = selectedTemplate?.forms ?? [];

  /*
    地址候选：显式填写的优先；留空时按标题推导。候选先经过规范化（与保存侧同一份
    纯函数），因此大小写与多余斜杠不会造成「实时判定说不可用、保存却通过」的落差。
  */
  const derivedSlug = React.useMemo(() => normalizePageSlug(title), [title]);
  const explicitSlug = React.useMemo(() => normalizePageSlug(slug), [slug]);
  const slipCandidate = explicitSlug === "" ? derivedSlug : explicitSlug;
  const derivedFromTitle = explicitSlug === "";
  const ownCurrentPath = page ? `/${page.slug}` : undefined;

  /*
    防抖 300ms 后调用地址判定动作。只读、不写库；判据在服务端统一内核里，
    客户端不复制任何路由清单。
  */
  React.useEffect(() => {
    let cancelled = false;

    const timer = window.setTimeout(() => {
      const candidate = slipCandidate;

      if (candidate === "") {
        setSlugCheck({ status: "idle" });
        return;
      }

      setSlugCheck({ status: "checking" });

      void checkPathAvailability({
        for: `/${candidate}`,
        in: "page",
        with: ownCurrentPath === undefined ? undefined : { ownCurrentPath },
      }).then((result) => {
        if (cancelled) return;

        if (!result.ok) {
          setSlugCheck({ status: "idle" });
          return;
        }

        if (result.data.available) {
          setSlugCheck({ status: "available", path: candidate });
          return;
        }

        setSlugCheck({
          status: "conflict",
          path: candidate,
          kind: result.data.conflict.kind,
          message: result.data.conflict.message,
        });
      });
    }, 300);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [slipCandidate, ownCurrentPath]);

  /*
    显式地址冲突时禁用保存；标题推导出的候选即使冲突也不禁用 —— 保存时服务端会带
    数字后缀另找一个空闲地址，禁用会让人无法保存一个只需要自动改名的页面。
  */
  const explicitSlugConflict =
    !derivedFromTitle && slugCheck.status === "conflict";

  /*
    蝶儿导读：标题、副标题与 Slug 三个按钮。

    正文按存储格式取文本：富文本取编辑器的纯文本投影，Markdown 正文本身就是纯文本
    （投影对非 Lexical 内容原样返回，因此此处不必再走一遍解析）。

    写入只改表单草稿，落库仍由保存按钮负责，与页面编辑器原有的整页提交一致。
    地址冲突由上方实时判定行显示，归一只做格式，不追加序号。
  */
  const readDigestTitle = React.useCallback(() => title, [title]);

  const readDigestText = React.useCallback(() => {
    if (contentFormat !== "lexical") return content;

    return editor === null ? "" : editor.getEditorState().read(() => collectPlainText());
  }, [content, contentFormat, editor]);

  /*
    内容审核发送的是统一上下文投影：发送、定位与写回取同一份函数，两侧逐字一致。
    Markdown 正文本身是纯文本，原样发送；导读仍走 `collectPlainText`，改动另行登记。
  */
  const readReviewText = React.useCallback(() => {
    if (contentFormat !== "lexical") return content;

    return editor === null ? "" : editor.getEditorState().read(() => $readAiContextText());
  }, [content, contentFormat, editor]);

  const readDigestValue = React.useCallback(
    (field: DigestField) =>
      field === "title" ? title : field === "subtitle" ? subtitle : slug,
    [slug, subtitle, title],
  );

  const writeDigestValue = React.useCallback(
    async (field: DigestField, value: string): Promise<DigestWriteResult> => {
      if (field === "title") update({ title: value });
      else if (field === "subtitle") update({ subtitle: value });
      else if (field === "slug") update({ slug: value });

      return { ok: true };
    },
    [update],
  );

  const digest = useDigest({
    kind: "page",
    readTitle: readDigestTitle,
    readFullText: readDigestText,
    readValue: readDigestValue,
    writeValue: writeDigestValue,
  });

  /*
    内容审核：发送同一份正文纯文本投影。

    富文本正文在编辑器里替换原文片段，与扩写插入同一条路，因此进入撤销栈。Markdown
    正文本身是纯文本，按片段替换之后把新正文写回表单，落库仍由保存按钮负责。
  */
  /*
    审核的节点上下文只在富文本正文里有：Markdown 正文是纯文本，切块之后拼不回
    投影（空行与硬换行都不在纯文本里），服务端会整份忽略，因此不发。
  */
  const readReviewNodes = React.useCallback(
    () =>
      contentFormat !== "lexical" || editor === null
        ? null
        : editor.getEditorState().read(() => $readReviewBlocks($buildAiTextContext())),
    [contentFormat, editor],
  );

  const reviewLocate = React.useCallback(
    (suggestion: ReviewSuggestion) => {
      if (contentFormat === "lexical") {
        return editor === null ? false : selectReviewTarget(editor, suggestion);
      }

      const index = reviewLocateTextIndex(content, suggestion);
      const field = document.getElementById(PAGE_CONTENT_ID);

      if (index === null || !(field instanceof HTMLTextAreaElement)) return false;

      field.focus();
      field.setSelectionRange(index, index + suggestion.target.length);
      field.scrollIntoView({ block: "center" });

      return true;
    },
    [content, contentFormat, editor],
  );

  const reviewApply = React.useCallback(
    (suggestion: ReviewSuggestion) => {
      if (contentFormat === "lexical") {
        return editor === null
          ? false
          : applyReviewSuggestion(editor, suggestion);
      }

      const next = reviewReplaceText(content, suggestion);

      if (next === null) return false;

      update({ content: next });
      return true;
    },
    [content, contentFormat, editor, update],
  );

  const review = useReview({
    readFullText: readReviewText,
    readReviewNodes,
    locateSuggestion: reviewLocate,
    applySuggestion: reviewApply,
  });

  /* 本地草稿 */

  /*
    草稿在停手 400ms 后写。每次按键都写是同步 I/O，在慢设备上打字会顿；400ms 是
    「手停下来的间隔」与「来不及在跳转前写完」之间的折中。真正要离开的几条路径
    （返回、刷新、关闭页面）另有同步写一次，不依赖该定时器。

    未保存的改动为 0 时清掉草稿：此时草稿与库里的一份一模一样，留着只会在下次进入
    时制造一次「恢复了什么」的假象。
  */
  React.useEffect(() => {
    if (!dirty) {
      clearPageDraft(draftKey);
      return;
    }

    const timer = window.setTimeout(() => {
      writePageDraft(draftKey, values);
    }, 400);

    return () => window.clearTimeout(timer);
  }, [dirty, draftKey, values]);

  /*
    恢复之后说一声。否则作者会以为「上次根本没存上」，而实际上表单里已经是他上次
    未保存的内容。
  */
  const announcedRestore = React.useRef(false);
  React.useEffect(() => {
    if (draft === null || announcedRestore.current) return;

    /*
      草稿内容与服务端的一份一模一样时不必提示 —— 该情形属于「写完之后又改回去了、
      还未来得及清掉」的残留，提示「已恢复」只会让人去找根本不存在的改动。
    */
    if (sameForm(draft, baseline)) return;

    announcedRestore.current = true;
    toast.info(
      "已恢复本地草稿",
      "上次离开前未保存的改动已填回表单，保存后写入页面。",
    );
  }, [draft, baseline, toast]);

  /** 立刻写一次草稿（不等防抖）。返回、刷新、关闭页面之前都调用该函数。 */
  const flushDraft = React.useCallback(() => {
    if (!dirty) return;

    writePageDraft(draftKey, values);
  }, [dirty, draftKey, values]);

  /*
    刷新与关闭标签页只能靠浏览器原生对话框拦截 —— 站内确认做不到，因为脚本能执行时
    导航已经提交了。`beforeunload` 的文案由浏览器决定，返回空串是标准写法。

    `pagehide` 也要注册：移动端 Safari 对 `beforeunload` 的支持不可靠，而该路径
    上草稿不能丢。该事件不弹框，只同步写一次。

    `popstate` 同理 —— 浏览器后退是一次 SPA 导航，`beforeunload` 不触发。该事件只能
    在导航已经发生之后补写一次，拦不住，但至少 400ms 防抖窗口里敲的字不会丢。
    真正能拦下来的路径（编辑器自身的返回按钮）由 `handleBack` 负责。
  */
  React.useEffect(() => {
    if (!dirty) return;

    function onBeforeUnload(event: BeforeUnloadEvent) {
      flushDraft();
      event.preventDefault();
      event.returnValue = "";
    }

    window.addEventListener("beforeunload", onBeforeUnload);
    window.addEventListener("pagehide", flushDraft);
    window.addEventListener("popstate", flushDraft);

    return () => {
      window.removeEventListener("beforeunload", onBeforeUnload);
      window.removeEventListener("pagehide", flushDraft);
      window.removeEventListener("popstate", flushDraft);
    };
  }, [dirty, flushDraft]);

  /* 操作 */

  /*
    切换页面状态。只有切到「发布」需要确认：保存之前访客看到的仍是上一次已保存的
    状态，而发布保存之后地址就对访客开放。退回草稿不改变已保存的可见性。
  */
  async function changeStatus(next: PageStatus) {
    if (next === status) return;

    if (next === "published") {
      const confirmed = await modal.confirm({
        size: "sm",
        title: "发布页面？",
        description: "保存后页面地址对访客开放，可再退回草稿。",
        primaryLabel: "发布",
        cancelLabel: "取消",
      });

      if (!confirmed) return;
    }

    update({ status: next });
  }

  async function save() {
    if (explicitSlugConflict) {
      toast.error("地址不可用", "请先修改地址，再保存。");
      return;
    }

    setPending(true);
    setErrors({});
    setSaveState("saving");

    const payload: Record<string, unknown> = {
      title,
      slug: slug.trim() === "" ? undefined : slug.trim(),
      subtitle: subtitle.trim() === "" ? null : subtitle,
      showTitle,
      showSubtitle,
      showToc,
      immersiveNav,
      status,
      content,
      contentFormat,
      excerpt: excerpt.trim() === "" ? null : excerpt,
      seoTitle: seoTitle.trim() === "" ? null : seoTitle,
      seoDescription: seoDescription.trim() === "" ? null : seoDescription,
      sortOrder: Number.parseInt(sortOrder, 10) || 0,
    };

    /*
      模板不可用时只改其它字段：把未变的 templateId / formData 一起传上去会触发服务层
      的模板可用性校验，导致一个只改标题的保存被模板状态挡住。新建页面必须带模板。
    */
    if (page === null || templateAvailable) {
      payload.templateId = templateId;
      payload.formData = formData;
    }

    try {
      const result = page
        ? await updatePage({ for: page.id, with: payload })
        : await createPage({ with: payload });

      if (!result.ok) {
        setErrors(result.fieldErrors ?? {});
        setSaveState("error");
        toast.error("保存失败", result.message);
        return;
      }

      /*
        先认下本次提交，再清草稿，顺序有意义。

        `setSaved` 让「是否存在未保存的改动」归零；`setEdits(values)` 把当前值冻结成
        「用户改过的」，于是随后 `router.refresh()` 带来的服务端一份不会把表单退回
        旧值（留空地址、数字后缀此类由服务端补齐的字段可能与本地不同）。不冻结的话，
        刚保存的内容会在刷新之后闪一下旧值。
      */
      setSaved(values);
      setEdits(values);
      clearPageDraft(draftKey);
      setSaveState("saved");
      toast.success("已保存");

      window.setTimeout(() => setSaveState("idle"), 1600);

      if (!page) {
        router.replace(`/dashboard/pages/${result.data.id}`);
      }

      router.refresh();
    } catch {
      setSaveState("error");
      toast.error("保存失败", "网络异常。请重试。");
    } finally {
      setPending(false);
    }
  }

  async function remove() {
    if (!page) return;

    const confirmed = await modal.confirm({
      size: "sm",
      variant: "warning",
      title: "删除页面？",
      description: "删除后页面地址不再可访问，操作不可撤销。",
      content: <p className="text-muted-foreground">{title}</p>,
      primaryLabel: "永久删除",
      cancelLabel: "取消",
    });

    if (!confirmed) return;

    setPending(true);
    try {
      const result = await deletePage({ for: page.id });

      if (!result.ok) {
        toast.error("删除失败", result.message);
        return;
      }

      // 页面已经不存在，属于该页面的本地草稿也失去意义。
      clearPageDraft(draftKey);
      toast.success("已删除");
      router.push("/dashboard/pages");
    } finally {
      setPending(false);
    }
  }

  /**
   * 回页面列表。
   *
   * 此处用按钮而不是链接，唯一的原因是要拦住本次导航：有未保存的改动时先问一句。
   * 选「留下」则不动任何值，草稿仍在；选「离开」则先同步写一次草稿再走，因此
   * 重新进入本页时草稿内容会被恢复。
   */
  async function handleBack() {
    if (dirty) {
      const leave = await modal.confirm({
        size: "sm",
        title: "离开页面？",
        description: "未保存的改动保留在本浏览器，重新进入本页时恢复。",
        primaryLabel: "离开",
        cancelLabel: "留在此页",
      });

      if (!leave) return;
    }

    flushDraft();
    router.push("/dashboard/pages");
  }

  /* 渲染 */

  /*
    新建页面尚未保存过时，指示器上的「已保存」是一句假话 —— 库里根本不存在该页。
    此种情形下只在真的出现改动之后才显示。
  */
  const showIndicator = page !== null || dirty;

  return (
    <div className="relative">
      {/*
        顶部：只剩「从哪来」与「去哪看」。本行也要为右侧栏让位，否则右端的
        「查看页面」会被固定定位的侧栏盖住。
      */}
      <div
        className={cn(
          "mb-3 flex flex-wrap items-center justify-between gap-3 transition-[padding] duration-(--duration-slow) ease-standard",
          toolbarOpen ? "lg:pr-[21rem]" : "lg:pr-0",
        )}
      >
        <button
          type="button"
          onClick={() => void handleBack()}
          className="group inline-flex items-center gap-1.5 text-xs text-muted-foreground transition-colors hover:text-foreground"
        >
          <ArrowLeftIcon className="size-3.5 transition-transform group-hover:-translate-x-0.5" />
          全部页面
        </button>

        {/*
          链接指向已保存的地址，而非输入框里的值：访客当前能打开的只有前者。
          草稿无公开地址，因此不显示该按钮。
        */}
        {page?.status === "published" ? (
          <Button
            variant="outline"
            size="sm"
            nativeButton={false}
            render={
              <a href={`/${page.slug}`} target="_blank" rel="noreferrer">
                <ExternalLinkIcon data-icon="inline-start" />
                查看页面
              </a>
            }
          />
        ) : null}
      </div>

      {/*
        标题、正文与模板表单在同一个容器里，一起为右侧栏让出内边距。右侧栏是固定
        定位的，不让位就会盖住正文。用内边距而不是改变宽度：正文的排版宽度不会在
        首帧跳一下。

        开关收起时内边距归零，主区不留空。时长与曲线取文章、随笔两个编辑器的同一档
        （`duration-(--duration-slow)` 配 `ease-standard`），三处手感一致。
      */}
      <div
        className={cn(
          "transition-[padding] duration-(--duration-slow) ease-standard",
          toolbarOpen ? "lg:pr-[21rem]" : "lg:pr-0",
        )}
      >
        {/*
          标题与副标题按页面的实际呈现样式编辑：左对齐、无边框、沿用页面档字号
          （标题 30/38，sm 起 36/44；副标题 18/28），作者看到的换行与字号
          与访客看到的一致。焦点态保留一层浅底色，避免无边框输入框在键盘操作时
          失去可见焦点。
        */}
        <div className="space-y-1">
          <div className="flex items-center justify-between gap-2">
            <Label
              htmlFor="page-title"
              className="block text-xs font-normal text-muted-foreground"
            >
              标题
            </Label>

            {digest.visible("title") ? (
              <DigestFieldButton
                field="title"
                view={digest.view("title")}
                onRun={() => digest.run("title")}
              />
            ) : null}
          </div>

          {/*
            原生 input 而不是控制台的 `Input`：`Input` 带 `data-slot="input"`，
            会被 `[data-surface="console"] [data-slot="input"]` 铺上一层
            `--console-field` 底色；标题与副标题按页面实际呈现编辑，应当是裸文本。
            类名与 `article-editor.tsx` 的标题一致。
          */}
          <input
            id="page-title"
            value={title}
            /* 生成中禁用：结果回来会直接覆盖该字段，两次改写会互相盖掉。 */
            disabled={digest.view("title").status === "loading"}
            onChange={(event) => update({ title: event.target.value })}
            placeholder="页面标题"
            className="h-auto w-full min-w-0 rounded-none border-0 bg-transparent px-0 py-2 text-[1.875rem] leading-[2.375rem] font-semibold tracking-tight shadow-none outline-none focus-visible:bg-muted/30 focus-visible:ring-0 disabled:opacity-60 sm:text-[2.25rem] sm:leading-[2.75rem] md:text-[2.25rem] md:leading-[2.75rem]"
            aria-invalid={Boolean(errorFor(errors, "title"))}
          />
          {errorFor(errors, "title") ? (
            <p className="text-xs text-destructive">
              {errorFor(errors, "title")}
            </p>
          ) : null}

          <DigestFieldNotice
            view={digest.view("title")}
            undoLabel="标题：撤销生成"
            onUndo={() => digest.undo("title")}
          />
        </div>

        <div className="mt-4 space-y-1">
          <div className="flex items-center justify-between gap-2">
            <Label
              htmlFor="page-subtitle"
              className="block text-xs font-normal text-muted-foreground"
            >
              副标题
            </Label>

            {digest.visible("subtitle") ? (
              <DigestFieldButton
                field="subtitle"
                view={digest.view("subtitle")}
                onRun={() => digest.run("subtitle")}
              />
            ) : null}
          </div>

          {/* 原生 input，理由同标题：控制台的 field 底色不适用于裸文本字段。 */}
          <input
            id="page-subtitle"
            value={subtitle}
            /* 生成中禁用，理由同标题。 */
            disabled={digest.view("subtitle").status === "loading"}
            onChange={(event) => update({ subtitle: event.target.value })}
            placeholder="显示在标题下方，可留空"
            className="h-auto w-full min-w-0 rounded-none border-0 bg-transparent px-0 py-1.5 text-lg leading-7 shadow-none outline-none focus-visible:bg-muted/30 focus-visible:ring-0 disabled:opacity-60 md:text-lg md:leading-7"
            aria-invalid={Boolean(errorFor(errors, "subtitle"))}
          />
          {errorFor(errors, "subtitle") ? (
            <p className="text-xs text-destructive">
              {errorFor(errors, "subtitle")}
            </p>
          ) : null}

          <DigestFieldNotice
            view={digest.view("subtitle")}
            undoLabel="副标题：撤销生成"
            onUndo={() => digest.undo("subtitle")}
          />
        </div>

        {hideBody ? (
          <Card className="mt-4 border-dashed bg-card">
            <CardContent className="space-y-1 py-6">
              <p className="text-sm font-medium">此应用模板不需要页面编辑器。</p>
              <p className="text-xs text-muted-foreground">
                正文数据仍会保存，切换回需要正文的模板后恢复显示。
              </p>
            </CardContent>
          </Card>
        ) : (
          <div className="mt-4 space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <Label>正文</Label>
              <span className="text-xs text-muted-foreground">
                {contentFormat === "lexical" ? EDITOR_NAME : "Markdown"}
                {page ? "（既有页面保持原格式）" : ""}
              </span>
            </div>

            {contentFormat === "lexical" ? (
              <RichTextEditor
                value={content}
                onChange={(value) => update({ content: value })}
                aiTitle={title}
                onEditorReady={setEditor}
              />
            ) : (
              <Textarea
                id={PAGE_CONTENT_ID}
                value={content}
                onChange={(event) => update({ content: event.target.value })}
                placeholder="在此撰写正文"
                className="min-h-[28rem] font-mono text-base leading-7 md:text-base md:leading-7"
              />
            )}

            {errorFor(errors, "content") ? (
              <p className="text-xs text-destructive">
                {errorFor(errors, "content")}
              </p>
            ) : null}
          </div>
        )}

        {/*
          由模板声明的表单。留在主内容区 —— 模板表单可能很长，而右栏只有 19rem。
        */}
        {forms.length > 0 ? (
          <Card className="mt-4">
            <CardHeader>
              <CardTitle>模板表单</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              {templateAvailable ? (
                forms.map((templateForm) => (
                  <div key={templateForm.route} className="space-y-1.5">
                    <Label>{templateForm.label}</Label>
                    <PageFormEditor
                      formId={templateForm.route}
                      value={formData[templateForm.route]}
                      onChange={(value: unknown) =>
                        update({
                          formData: {
                            ...formData,
                            [templateForm.route]: value,
                          },
                        })
                      }
                    />
                  </div>
                ))
              ) : (
                <p className="text-xs text-muted-foreground">
                  模板当前不可用，表单暂不可编辑。
                </p>
              )}
              {errorFor(errors, "formData") ? (
                <p className="text-xs text-destructive">
                  {errorFor(errors, "formData")}
                </p>
              ) : null}
            </CardContent>
          </Card>
        ) : null}
      </div>

      {/*
        右侧栏
        与文章、随笔两个编辑器同一份骨架：`lg` 起固定，窄屏落到正文下方。

        展开状态取自 `useEditorToolbar()`（见 `hooks/use-editor-toolbar.ts`），与顶栏
        开关共用一份。顶栏在 `/dashboard/pages/<id>` 与 `/dashboard/pages/new` 显示该
        开关（见 `dashboard-shell.tsx` 的 `hasEditorToolbar`），收起之后仍能拉回。

        收起时向右平移一个自身宽度加右边距，滑出视口。`lg` 以下不参与，保持在主区
        之后、始终可见、不固定。

        `data-editor-rail` 供浮层定位使用（见 `hooks/use-popover-position.ts`）：
        编辑器工具栏所在层是 `sticky z-20`，浮层写在其中的 `z-50` 出不去，要靠该
        标记把下拉与菜单让到本栏左侧。
      */}
      <aside
        data-editor-rail=""
        className={cn(
          "z-20 max-lg:mt-4 max-lg:w-full lg:fixed lg:top-[5.5rem] lg:right-6 lg:w-[19rem]",
          "lg:transition-transform lg:duration-(--duration-base)",
          !toolbarOpen && "lg:translate-x-[calc(100%+1.5rem)]",
        )}
      >
        {/*
          高度上限加滚动：面板从右侧顶部固定开始，内容比屏幕高时底部的按钮会落到
          屏幕外面，而保存与删除正位于底部。限值扣掉页头与上下留白。
        */}
        <div className="space-y-4 rounded-xl border border-border/70 bg-card/95 p-4 shadow-sm backdrop-blur-md lg:max-h-[calc(100dvh-7rem)] lg:overflow-y-auto">
          {/*
            两个「前台显示」开关。开关与标题、副标题是同一件事的两面，所以放在栏首：
            改完标题往下看一眼就能确认前台到底显示哪个。与页面一起保存，不即时生效。
          */}
          <Section title="页面显示" hint="随页面保存生效，仅影响前台渲染。">
            <div className="space-y-3">
              <ToggleRow
                id="page-show-title"
                label="前台显示标题"
                hint="关闭后前台不显示标题，文字仍保留。"
                checked={showTitle}
                onCheckedChange={(next) => update({ showTitle: next })}
              />
              <ToggleRow
                id="page-show-subtitle"
                label="前台显示副标题"
                hint="关闭后前台不显示副标题，文字仍保留。"
                checked={showSubtitle}
                onCheckedChange={(next) => update({ showSubtitle: next })}
              />
              <ToggleRow
                id="page-show-toc"
                label="前台显示目录"
                hint="关闭后前台隐藏右侧目录，适合首页或展示型页面。"
                checked={showToc}
                onCheckedChange={(next) => update({ showToc: next })}
              />
            </div>
          </Section>

          <Section
            title="页面设计"
            hint="随页面保存生效，调整前台沉浸式导航表现。"
          >
            <div className="space-y-3">
              <ToggleRow
                id="page-immersive-nav"
                label="沉浸式导航栏"
                hint="开启后首块顶部叠加透明导航，滚过首块半数视口后切换为常规导航。"
                checked={immersiveNav}
                onCheckedChange={(next) => update({ immersiveNav: next })}
              />
            </div>
          </Section>

          <Section
            title="地址与模板"
            hint="地址为根路径，可含 / 形成父子路径。"
          >
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <Label htmlFor="page-slug" className="text-xs font-normal">
                  地址
                </Label>

                {digest.visible("slug") ? (
                  <DigestFieldButton
                    field="slug"
                    view={digest.view("slug")}
                    onRun={() => digest.run("slug")}
                  />
                ) : null}
              </div>

              <Input
                id="page-slug"
                value={slug}
                /* 生成中或已设为首页时禁用。 */
                disabled={
                  Boolean(page?.isHomepage) ||
                  digest.view("slug").status === "loading"
                }
                onChange={(event) => update({ slug: event.target.value })}
                placeholder="留空则由标题生成"
                className="font-mono text-sm"
                aria-invalid={Boolean(errorFor(errors, "slug"))}
              />
              {page?.isHomepage ? (
                <p className="text-[11px] leading-relaxed text-warning">
                  当前页面已设为首页，路径已锁定且原路径路由关闭；如需修改请先在「外观 / 首页设计」切换首页。
                </p>
              ) : null}

              {/*
                实时判定结果。具体原因由动作层返回的 conflict.kind 与 message 决定，
                客户端只负责措辞，不自行列举路由或保留前缀。
              */}
              <p
                id="page-slug-status"
                aria-live="polite"
                className={cn(
                  "text-[11px] leading-relaxed",
                  slugCheck.status === "available" && "text-success",
                  slugCheck.status === "conflict" && "text-destructive",
                  slugCheck.status !== "available" &&
                    slugCheck.status !== "conflict" &&
                    "text-muted-foreground",
                )}
              >
                {slugCheck.status === "checking"
                  ? "正在检查地址。"
                  : slugCheck.status === "available"
                    ? `/${slugCheck.path} 可用。`
                    : slugCheck.status === "conflict"
                      ? `${deriveSlugReason(slugCheck.kind)}：${slugCheck.message}${
                          derivedFromTitle
                            ? " 保存时系统会另找一个空闲地址。"
                            : ""
                        }`
                      : derivedFromTitle && derivedSlug !== ""
                        ? `留空时将使用 /${derivedSlug}。`
                        : derivedFromTitle
                          ? "标题无法推导出英文地址，请手动填写。"
                          : "填写后将实时检查地址是否可用。"}
              </p>

              {errorFor(errors, "slug") ? (
                <p className="text-xs text-destructive">
                  {errorFor(errors, "slug")}
                </p>
              ) : null}

              <DigestFieldNotice
                view={digest.view("slug")}
                undoLabel="地址：撤销生成"
                onUndo={() => digest.undo("slug")}
              />
            </div>

            {/*
              正文格式只在新建时可选。既有页面的格式已经定了，混排会同时留下两套
              正文 —— 此处出现一个下拉只会让人以为可以改。
            */}
            {page ? null : (
              <div className="space-y-1.5">
                <Label htmlFor="page-format" className="text-xs font-normal">
                  正文格式
                </Label>
                <Select
                  value={contentFormat}
                  items={CONTENT_FORMATS.map((format) => ({
                    value: format.id,
                    label: format.label,
                  }))}
                  onValueChange={(value) => {
                    const next = value as "markdown" | "lexical";
                    update({ contentFormat: next, content: "" });
                  }}
                >
                  <SelectTrigger id="page-format" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {CONTENT_FORMATS.map((format) => (
                      <SelectItem key={format.id} value={format.id}>
                        {format.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <p className="text-[11px] leading-relaxed text-muted-foreground">
                  保存后不再转换。
                </p>
              </div>
            )}

            <div className="space-y-1.5">
              <Label htmlFor="page-template" className="text-xs font-normal">
                页面模板
              </Label>
              <Select
                value={templateId}
                items={templateChoices.map((template) => ({
                  value: template.id,
                  label: template.available
                    ? template.label
                    : `${template.label}（不可用）`,
                }))}
                onValueChange={(value) => {
                  const next = templateChoices.find(
                    (template) => template.id === value,
                  );

                  if (next?.available) update({ templateId: next.id });
                }}
              >
                <SelectTrigger id="page-template" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {templateChoices.map((template) => (
                    <SelectItem
                      key={template.id}
                      value={template.id}
                      disabled={!template.available}
                    >
                      {template.available
                        ? template.label
                        : `${template.label}（不可用）`}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-[11px] leading-relaxed text-muted-foreground">
                {selectedTemplate?.description ??
                  (templates.length === 0
                    ? "暂无已注册的页面模板。"
                    : templateAvailable
                      ? "模板决定页面外壳与正文位置。"
                      : "模板当前不可用，前台会显示「该功能已关闭」。")}
              </p>
              {errorFor(errors, "templateId") ? (
                <p className="text-xs text-destructive">
                  {errorFor(errors, "templateId")}
                </p>
              ) : null}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="page-sort" className="text-xs font-normal">
                排序
              </Label>
              <Input
                id="page-sort"
                inputMode="numeric"
                value={sortOrder}
                onChange={(event) => update({ sortOrder: event.target.value })}
              />
              <p className="text-[11px] leading-relaxed text-muted-foreground">
                数值较小的页面排在前面。
              </p>
            </div>
          </Section>

          <Section title="摘要与推流">
            <div className="space-y-1.5">
              <Label htmlFor="page-excerpt" className="text-xs font-normal">
                摘要
              </Label>
              <Textarea
                id="page-excerpt"
                value={excerpt}
                onChange={(event) => update({ excerpt: event.target.value })}
                placeholder="用于页面列表的简介，可留空"
                className="min-h-20"
              />
              {errorFor(errors, "excerpt") ? (
                <p className="text-xs text-destructive">
                  {errorFor(errors, "excerpt")}
                </p>
              ) : null}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="page-seo-title" className="text-xs font-normal">
                推流标题
              </Label>
              <Input
                id="page-seo-title"
                value={seoTitle}
                onChange={(event) => update({ seoTitle: event.target.value })}
                placeholder="留空则使用页面标题"
              />
            </div>

            <div className="space-y-1.5">
              <Label
                htmlFor="page-seo-description"
                className="text-xs font-normal"
              >
                推流描述
              </Label>
              <Textarea
                id="page-seo-description"
                value={seoDescription}
                onChange={(event) =>
                  update({ seoDescription: event.target.value })
                }
                placeholder="留空则使用站点描述"
                className="min-h-20"
              />
            </div>
          </Section>

          {/* --- 内容审核：提交后按补充、移除、润色分组列出建议 --- */}
          <ReviewPanel controller={review} />

          {/*
            吸附条：页面状态、保存、删除
            三项都改「本页存在何种状态」，不是写作时的操作，所以放在底部、
            与正文隔开，滚动时吸附在栏底。

            `sticky` 与 `-bottom-4` 与文章编辑器的对应位置逐条一致：`bottom: 0` 对齐的是
            滚动容器的 padding box，而容器有 `p-4`，会留出一道 16px 的缝；负的
            `bottom` 让吸附线落到 padding 区之外。
          */}
          <div className="-bottom-4 -mx-4 sticky z-10 border-t border-border/60 bg-card/95 px-4 pt-3 pb-1 backdrop-blur-md max-lg:bottom-0">
            <div
              className={cn(
                "flex items-center justify-between gap-2",
                showIndicator && "pb-2",
              )}
            >
              <Label htmlFor="page-status" className="text-xs font-medium">
                页面状态
              </Label>
              {showIndicator ? (
                <SaveIndicator state={saveState} dirty={dirty} />
              ) : null}
            </div>

            <Select
              value={status}
              items={STATUS_OPTIONS.map((option) => ({
                value: option.value,
                label: option.label,
              }))}
              onValueChange={(value) => void changeStatus(value as PageStatus)}
            >
              <SelectTrigger
                id="page-status"
                className="w-full"
                disabled={pending || Boolean(page?.isHomepage)}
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

            <p className="mt-1.5 text-[11px] leading-relaxed text-muted-foreground">
              切到「发布」需确认，保存后对访客生效。
            </p>

            <Button
              type="button"
              className="mt-2 w-full"
              onClick={() => void save()}
              disabled={pending || explicitSlugConflict}
            >
              {pending ? (
                <Loader2Icon className="animate-spin" data-icon="inline-start" />
              ) : (
                <SaveIcon data-icon="inline-start" />
              )}
              {pending ? "保存中…" : "保存"}
            </Button>

            <p className="mt-2 text-[11px] leading-relaxed text-muted-foreground">
              未保存的改动保留在本浏览器，重新进入本页时恢复。
            </p>

            {page ? (
              <div className="mt-3 border-t border-border/60 pt-3">
                <Button
                  type="button"
                  variant="destructive"
                  size="sm"
                  className="w-full"
                  onClick={() => void remove()}
                  disabled={pending || Boolean(page?.isHomepage)}
                >
                  <Trash2Icon data-icon="inline-start" />
                  {page?.isHomepage ? "首页页面不可删除" : "删除页面"}
                </Button>
              </div>
            ) : null}
          </div>
        </div>
      </aside>
    </div>
  );
}
