"use client";

import {
  CalendarDaysIcon,
  CheckIcon,
  FileTextIcon,
  HeartIcon,
  Loader2Icon,
  LockIcon,
  SparklesIcon,
  Trash2Icon,
} from "lucide-react";
import type { LexicalEditor } from "lexical";
import * as React from "react";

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
import { RichTextEditor } from "@/components/editor/rich-text-editor";
import { pushContentUpdateAction } from "@/lib/actions/realtime";
import {
  SaveIndicator,
  type SaveState,
} from "@/components/editor/save-indicator";
import { Section, ToggleRow } from "@/components/editor/settings-primitives";
import { useModal } from "@/components/feedback/modal";
import { useToast } from "@/components/feedback/toast";
import { Button } from "@/components/ui/button";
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
import {
  clearEssayPasswordAction,
  deleteEssayAction,
  patchEssayAction,
  patchEssayMetaAction,
  setEssayPasswordAction,
  setEssayStatusAction,
} from "@/lib/actions/essays";
import type { Essay, EssayStatus, EssayTopic } from "@/lib/db/schema";
import { $buildAiTextContext, $readAiContextText } from "@/lib/lexical/ai-context";
import { $readReviewBlocks } from "@/lib/lexical/review-nodes";
import { collectPlainText } from "@/lib/lexical/plain-text";
import { cn } from "@/lib/utils";
import {
  MAX_EXCERPT_LENGTH,
  MAX_TITLE_LENGTH,
  slugFromNow,
  slugify,
} from "@/lib/validation/articles";
import {
  MAX_MOOD_LENGTH,
  MAX_RECIPIENT_LENGTH,
  MAX_SENDER_LENGTH,
  MAX_WEATHER_LENGTH,
} from "@/lib/validation/essays";

/**
 * 随笔编辑器。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  正文面板与文章共用同一个组件
 * ══════════════════════════════════════════════════════════════════════════
 * `RichTextEditor` 是这一层唯一真正通用的东西 —— 它不认识文章、保存或后台，只收一个
 * 字符串、报出变化。管理员 2026-09-13 定的理由是「以后会加新的正则特殊格式、MD 组件，
 * 以及可能会重构为富文本」，所以正文编辑器必须共用 —— 而那个重构后来真的发生了
 * （`MarkdownEditor` 换成了 Lexical，见 `rich-text-editor.tsx`），两处只改了一行 import
 * 就都跟上了。若当初各写一份，这次就要实现两遍，而漂移的表现会是「文章里能用的写法，
 * 随笔里不生效」。
 *
 * 侧栏（`Section` / `ToggleRow` / `SaveIndicator`）也是共用的，但那三个是**排版件**
 * —— 共用它们是为了外观一致，与正文那条理由不同。带业务含义的控件没有共用：文章那边
 * 的分类、标签、封面、关联阅读与随笔没有关系。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  两种保存时机
 * ══════════════════════════════════════════════════════════════════════════
 * 标题、slug、正文走**失焦自动保存**（正文另加 1.5 秒防抖）；心情、天气、书签、专题
 * 是**改完即生效** —— 它们是一个控件上的一次明确选择，不该被一次正文失焦连带写回，
 * 也不该与用户正在操作的那个控件打架。
 *
 * 传给服务端的一律是「这个字段的新值」，不是整组字段：后者会让并发编辑里的后一次保存
 * 覆盖掉前一次。
 */

/** 专题下拉里「不属于任何专题」那一项的值。 */
const NO_TOPIC = "__none__";

const STATUS_OPTIONS = [
  { value: "draft", label: "草稿 — 不公开" },
  { value: "published", label: "已发布 — 公开可见" },
] as const;

export function EssayEditor({
  essay,
  topics,
}: {
  essay: Essay;
  topics: readonly EssayTopic[];
}) {
  const toast = useToast();
  const modal = useModal();

  // 这个页面不会切换随笔，id 固定不变，无需 state。
  const essayId = essay.id;

  const [title, setTitle] = React.useState(essay.title);
  const [slug, setSlug] = React.useState(essay.slug);
  const [content, setContent] = React.useState(essay.content);
  const [excerpt, setExcerpt] = React.useState(essay.excerpt ?? "");
  const [status, setStatus] = React.useState<EssayStatus>(essay.status);

  const [mood, setMood] = React.useState(essay.mood ?? "");
  const [weather, setWeather] = React.useState(essay.weather ?? "");
  const [bookmark, setBookmark] = React.useState(essay.bookmark);
  const [topicId, setTopicId] = React.useState(essay.topicId ?? NO_TOPIC);
  const [recipient, setRecipient] = React.useState(essay.recipient ?? "");
  const [sender, setSender] = React.useState(essay.sender ?? "");
  const [isPrivate, setIsPrivate] = React.useState(essay.isPrivate);

  /**
   * 侧栏那份草稿与库里那一行的差异 —— 与「保存按钮要写什么」用的是同一个判据。
   *
   * ⚠️ 用 `useMemo` 而不是 `useState` + 每次改动时置位。

  那是「用副作用同步派生值」的另一半：置位的写法必须在**每一个**控件的 onChange
  里记得调一次，漏掉一个的症状是「改了它、关页面却不拦」—— 而那种漏不会报错。
  算出来就没有这个口子。

  依赖数组列的是那七个字段 —— 它们任何一个变了都要重算。
  */
  const metaPatch = React.useMemo(
    () => metaPatchFromEssay(),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 判据是那七个字段本身，函数每次渲染都是新的
    [excerpt, mood, weather, recipient, sender, isPrivate, bookmark, topicId, essay],
  );

  const metaDirty = metaPatch !== null;

  /**
   * 服务端当前记着的发布状态。
   *
   * ⚠️ 保存按钮提交的是一整批改动，所以发表状态那个下拉框**只改本地**。判断「状态
   * 到底改了没有」得拿它比，不能拿 `status` 比 —— 走到保存那一步时本地的 `status`
   * 早就等于选中的那个值了，拿它当判据会让状态永远提交不上去。
   */
  const lastSavedStatus = React.useRef<EssayStatus>(essay.status);


  /*
    密码框**永远从空开始**，而且不回显。

    库里那一列装的是「哈希再封存」的串，回显它没有任何意义（谁也读不懂），
    而把它的存在显示成一个已填的输入框会让人以为看到了自己的密码。

    留空 = 不修改 —— 与设置系统那几个 secret 控件同一套约定。
  */
  const [password, setPassword] = React.useState("");
  const [passwordBusy, setPasswordBusy] = React.useState(false);
  /*
    有没有已经设过密码。用服务端那一行判断，**不看本地 state** ——
    本地那份在保存成功之前是陈旧的，用它会让「已设置」的提示晚一拍才出现。
  */
  const [hasPassword, setHasPassword] = React.useState(
    essay.privatePasswordHash !== null,
  );

  /*
    存密码。**留空表示不修改** —— 与设置系统那几个只写控件同一套约定，
    所以这里不做「空串 = 清空」：清空走下面那个独立按钮，它是一个明确的动作。

    密码不走 `saveMeta`：那一条传的是一个值，而密码要先哈希再封存。混在同一条
    通道上迟早有人把明文传进去。
  */
  const savePassword = React.useCallback(async () => {
    const next = password.trim();
    if (next === "") return;

    setPasswordBusy(true);
    try {
      const result = await setEssayPasswordAction(essay.id, next);
      if (!result.ok) {
        toast.error("保存失败", result.message);
        return;
      }

      setPassword("");
      setHasPassword(true);
      /*
        ⚠️ 设密码会**同时把这一篇设为私密**（服务层那条判据：给公开的随笔设密码
        挡不住任何人）。所以本地那个开关要跟着动，否则界面显示「未私密」而库里
        已经是私密了 —— 下一次页刷新时它会突然自己打开，看起来像设置没保存住。
      */
      setIsPrivate(true);
      toast.success("密码已设置");
    } finally {
      setPasswordBusy(false);
    }
  }, [essay.id, password, toast]);

  /* 撤掉密码。这一篇**仍然是私密的**（只是变成只有作者看得见）。 */
  const clearPassword = React.useCallback(async () => {
    setPasswordBusy(true);
    try {
      const result = await clearEssayPasswordAction(essay.id);
      if (!result.ok) {
        toast.error("操作失败", result.message);
        return;
      }

      setPassword("");
      setHasPassword(false);
      toast.success("密码已撤除");
    } finally {
      setPasswordBusy(false);
    }
  }, [essay.id, toast]);

  const [saveState, setSaveState] = React.useState<SaveState>("idle");

  // 与上一次服务端确认的内容是否有差异，用于「离开前提醒」与未保存指示。
  const [dirty, setDirty] = React.useState(false);

  /**
   * 「有还没落库的东西」—— 指示器与离开前的浏览器拦截都读它。
   *
   * ⚠️ 它是算出来的，不是一个自己维护的 state（正文那边那个 `dirty` 是，因为它是
   * 由输入事件驱动的）。两者或起来，就不存在「清掉一个忘了另一个」。
   */
  const hasUnsaved = dirty || metaDirty;


  /*
    正文编辑器的实例。导入导出的按钮在这一层（`LexicalComposer` 外面），
    拿不到 context —— 所以由编辑器通过 `onEditorReady` 交出来。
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
   * `patchEssayAction` 会先把补丁合并到数据库中的原记录再整体校验，因此只保存标题
   * 不会误清空正文。
   */
  const save = React.useCallback(
    async (
      patch: Parameters<typeof patchEssayAction>[1],
      options?: { silent?: boolean; label?: string },
    ) => {
      setSaveState("saving");

      try {
        const result = await patchEssayAction(essayId, patch);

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
    /*
      ⚠️ `setDirty` 也在依赖里 —— 它是个 state setter，本来不必列（引用恒定），
      但 React Compiler 会拿这里写的依赖与它自己推断出来的比：这一串里少了
      `setDirty` 它就整块跳过优化，并把它报成一个 lint 错误。列上没有任何运行时
      代价，而少列会让整个编辑器组件退出编译器的优化范围。
    */
    [essayId, toast, setDirty],
  );

  /* ---------------------------------------------------------------------- */
  /* 正文防抖自动保存                                                        */
  /* ---------------------------------------------------------------------- */

  const contentDirty = React.useRef(false);

  /*
    保存函数放进 ref，供定时器调用。

    在 effect 里赋值，而不是在渲染期间 —— 渲染期间写 ref 是 React 明确禁止的行为
    （并发渲染下会被丢弃或重复）。
  */
  const saveRef = React.useRef(save);
  React.useEffect(() => {
    saveRef.current = save;
  }, [save]);

  React.useEffect(() => {
    if (!contentDirty.current) return;

    // 短暂的静默窗口：长到正常打字的停顿不会每敲一个字就发请求，短到意外崩溃
    // 损失的输入有限。
    const timer = window.setTimeout(() => {
      contentDirty.current = false;
      void saveRef.current(
        { content, contentFormat: "lexical" },
        { silent: true, label: "正文已自动保存" },
      );
    }, 1500);

    return () => window.clearTimeout(timer);
  }, [content]);

  function handleContentChange(value: string) {
    setContent(value);
    setDirty(true);
    contentDirty.current = true;
  }

  /** 正文失焦时立刻结清待保存的内容。 */
  function handleContentBlur() {
    if (!contentDirty.current) return;
    contentDirty.current = false;
    void saveRef.current(
      { content, contentFormat: "lexical" },
      { silent: true, label: "正文已自动保存" },
    );
  }

  /* ---------------------------------------------------------------------- */
  /* 带未保存内容离开                                                        */
  /* ---------------------------------------------------------------------- */

  React.useEffect(() => {
    if (!hasUnsaved) return;

    /*
      刷新或关闭标签页只能靠浏览器原生对话框拦截 —— 自定义弹窗做不到，因为脚本能执行
      时导航已经提交了。返回字符串是标准写法，现代浏览器会显示自己的通用文案。
    */
    function onBeforeUnload(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = "";
    }

    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [hasUnsaved]);

  /* ---------------------------------------------------------------------- */
  /* 元数据：改完即生效                                                      */
  /* ---------------------------------------------------------------------- */

  /*
    ══════════════════════════════════════════════════════════════════════════
      侧栏那一份元数据是**算出来的草稿**，不是「改一下就存一下」
    ══════════════════════════════════════════════════════════════════════════
    上一版每一个控件各自发一次服务端动作。那个立场单看每一项都对，但它漏算了一件事：
    这些选择属于同一篇随笔。

    作者改心情、又改天气、又挑专题，是一件「把这一篇改好了」的事，而上一版把它拆成
    几次各自为政的写入 —— 中途关掉页面会留下半改不改的，而每一次写入都要处理自己的
    失败。

    ── 为什么这里用「算出来」而不是像文章那边一样维护一个 dirty 标志 ──────────
    那边那一块面板自己带一份对象草稿（控件与它一一对应），而这边七个字段本来就是
    这个组件里的独立 state。既然比对的两个端点这里都有，就没有必要再维护一个会
    忘记复位的标志 —— 见下面 `metaDirty`。

    ⚠️ 密码**不在**这份草稿里：它要先哈希再封存，不是「一个字段的新值」，
    所以它仍然走自己那条路（`setPassword` / `clearPassword`），立即生效。
  */

  /**
   * 侧栏草稿相对库里那一行的差异。没有差异时返回 `null`。
   *
   * ⚠️ 它同时是「有没有未保存的改动」与「保存时写什么」的**唯一判据**。分开写的话，
   * 两份迟早会走散，而症状是「界面说有未保存的改动，点保存却什么都没写」（或者反过来）。
   */
  function metaPatchFromEssay(): Parameters<typeof patchEssayMetaAction>[1] | null {
    const patch: Parameters<typeof patchEssayMetaAction>[1] = {};

    if (excerpt !== (essay.excerpt ?? "")) patch.excerpt = excerpt;
    if (mood !== (essay.mood ?? "")) patch.mood = mood;
    if (weather !== (essay.weather ?? "")) patch.weather = weather;
    if (recipient !== (essay.recipient ?? "")) patch.recipient = recipient;
    if (sender !== (essay.sender ?? "")) patch.sender = sender;
    if (isPrivate !== essay.isPrivate) patch.isPrivate = isPrivate;
    if (bookmark !== essay.bookmark) patch.bookmark = bookmark;

    const currentTopic = essay.topicId ?? NO_TOPIC;
    if (topicId !== currentTopic) {
      // `NO_TOPIC` 是界面上的哨兵，库里那一列存的是 null。
      patch.topicId = topicId === NO_TOPIC ? null : topicId;
    }

    return Object.keys(patch).length > 0 ? patch : null;
  }

  /* ---------------------------------------------------------------------- */
  /* 状态与删除                                                              */
  /* ---------------------------------------------------------------------- */

  /**
   * 提交发布状态。
   *
   * ⚠️ 比的是**服务端已知的那个状态**（`lastSavedStatus`），不是本地的 `status`。
   * 那个下拉框只改本地（见保存按钮那一段），所以走到这里时本地的早就等于 `next`
   * 了 —— 拿它当判据会在第一行就返回，状态于是永远提交不上去。
   *
   * 返回 `true` 表示真的写成功了（或本来就不需要写），调用方据此决定要不要把那个
   * 基准往前推。
   */
  async function handleStatusChange(next: EssayStatus): Promise<boolean> {
    if (next === lastSavedStatus.current) return true;

    const isPublishing = next === "published";

    const confirmed = await modal.confirm({
      size: isPublishing ? "sm" : "md",
      variant: isPublishing ? "confirm" : "warning",
      title: isPublishing ? "确认发布此随笔？" : "确认转为草稿？",
      description: isPublishing
        ? "发布后这篇随笔将出现在公开页面上。"
        : "转为草稿后，发布时间将被清空，公开地址不再可访问。",
      primaryLabel: isPublishing ? "确认发布" : "转为草稿",
      cancelLabel: "取消",
    });

    if (!confirmed) return false;

    setStatusPending(true);
    try {
      const result = await setEssayStatusAction(essayId, next);

      if (!result.ok) {
        toast.error("操作失败", result.message);
        return false;
      }

      toast.success(isPublishing ? "随笔已发布" : "已转为草稿");
      return true;
    } finally {
      setStatusPending(false);
    }
  }

  async function handleDelete() {
    const confirmed = await modal.confirm({
      size: "md",
      variant: "warning",
      title: "删除此随笔？",
      description: "此操作不可撤销。",
      content: (
        <p className="font-medium text-foreground">《{title}》</p>
      ),
      primaryLabel: "永久删除",
      cancelLabel: "取消",
    });

    if (!confirmed) return;

    setDeleting(true);
    try {
      await deleteEssayAction(essayId);
      // 成功后 action 会重定向，重定向信号以异常形式抛出，属于正常路径。
    } catch {
      // 交给重定向处理。
    } finally {
      setDeleting(false);
    }
  }

  const shownSlug = slug || slugify(title);
  const busy = deleting || statusPending;

  /*
    蝶儿导读：标题、摘要与 Slug 三个按钮。

    正文取编辑器里的纯文本投影，不读 `content` 存的 Lexical state：投影只做一次，
    而在编辑器上下文里取到的正是作者此刻看到的正文。

    落库时机与手工编辑一致：标题与 Slug 立即静默保存，摘要进侧栏草稿，等保存按钮
    一起提交。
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
        void save({ title: value, slug: shownSlug }, { silent: true });

        return { ok: true };
      }

      if (field === "excerpt") {
        setExcerpt(value);
        return { ok: true };
      }

      if (field === "slug") {
        setSlugTouched(true);
        setSlug(value);
        setDirty(true);

        const result = await patchEssayAction(essayId, { slug: value });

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
    /*
      `setDirty` 与 `setSlugTouched` 也在依赖里：两个都是 state setter，引用恒定，
      但 React Compiler 会拿此处写的依赖与推断结果比对，少两个就整块跳过优化并报成
      lint 错误。理由与下方 `save` 的依赖数组相同。
    */
    [essayId, save, shownSlug, setDirty, setSlugTouched],
  );

  const digest = useDigest({
    kind: "essay",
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
   * 提交侧栏那份草稿。**只写真的变了的那些键。**
   *
   * 失败不回滚本地 state —— 界面保持用户刚才的选择，同时给出一次错误提示，让他能再试。
   * 直接回滚会让那个控件「自己跳回去」，而用户并不知道刚才发生了什么。
   */
  async function commitMeta(): Promise<boolean> {
    if (metaPatch === null) return true;

    try {
      const result = await patchEssayMetaAction(essayId, metaPatch);

      if (!result.ok) {
        toast.error("设置保存失败", result.message);
        return false;
      }

      return true;
    } catch {
      toast.error("设置保存失败", "网络异常。请重试。");
      return false;
    }
  }

  /**
   * 保存按钮按下时做的事。**顺序有意义。**
   *
   *   1. 正文（这一层管的，停止输入 1.5 秒也会自己落一次）；
   *   2. 侧栏那份草稿；
   *   3. 发布状态 —— 它要弹一次确认框，而且它改变的是**别人看得见什么**，
   *      所以放在最后：前面还有没落库的东西时，不该先问「要发布吗」。
   *
   * 反过来的顺序（先发布）有一个具体的坏结果：正文没存上、随笔却已经公开了，
   * 读者看到的是一篇短了一截的，而作者手上那条「保存失败」还在转。
   */
  async function saveEverything() {
    const statusChanged = status !== lastSavedStatus.current;

    const saved = await save(
      { content, contentFormat: "lexical" },
      statusChanged ? { silent: true } : { label: "全部内容已保存" },
    );

    if (!saved) return;

    if (!(await commitMeta())) return;

    if (statusChanged) {
      const ok = await handleStatusChange(status);
      if (ok) lastSavedStatus.current = status;
    }

    /*
      ── 告诉前台的访客：这一篇改完了 ──────────────────────────────────

      ⚠️ **只有已发布的才推**，理由与文章编辑器那一处同一条：草稿改一百次，
      访客那边一个字都看不到，推的话是让所有正在读站的人白刷一次页面。

      ⚠️ 位置在序列**全部成功之后**，不是塞在 `save()` 里 —— 那个函数同时被标题
      失焦与正文防抖用着。更详细的论证见 `lib/actions/realtime.ts` 的文件头。

      📌 推送失败不上报：它只意味着「这一刻正在读的人没刷到」，而内容已经存好了。
    */
    if (status === "published") {
      void pushContentUpdateAction("essay").catch(() => {
        // 见上：推送失败不影响这次保存的结果。
      });
    }
  }

  return (
    <div className="relative">
      {/*
        文件操作与保存状态 —— 位置与理由同 `article-editor.tsx` 那一处：
        在标题行上面、编辑器外面，且不跟着右侧栏的让位一起缩进。

        ⚠️ 箭头方向按**用户视角**取（导入朝下、导出朝上），理由见
        `article-editor.tsx` 同一处的注释。
      */}
      <div className="mb-2 flex items-center justify-end">
        <SaveIndicator state={saveState} dirty={hasUnsaved} />
      </div>

      <div>
        <RichTextEditor
          value={content}
          onChange={handleContentChange}
          onBlur={handleContentBlur}
          ariaLabel="正文"
          aiTitle={title}
          onEditorReady={setEditor}
          bodyClassName="mx-auto w-full sm:max-w-[calc(var(--essay-body-width)+8rem)]"
          primaryAction={
            <Button
              type="button"
              size="sm"
              disabled={saveState === "saving"}
              onClick={() => void saveEverything()}
            >
              {saveState === "saving" ? (
                <Loader2Icon className="animate-spin" data-icon="inline-start" />
              ) : (
                <CheckIcon data-icon="inline-start" />
              )}
              {saveState === "saving" ? "保存中…" : "保存"}
            </Button>
          }
          toolCategories={[
            {
              id: "basic",
              label: "摘要与状态",
              description: "发布状态、摘要、公开地址与删除操作。",
              icon: <FileTextIcon />,
              content: (
                <div className="space-y-4">
                  <Section title="状态">
                    <Select
                      items={STATUS_OPTIONS}
                      value={status}
                      onValueChange={(next) => setStatus(next as EssayStatus)}
                      disabled={busy}
                    >
                      <SelectTrigger className="w-full" aria-label="发布状态">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {STATUS_OPTIONS.map((entry) => (
                          <SelectItem key={entry.value} value={entry.value}>
                            {entry.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </Section>

                  <Section title="摘要" hint="留空时由正文首段自动兜底。">
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <Label htmlFor="essay-excerpt" className="text-xs font-normal">
                          摘要
                        </Label>

                        {digest.visible("excerpt") ? (
                          <DigestFieldButton
                            field="excerpt"
                            view={digest.view("excerpt")}
                            onRun={() => digest.run("excerpt")}
                          />
                        ) : null}
                      </div>

                      <Textarea
                        id="essay-excerpt"
                        value={excerpt}
                        rows={3}
                        disabled={digest.view("excerpt").status === "loading"}
                        maxLength={MAX_EXCERPT_LENGTH}
                        onChange={(e) => setExcerpt(e.target.value)}
                        placeholder="将呈现于列表页与搜索结果中的一句话。"
                        className="min-h-20 text-xs"
                      />

                      <DigestFieldNotice
                        view={digest.view("excerpt")}
                        undoLabel="摘要：撤销生成"
                        onUndo={() => digest.undo("excerpt")}
                      />
                    </div>
                  </Section>

                  <Section title="公开地址">
                    {status === "published" ? (
                      <a
                        href={`/essays/${essay.slug}`}
                        target="_blank"
                        rel="noreferrer noopener"
                        className="block truncate font-mono text-xs text-muted-foreground underline underline-offset-4"
                      >
                        /essays/{essay.slug}
                      </a>
                    ) : (
                      <p className="text-[11px] leading-relaxed text-muted-foreground">
                        草稿没有公开地址。发布后这一篇将出现在 /essays/{essay.slug}。
                      </p>
                    )}
                  </Section>

                  <div className="border-t border-border/60 pt-4">
                    <Button
                      type="button"
                      variant="destructive"
                      className="w-full"
                      onClick={() => void handleDelete()}
                      disabled={busy}
                    >
                      <Trash2Icon data-icon="inline-start" />
                      删除这篇随笔
                    </Button>
                  </div>
                </div>
              ),
            },
            {
              id: "mood",
              label: "心境与书信",
              description: "写作时的心情、天气，以及收发件人落款。",
              icon: <HeartIcon />,
              content: (
                <div className="space-y-4">
                  <Section
                    title="写作时的样子"
                    hint="以下选项仅影响当前随笔的呈现，不影响公开状态。"
                  >
                    <div className="space-y-1.5">
                      <Label htmlFor="essay-mood" className="text-xs font-normal">
                        心情
                      </Label>
                      <Input
                        id="essay-mood"
                        value={mood}
                        maxLength={MAX_MOOD_LENGTH}
                        onChange={(e) => setMood(e.target.value)}
                        placeholder="例如：平静"
                      />
                    </div>

                    <div className="space-y-1.5">
                      <Label htmlFor="essay-weather" className="text-xs font-normal">
                        天气
                      </Label>
                      <Input
                        id="essay-weather"
                        value={weather}
                        maxLength={MAX_WEATHER_LENGTH}
                        onChange={(e) => setWeather(e.target.value)}
                        placeholder="例如：晴"
                      />
                    </div>
                  </Section>

                  <Section
                    title="书信落款"
                    hint="收件人与发件人。填写后在前台展示，留空则隐藏。"
                  >
                    <div className="space-y-1.5">
                      <Label htmlFor="essay-recipient" className="text-xs font-normal">
                        收件人
                      </Label>
                      <Input
                        id="essay-recipient"
                        value={recipient}
                        maxLength={MAX_RECIPIENT_LENGTH}
                        onChange={(e) => setRecipient(e.target.value)}
                        placeholder="例如：三年后的我"
                      />
                    </div>

                    <div className="space-y-1.5">
                      <Label htmlFor="essay-sender" className="text-xs font-normal">
                        发件人
                      </Label>
                      <Input
                        id="essay-sender"
                        value={sender}
                        maxLength={MAX_SENDER_LENGTH}
                        onChange={(e) => setSender(e.target.value)}
                        placeholder="例如：此刻的我"
                      />
                    </div>
                  </Section>
                </div>
              ),
            },
            {
              id: "privacy",
              label: "私密与归类",
              description: "私密访问密码、所属专题与书签标记。",
              icon: <LockIcon />,
              content: (
                <div className="space-y-4">
                  <Section
                    title="私密"
                    hint="未设密码时仅作者本人可见，访客访问地址返回 404。"
                  >
                    <ToggleRow
                      id="essay-private"
                      label="设为私密"
                      hint={
                        hasPassword
                          ? "已设密码：访客需输入密码后方可阅读。"
                          : "未设密码：访客不可见当前随笔。"
                      }
                      checked={isPrivate}
                      onCheckedChange={(next) => setIsPrivate(next)}
                    />

                    {isPrivate ? (
                      <div className="space-y-2 border-t border-border/60 pt-3">
                        <Label
                          htmlFor="essay-private-password"
                          className="text-xs font-normal"
                        >
                          {hasPassword ? "更换密码" : "设置密码"}
                        </Label>

                        <div className="flex gap-2">
                          <Input
                            id="essay-private-password"
                            type="password"
                            value={password}
                            autoComplete="off"
                            data-1p-ignore
                            placeholder={
                              hasPassword
                                ? "已设置（留空表示不修改）"
                                : "为当前随笔设置访问密码"
                            }
                            onChange={(e) => setPassword(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key !== "Enter") return;
                              e.preventDefault();
                              void savePassword();
                            }}
                          />
                          <Button
                            type="button"
                            variant="outline"
                            disabled={passwordBusy || password.trim() === ""}
                            onClick={() => void savePassword()}
                          >
                            保存
                          </Button>
                        </div>

                        {hasPassword ? (
                          <div className="flex items-start justify-between gap-3">
                            <p className="text-[11px] leading-relaxed text-muted-foreground">
                              已经有密码。留空保存不会改动它。撤除之后这一篇仍然是私密的，
                              只是除了你谁都看不见。
                            </p>
                            <Button
                              type="button"
                              variant="ghost"
                              disabled={passwordBusy}
                              onClick={() => void clearPassword()}
                            >
                              撤除
                            </Button>
                          </div>
                        ) : null}
                      </div>
                    ) : null}
                  </Section>

                  <Section title="归类">
                    <Select
                      items={[
                        { value: NO_TOPIC, label: "不属于任何专题" },
                        ...topics.map((topic) => ({
                          value: topic.id,
                          label: topic.name,
                        })),
                      ]}
                      value={topicId}
                      onValueChange={(next) => {
                        if (next === null) return;
                        setTopicId(next);
                      }}
                    >
                      <SelectTrigger className="w-full" aria-label="专题">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value={NO_TOPIC}>不属于任何专题</SelectItem>
                        {topics.map((topic) => (
                          <SelectItem key={topic.id} value={topic.id}>
                            {topic.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </Section>

                  <Section title="标记">
                    <ToggleRow
                      id="essay-bookmark"
                      label="加书签"
                      hint="列表以绸带标出当前随笔，便于日后回看。"
                      checked={bookmark}
                      onCheckedChange={(next) => setBookmark(next)}
                    />
                  </Section>
                </div>
              ),
            },
            {
              id: "review",
              label: "AI 审校",
              description: "提交随笔进行补充、移除与润色建议。",
              icon: <SparklesIcon />,
              content: <ReviewPanel controller={review} />,
            },
          ]}
          headerSlot={
            <div className="space-y-3">
              <div className="space-y-1.5">
                <Label htmlFor="essay-title" className="sr-only">
                  标题
                </Label>
            {/*
              带边框的输入框，用更大的字号与高度把标题的层级抬起来。字号必须在
              `md:` 断点重新声明：`Input` 内置了 `md:text-sm`，而 `cn()` 只拼接
              类名、不做冲突合并（它不是 tailwind-merge），内置规则会留在最后生效。
            */}
            {/*
              无框，与文章编辑器那一处逐条一致。用原生 input 的理由见那边：
              `Input` 的边框写在默认类里，而 `cn()` 不做冲突合并。
            */}
            <div className="flex items-center gap-2">
              <input
                id="essay-title"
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
                onBlur={() => void save({ title, slug: shownSlug })}
                placeholder="随笔标题"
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

          <div className="flex items-center gap-1.5">
            <span className="shrink-0 font-mono text-[11px] text-muted-foreground/60">
              /essays/
            </span>
            {/*
              slug 是次要字段，视觉上就该是次要的 —— 无框、小一号、次要色。
              与 `article-editor.tsx` 那一处逐条一致（含下面那个日期按钮），
              理由见那边的注释。
            */}
            <input
              value={shownSlug}
              /* 生成中禁用，理由同标题。 */
              disabled={digest.view("slug").status === "loading"}
              onChange={(e) => {
                setSlugTouched(true);
                setSlug(e.target.value);
                setDirty(true);
              }}
              onBlur={() => void save({ title, slug: shownSlug })}
              placeholder="随标题自动生成"
              aria-label="链接标识"
              className={cn(
                "h-6 w-full min-w-0 rounded-md bg-transparent px-1.5",
                "font-mono text-[11px] text-muted-foreground",
                "outline-none transition-colors",
                "placeholder:text-muted-foreground/45",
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
          }
          collapseAnimation
        />
      </div>
    </div>
  );
}
