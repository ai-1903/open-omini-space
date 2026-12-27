"use client";

import { ImageUpIcon, Loader2Icon, PinIcon, SearchIcon, XIcon } from "lucide-react";
import * as React from "react";

import { useToast } from "@/components/feedback/toast";
import { TagInput } from "@/components/editor/tag-input";
import { MediaGalleryModal } from "@/components/media/media-gallery-modal";
import { MediaThumb } from "@/components/media/media-thumb";
import { Button } from "@/components/ui/button";
import { DatePicker } from "@/components/ui/date-picker"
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
  patchArticleMetaAction,
  searchArticlesAction,
  setArticleCategoriesAction,
  setArticleRelatedAction,
} from "@/lib/actions/articles";
import { uploadMediaAction } from "@/lib/actions/media";
import type { Article, Media } from "@/lib/db/schema";
import {
  ARTICLE_LICENSES,
  DEFAULT_ARTICLE_LICENSE,
  type ArticleLicense,
} from "@/lib/license";
import { appendProbe, probeMediaFile } from "@/lib/media-probe";
import type { CategoryNode } from "@/lib/services/categories";
import { setArticleTagsAction } from "@/lib/actions/tags";
import {
  AGE_RATINGS,
  ALBUM_COLLECTION,
  CUSTOM_BANNER_TYPES,
  ML_DISCLOSURES,
  type AgeRating,
  type CustomBannerType,
  type MlDisclosure,
} from "@/lib/settings/content";
import { MEDIA_COLLECTION_FIELD, MEDIA_FILE_FIELD } from "@/lib/validation/media";
import { SeoSection } from "@/components/editor/seo-section";
import { Section, ToggleRow } from "@/components/editor/settings-primitives";
import type { LexicalEditor } from "lexical";
import { cn } from "@/lib/utils";
import { toDateInputValue, toDateTimeInputValue, type TimeContext } from "@/lib/time";

/**
 * 一份**待提交**的文章设置。
 *
 * ⚠️ 它里面的日期是**输入框里的原样字符串**（`2026-09-18T14:30`），不是 `Date`。
 * 换算成 `Date` 需要站点时区，而那是渲染时才拿得到的东西（`time` 这个 prop）——
 * 提前换算就得在这里再抄一遍时区规则，而抄错的表现是「存一次，日期往前挪一天」，
 * 正是这个面板此前踩过的那个坑（见 `time` 那条注释）。
 */
export type ArticleMetaDraft = {
  coverMediaId: string | null;
  /** `datetime-local` 的原串。空串表示没设（提交时跳过这一项）。 */
  publishedAt: string;
  /** `date` 的原串。空串表示不设有效期 —— 那是一个真实的取值，见 `metaPatchFrom`。 */
  expiresAt: string;
  ageRating: AgeRating;
  mlDisclosure: MlDisclosure;
  mlDisclosureCustom: string;
  customBanner: { type: CustomBannerType; content: string } | null;
  license: ArticleLicense;
  watermark: boolean;
  isPinned: boolean;
  /** `number` 输入框的原串 —— 用户可以把它清空，而那时它不是一个数。 */
  pinLevel: string;
  /*
    ⚠️ 摘要**不在**这份草稿里。

    它在编辑器顶部那个框上（`article-editor.tsx`），不在这里。原因是新建文章时这一整块
    面板不渲染（写的每一项都要 `article.id`），而摘要那时就该能填。它由父组件与标题、
    正文一起提交 —— 见 `article-editor.tsx` 里 `saveEverything` 那一段。
  */
  seoTitle: string;
  seoDescription: string;
  categoryIds: readonly string[];
  tags: readonly string[];
  /** 存的是整条文章（渲染要用标题与 slug），比对时只看 id。 */
  related: readonly Article[];
};

/** 两份 id 列表是不是同一组（顺序无关）。 */
function sameIds(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  const set = new Set(b);
  return a.every((id) => set.has(id));
}

/**
 * 从库里那一行与三份关系取出初始草稿。
 *
 * ⚠️ 关系的初值来自 `initial*` 那几个 prop（服务端连同文章一起取好的），不是从
 * `article` 上读 —— 文章行里没有分类与标签。
 */
function initialMetaDraft({
  article,
  initialCategoryIds,
  initialTags,
  initialRelated,
  time,
}: {
  article: Article;
  initialCategoryIds: readonly string[];
  initialTags: readonly string[];
  initialRelated: readonly Article[];
  time: TimeContext;
}): ArticleMetaDraft {
  return {
    coverMediaId: article.coverMediaId,
    /*
      ⚠️ 日期输入框的初值也走 `time` 那一套换算 —— 与下面 `metaPatchFrom` 里回读
      用的是**同一对函数**。两边各写一份的话，显示与比对会以不同的时区解释同一个
      日期，而症状是「什么都没改，点保存却写了一次」。
    */
    publishedAt: article.publishedAt
      ? toDateTimeInputValue(article.publishedAt, time)
      : "",
    expiresAt: article.expiresAt
      ? toDateInputValue(article.expiresAt, time)
      : "",
    ageRating: article.ageRating,
    mlDisclosure: article.mlDisclosure,
    mlDisclosureCustom: article.mlDisclosureCustom,
    customBanner: article.customBanner,
    license: article.license,
    watermark: article.watermark,
    isPinned: article.isPinned,
    pinLevel: String(article.pinLevel),
    seoTitle: article.seoTitle ?? "",
    seoDescription: article.seoDescription ?? "",
    categoryIds: initialCategoryIds,
    tags: initialTags,
    related: initialRelated,
  };
}

/**
 * 两份草稿 → 补丁：**只写真的变了的那些键**。
 *
 * ⚠️ 两边都是 `ArticleMetaDraft`，不是「一份草稿 + 数据库那一行」。
 *
 * 这一点是刻意的，它消掉了一整类错：那一行上的日期是 `Date`，而草稿里是输入框的
 * 原串 —— 直接比就得在两处各做一次时区换算，而两处换算但凡有一点不同（差一分钟也算），
 * 「没动过」的字段就会被判成改过，于是每次保存都重写一遍发布日期。两份同形的草稿相比，
 * 就没有换算这回事了。
 *
 * ── 逐项的理由 ──────────────────────────────────────────────────────────
 * 它只做「要不要写这一项」，不做任何校验 —— 校验在 action 那一层。这里多出来的几条
 * 判据都只与**这一项的取值形状**有关：
 *
 *   · 发布日期不接受空（库里有 CHECK 要求已发布的必须有发布时间），清空的动作由
 *     「降级为草稿」承担；
 *   · 有效期接受空，空就是 null，因为「不设有效期」是那一列的一个真实取值；
 *   · 置顶等级认不出数字就不写（作者可能正处在「刚清空、还没想好填几」）。
 */
function metaPatchFrom(
  baseline: ArticleMetaDraft,
  draft: ArticleMetaDraft,
): Parameters<typeof patchArticleMetaAction>[1] {
  const patch: Parameters<typeof patchArticleMetaAction>[1] = {};

  if (draft.coverMediaId !== baseline.coverMediaId) {
    patch.coverMediaId = draft.coverMediaId;
  }

  if (draft.publishedAt !== "" && draft.publishedAt !== baseline.publishedAt) {
    patch.publishedAt = draft.publishedAt;
  }

  if (draft.expiresAt !== baseline.expiresAt) {
    patch.expiresAt = draft.expiresAt === "" ? null : draft.expiresAt;
  }

  if (draft.ageRating !== baseline.ageRating) patch.ageRating = draft.ageRating;
  if (draft.mlDisclosure !== baseline.mlDisclosure) {
    patch.mlDisclosure = draft.mlDisclosure;
  }
  if (draft.mlDisclosureCustom !== baseline.mlDisclosureCustom) {
    patch.mlDisclosureCustom = draft.mlDisclosureCustom;
  }
  if (
    draft.customBanner?.type !== baseline.customBanner?.type ||
    draft.customBanner?.content !== baseline.customBanner?.content
  ) {
    patch.customBanner = draft.customBanner;
  }
  if (draft.license !== baseline.license) patch.license = draft.license;
  if (draft.watermark !== baseline.watermark) patch.watermark = draft.watermark;
  if (draft.isPinned !== baseline.isPinned) patch.isPinned = draft.isPinned;

  const pin = Number.parseInt(draft.pinLevel, 10);
  if (Number.isFinite(pin) && draft.pinLevel.trim() !== "") {
    if (pin !== Number.parseInt(baseline.pinLevel, 10)) patch.pinLevel = pin;
  }

  if (draft.seoTitle !== baseline.seoTitle) patch.seoTitle = draft.seoTitle;
  if (draft.seoDescription !== baseline.seoDescription) {
    patch.seoDescription = draft.seoDescription;
  }

  return patch;
}

/**
 * 文章编辑器右侧栏里的那些设置。
 *
 * ── 它与标题/正文是两种节奏 ──────────────────────────────────────────────
 * 标题、slug、正文走**自动保存** —— 那是持续在写的东西，每一步都值得留住。而这一块
 * 面板里的每一项都是作者改完之后**要回头看一眼**的：封面挑了哪张、适龄档位、版权声明
 * 用哪一份。它们的落库时机是父组件那个保存按钮。
 *
 * ── 提交由父组件触发，数据留在这里 ────────────────────────────────────────
 * 草稿住在这个组件里（控件与它一一对应，搬出去要多传十几个 prop），而「什么时候提交」
 * 是父组件的事。两者之间那一层是 `commitRef` —— 与 `onEditorReady`（编辑器把自己交给
 * 父组件）同一条形状。
 */

/*
  `Section` 与 `ToggleRow` 已搬到 `settings-primitives.tsx`。

  随笔的设置栏要用同一套外观（一处分组标题、一处开关行的间距字号），而那份外观只能
  留在一个地方 —— 两边各存一份的话，改一处的间距另一处不会跟着变，而那种不一致出现在
  同一套后台的两块面板之间，读起来像排版出错，不像两个决定。见那个文件的文件头。
*/

export function ArticleSettings({
  article,
  /** 正在编辑的正文。推流面板的「获取」按钮读取正文首段。 */
  editor,
  /** 站点名，供推流标题拼装用。 */
  siteTitle,
  categoryTree,
  initialCategoryIds,
  initialTags,
  initialRelated,
  albumItems,
  initialCover = null,
  albumTotal,
  time,
  commitRef,
  onDirtyChange,
}: {
  article: Article;
  editor: LexicalEditor | null;
  siteTitle: string;
  categoryTree: readonly CategoryNode[];
  initialCategoryIds: readonly string[];
  initialTags: readonly string[];
  initialRelated: readonly Article[];
  /** 「从相册选择」里能挑的文件（第一页）。由服务端取好再传进来。 */
  albumItems: readonly Media[];
  initialCover?: Media | null;
  /** 相册里的文件总数，给选择器显示与分页用。 */
  albumTotal: number;
  /**
   * 父组件用它拿到这里的 `commit()`。
   *
   * ⚠️ 收的是**一个 ref 对象**而不是一个回调，因为父组件要的是「等会儿我来调你」，
   * 而不是「你调我」。用回调的话父组件得自己存一份，那与这里存一份没有区别 ——
   * 只是把同一件事写在两处。
   *
   * 类型写成可空：在父组件第一次渲染、子组件还没注册之前，它确实是空的。
   */
  commitRef: React.RefObject<(() => Promise<boolean>) | null>;
  /**
   * 这一块面板里有没有还没提交的改动。
   *
   * ⚠️ 父组件拿它拼「存在未保存的更改」那个指示与离开前的拦截 —— 少了它，改完封面
   * 直接关标签页会静悄悄地丢掉那一次选择。
   */
  onDirtyChange: (dirty: boolean) => void;
  /**
   * 时间格式化上下文，由服务端页面递下来。
   *
   * 日期输入框的取值**必须**按站点时区算。这里原来一个用 `toISOString()`（UTC）、
   * 一个用浏览器本地 getter —— 在 +08:00 下前者会让「有效期」显示成前一天，而每
   * 存一次就往前挪一天。
   */
  time: TimeContext;
  /** 文章编辑器右键「从此段开始收费」触发的免费预览段数联动信号。 */
  externalFreePreview?: { count: number; token: number } | null;
}) {
  const toast = useToast();

  /*
    ══════════════════════════════════════════════════════════════════════════
      这一整块面板是**草稿**，不是「改一下就存一下」
    ══════════════════════════════════════════════════════════════════════════
    下面每一个控件都只改本地的那一份 `draft`；真正写库发生在保存按钮按下时
    （父组件通过 `commitRef` 调这里的 `commit()`）。

    ── 为什么与上一版反过来 ──────────────────────────────────────────────
    上一版的立场写在原来这个文件头上：「改完即生效，不需要保存按钮」。那时它是对的
    —— 面板里每一项确实都是用户在某个控件上做的一次明确选择。

    但它漏算了一件事：**这些选择属于同一篇文档**。作者改封面、又改适龄、又改版权
    声明，是**一件**「把这一篇改好了」的事，而上一版把它拆成了十几次各自为政的写入。
    代价在两处：中途关掉页面会留下一半改了、一半没改的文章；而每一次写入都要处理
    自己的失败（于是每个控件旁边都有一句「XX 保存失败」，说的却是同一件事）。

    现在整个面板只有一次提交，失败也只报一次 —— 说清是哪几项没存上。
  */

  /* ------------------------------ 草稿 ------------------------------ */

  const [draft, setDraft] = React.useState<ArticleMetaDraft>(() =>
    initialMetaDraft({
      article,
      initialCategoryIds,
      initialTags,
      initialRelated,
      time,
    }),
  );

  /**
   * 草稿的**最新一份**。
   *
   * ⚠️ 它由 `update()` 当场维护，不是跟着 state 走的。
   *
   * 有一类操作会让「闭包里的 draft」与「最新那份」不同：`CustomTextRow` /
   * `BannerTextRow` 那几个框是失焦才报值的。作者在自定义说明里敲完最后一个字，
   * 直接用鼠标点保存 —— 那一刻 blur 与 click 是两个独立事件，blur 触发的 setState
   * 与这次点击用的 `commit` 闭包谁先谁后，取决于 React 在哪一刻重渲染。读闭包就是
   * 赌这个顺序，而赌输的表现是「最后敲的那几个字没存上」，只在手动操作时偶发。
   *
   * 📌 在事件处理里写 ref（而不是渲染期间）—— 渲染期写 ref 是 React 明确禁止的，
   * 与 `article-editor.tsx` 那个 `saveRef` 的注释是同一条。而它放在 `update()` 里
   * 而不是 effect 里，还有第二个好处：同一轮里连着改两项时，第二次读到的已经是
   * 第一次的结果，不必等一次重渲染。
   */
  const draftRef = React.useRef(draft);

  /**
   * 上一次**确认写进库**的那一份草稿。差异比对拿它当基准。
   *
   * ⚠️ 它在提交成功后才往前进，失败时**停在原地** —— 于是失败的那几项在下一次保存
   * 时仍然会被判定成「改过了」，再写一次。这一点很重要：基准跟着往前走的写法会让
   * 一次失败变成永久丢失（界面显示「已保存」，而那几项其实没进去）。
   *
   * 📌 不用 `article` 那一行当基准，理由见 `metaPatchFrom`。
   */
  const baselineRef = React.useRef(draft);

  /**
   * 这份草稿相对基准有没有真的改动。
   *
   * ⚠️ 判据与提交时用的是**同一个** `metaPatchFrom` —— 加上三组关系。自己另写一份
   * 「有没有变」的判定，两份迟早会分家，而症状是「界面说有未保存的改动，点保存却
   * 什么都没写」（或者反过来）。
   *
   * 为什么不简简单单「改过就算脏」：`CustomTextRow` / `BannerTextRow` 是**失焦才
   * 报值**的，点进去再点出来就会走一次 `update` —— 那一次什么都没改，却会点亮
   * 「存在未保存的更改」，并在作者关标签页时弹一次毫无意义的拦截。
   */
  function isClean(next: ArticleMetaDraft, baseline: ArticleMetaDraft): boolean {
    if (Object.keys(metaPatchFrom(baseline, next)).length > 0) return false;

    return (
      sameIds(next.categoryIds, baseline.categoryIds) &&
      sameIds(next.tags, baseline.tags) &&
      sameIds(
        next.related.map((item) => item.id),
        baseline.related.map((item) => item.id),
      )
    );
  }

  /**
   * 改一处草稿。
   *
   * ⚠️ **所有控件都必须走这里**，不要直接 `setDraft` —— 这是「有未保存的改动」
   * 唯一的上报点。绕过它的那一个字段，改完之后界面上不会显示「存在未保存的更改」，
   * 关标签页也不会被拦下，而它确实没被存下来。
   */
  function update(patch: Partial<ArticleMetaDraft>) {
    const next = { ...draftRef.current, ...patch };

    draftRef.current = next;
    setDraft(next);
    onDirtyChange(!isClean(next, baselineRef.current));
  }

  /* ------------------------------ 提交 ------------------------------ */

  /**
   * 把草稿写进库。由父组件的保存按钮调用。
   *
   * ── 只写**真的变了**的那些 ────────────────────────────────────────────
   * `patchArticleMetaAction` 收的是补丁，而这里按 `article`（那一行的原样）逐项比对
   * 之后再决定写哪几个键。整份写回去也能work，但那样一次「只改了水印」的保存会把
   * 适龄、版权声明、横幅一并重写 —— 而它们与这次编辑毫无关系。
   *
   * ── 顺序：字段 → 关系 → 返回 ─────────────────────────────────────────
   * 三类写入（标量字段、分类、标签、关联）里任何一步失败都**停在那里**，不再继续，
   * 也把失败报出来。全部成功才清掉「未保存」那个标记 —— 中途失败却清掉的话，
   * 下一次关页面就不会拦，而那一部分确实没存上。
   *
   * ⚠️ 返回 `false` 时**不清 dirty**：父组件据此中止它后面的发布状态变更，
   * 而界面继续显示「存在未保存的更改」。
   */
  async function commit(): Promise<boolean> {
    const current = draftRef.current;

    const patch = metaPatchFrom(baselineRef.current, current);
    if (Object.keys(patch).length > 0) {
      const result = await patchArticleMetaAction(article.id, patch);
      if (!result.ok) {
        toast.error("文章设置保存失败", result.message);
        return false;
      }
    }

    /*
      三组关系各自比对后按需写。

      它们走的是各自的 action（写的是关联表，不是这一行的列），所以不能并进上面
      那个补丁里。顺序不影响结果，失败就停 —— 与上面同一条。
    */
    const baseline = baselineRef.current;

    if (!sameIds(current.categoryIds, baseline.categoryIds)) {
      const result = await setArticleCategoriesAction(article.id, [
        ...current.categoryIds,
      ]);
      if (!result.ok) {
        toast.error("分类保存失败", result.message);
        return false;
      }
    }

    if (!sameIds(current.tags, baseline.tags)) {
      const result = await setArticleTagsAction(article.id, [...current.tags]);
      if (!result.ok) {
        toast.error("标签保存失败", result.message);
        return false;
      }
    }

    if (
      !sameIds(
        current.related.map((item) => item.id),
        baseline.related.map((item) => item.id),
      )
    ) {
      const result = await setArticleRelatedAction(
        article.id,
        current.related.map((item) => item.id),
      );
      if (!result.ok) {
        toast.error("关联阅读保存失败", result.message);
        return false;
      }
    }


    /*
      ⚠️ 四步全都成功了才把基准往前推、才清掉「未保存」。上面每一步失败都是
      `return false` —— 那几个出口正是这条注释的落点。
    */
    baselineRef.current = current;
    onDirtyChange(false);
    return true;
  }

  /*
    ⚠️ 把 `commit` 交给父组件。

    与 `onEditorReady`（编辑器把自己交给父组件）同一条形状：子组件拿不到父组件那个
    保存按钮，而父组件拿不到这一份草稿。中间那一层就是这个 ref。

    每次渲染都重新赋值，不做依赖数组 —— `commit` 每次渲染都是新的闭包，而它读的是
    `draftRef`（见上），所以外面拿到哪一份都对。
  */

  React.useEffect(() => {
    commitRef.current = commit;
  });

  /* -------------------------------- 封面 -------------------------------- */

  const [uploading, setUploading] = React.useState(false);
  const coverInputId = "article-cover-upload";

  const [pickedCover, setPickedCover] = React.useState<Media | null>(null);
  const cover = [pickedCover, initialCover, ...albumItems].find(
    (item) => item !== null && item.id === draft.coverMediaId,
  ) ?? null;

  /**
   * 选中一张封面（上传或从相册挑）。
   *
   * ⚠️ **上传本身仍然是立刻发生的** —— 它是「把文件放进来」，不是这一篇文章的字段。
   * 而 `coverMediaId` 落进草稿，与其它设置一起等保存。
   */
  function pickCover(media: Media) {
    setPickedCover(media);
    update({ coverMediaId: media.id });
  }

  async function uploadCover(file: File) {
    setUploading(true);
    try {
      const data = new FormData();
      data.set(MEDIA_FILE_FIELD, file);
      data.set(MEDIA_COLLECTION_FIELD, ALBUM_COLLECTION);
      appendProbe(data, await probeMediaFile(file));

      const uploaded = await uploadMediaAction(data);
      if (!uploaded.ok) {
        toast.error("上传失败", uploaded.message);
        return;
      }

      pickCover(uploaded.data.media);
    } finally {
      setUploading(false);
    }
  }

  /** 相册浮层开着没有。选中之后由 `pickCover` 负责关。 */
  const [pickerOpen, setPickerOpen] = React.useState(false);

  /* -------------------------------- 分类 -------------------------------- */

  /**
   * 系统分类（默认分类）的判据与 id。
   *
   * 默认分类承担「无分类文章」的兜底归属：服务端把空集合解释成归入默认分类。界面因此
   * 需要一条规则让勾选状态与库里的最终结果保持一致，而不是把默认分类永久钉成勾选。
   */
  const isSystemCategory = (id: string) =>
    categoryTree.some((node) => node.id === id && node.isSystem);
  const systemCategoryId = categoryTree.find((node) => node.isSystem)?.id ?? null;
  const hasNonSystemSelected = draft.categoryIds.some(
    (id) => !isSystemCategory(id),
  );

  /**
   * 勾选或取消一个分类。
   *
   * 默认分类的规则：
   *   1. 选中集合里还有其它分类时，允许取消默认分类；
   *   2. 取消其它分类后一个都不剩时，自动勾回默认分类 —— 与服务端把空集合解释成
   *      默认分类的口径一致，避免界面显示「一个都未选」而库里仍归入默认分类；
   *   3. 只剩默认分类一个时不允许取消，规则 2 会立即把状态改回去。
   */
  function toggleCategory(id: string) {
    if (isSystemCategory(id)) {
      if (!hasNonSystemSelected) return;

      update({
        categoryIds: draft.categoryIds.filter((current) => current !== id),
      });
      return;
    }

    const next = draft.categoryIds.includes(id)
      ? draft.categoryIds.filter((current) => current !== id)
      : [...draft.categoryIds, id];

    update({
      categoryIds:
        next.length === 0 && systemCategoryId !== null
          ? [systemCategoryId]
          : next,
    });
  }

  /* ------------------------------ 渲染 ------------------------------ */

  return (
    <div className="space-y-4">
      {/* ── 封面 ───────────────────────────────────────────────────── */}
      <Section
        title="封面"
        hint="将呈现于文章列表与文章页顶部，支持图片与静音视频。"
      >
        {cover ? (
          <div className="relative overflow-hidden rounded-lg border border-border/70 bg-muted/40">
            <MediaThumb media={cover} aspect="video" playback className="w-full rounded-none border-0" />

            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label="移除封面"
              className="absolute top-1.5 right-1.5 bg-(--lightbox-scrim)/40 text-(--lightbox-foreground) hover:bg-(--lightbox-scrim)/60 hover:text-(--lightbox-foreground)"
              onClick={() => update({ coverMediaId: null })}
            >
              <XIcon />
            </Button>
          </div>
        ) : (
          <label
            htmlFor={coverInputId}
            className={cn(
              "grid h-24 cursor-pointer place-items-center rounded-lg border border-dashed border-border/70 text-center transition-colors hover:bg-muted/40",
              uploading && "pointer-events-none opacity-60",
            )}
          >
            {uploading ? (
              <Loader2Icon className="size-4 animate-spin text-muted-foreground" />
            ) : (
              <span className="text-[11px] text-muted-foreground">
                点击上传封面，或将文件拖入。
              </span>
            )}
          </label>
        )}

        <input
          id={coverInputId}
          type="file"
          accept="image/jpeg,image/png,image/webp,image/avif,video/mp4,video/webm"
          className="sr-only"
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) void uploadCover(file);
            event.target.value = "";
          }}
        />

        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={albumItems.length === 0 || uploading}
            onClick={() => setPickerOpen(true)}
          >
            <ImageUpIcon />
            从相册选择
          </Button>
        </div>

        {pickerOpen ? (
          <MediaGalleryModal
            collectionLabel="相册"
            imagesOnly
            initialItems={albumItems}
            initialTotal={albumTotal}
            onPick={(media) => {
              setPickerOpen(false);
              pickCover(media);
            }}
            onClose={() => setPickerOpen(false)}
          />
        ) : null}
      </Section>

      {/* ── 发布日期 ───────────────────────────────────────────────── */}
      <Section
        title="发布日期"
        hint="将呈现于文章页与列表上，未发布时不可调整。"
      >
        <DatePicker
          withTime
          ariaLabel="发布日期"
          disabled={article.status !== "published"}
          value={draft.publishedAt}
          /*
            清空动作不进入草稿：库里有条 CHECK 要求「已发布的必须有发布时间」，
            空值写不进去。允许清空会让界面显示空、保存时却被跳过。要清空发布时间，
            使用「降级为草稿」按钮；因此此处不提供清除按钮。
          */
          clearable={false}
          onChange={(value) => {
            if (value === "") return;
            update({ publishedAt: value });
          }}
          className="text-xs"
        />
        {article.status !== "published" ? (
          <p className="text-[11px] leading-relaxed text-muted-foreground">
            发布后可在此处调整。
          </p>
        ) : null}
      </Section>

      {/* ── 分类 ───────────────────────────────────────────────────── */}
      <Section
        title="分类"
        hint="可选择多个分类；子分类以缩进显示。选中其它分类后可以取消默认分类，全部取消时会自动恢复默认分类。"
      >
        {categoryTree.length === 0 ? (
          <p className="text-[11px] text-muted-foreground">
            尚无分类，可在「文章 → 分类」中新建。
          </p>
        ) : (
          <ul className="max-h-52 space-y-0.5 overflow-y-auto rounded-lg border border-border/70 p-1.5">
            {categoryTree.map((node) => (
              <li key={node.id}>
                <label
                  className={
                    node.isSystem &&
                    !hasNonSystemSelected &&
                    draft.categoryIds.includes(node.id)
                      ? "flex items-center gap-2 rounded px-1.5 py-1 text-xs"
                      : "flex cursor-pointer items-center gap-2 rounded px-1.5 py-1 text-xs hover:bg-muted/60"
                  }
                  style={{ paddingLeft: `${node.depth * 0.75 + 0.375}rem` }}
                >
                  {/*
                    只剩默认分类一个时勾选框不可取消；选中其它分类之后恢复可点。理由见
                    `toggleCategory`。`disabled` 之后 `cursor-pointer` 与悬停底色也一并
                    去掉，否则鼠标移上去仍然是一副「可以点」的样子，点了却没反应。
                  */}
                  <input
                    type="checkbox"
                    checked={draft.categoryIds.includes(node.id)}
                    disabled={
                      node.isSystem &&
                      !hasNonSystemSelected &&
                      draft.categoryIds.includes(node.id)
                    }
                    onChange={() => toggleCategory(node.id)}
                    className="size-3.5 accent-[var(--primary)]"
                  />
                  <span className="truncate">{node.name}</span>
                  {node.isSystem ? (
                    <span className="shrink-0 text-[10px] text-muted-foreground">
                      系统
                    </span>
                  ) : null}
                </label>
              </li>
            ))}
          </ul>
        )}
      </Section>

      {/* ── 标签 ───────────────────────────────────────────────────── */}
      <Section
        title="标签"
        hint="以回车或逗号分隔；输入时将提示既有标签。"
      >
        <TagInput value={draft.tags} onChange={(next) => update({ tags: next })} />
      </Section>

      {/* ── 关联阅读 ───────────────────────────────────────────────── */}
      <Section
        title="关联阅读"
        hint="仅列出已发布的文章；将呈现于正文上方。"
      >
        <RelatedPicker
          articleId={article.id}
          value={draft.related}
          onChange={(next) => update({ related: next })}
        />
      </Section>

      {/* ── 机器学习技术参与说明 ───────────────────────────────────── */}
      <Section
        title="技术参与说明"
        hint="决定标题旁呈现「原创」或「共创」。"
      >
        <Select
          value={draft.mlDisclosure}
          onValueChange={(value) =>
            update({ mlDisclosure: (value ?? "original") as MlDisclosure })
          }
          items={ML_DISCLOSURES.map((entry) => ({
            value: entry.id,
            label: entry.label,
          }))}
        >
          <SelectTrigger className="w-full" aria-label="技术参与说明">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {ML_DISCLOSURES.map((entry) => (
              <SelectItem key={entry.id} value={entry.id}>
                {entry.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        <CustomTextRow
          key={draft.mlDisclosure}
          visible={draft.mlDisclosure === "custom"}
          label="自定义说明"
          defaultValue={draft.mlDisclosureCustom}
          placeholder="此段文字将呈现于正文上方。前台请避免使用厂商名称。"
          onSave={(value) => update({ mlDisclosureCustom: value })}
        />
      </Section>

      {/* ── 文章有效期 ─────────────────────────────────────────────── */}
      <Section
        title="文章有效期"
        hint="到期后前台将呈现提示，文章可见性不受影响；留空表示不设。"
      >
        <DatePicker
          ariaLabel="文章有效期"
          value={draft.expiresAt}
          /*
            ⚠️ 这里的空串**照收**，与上面「发布日期」那一处相反。

            「不设有效期」是一个真实的、写得进库的取值（那一列可空），所以清空这个框
            就该落到草稿上。两处的差别不是随手写的：一处是「库不允许空」，一处是
            「空就是它的一种取值」。
          */
          onChange={(value) => update({ expiresAt: value })}
          className="text-xs"
        />
      </Section>

      {/* ── 年龄限制 ───────────────────────────────────────────────── */}
      <Section title="年龄限制" hint="按档位在前台呈现适龄提示。">
        <Select
          value={draft.ageRating}
          onValueChange={(value) =>
            update({ ageRating: (value ?? "all") as AgeRating })
          }
          items={AGE_RATINGS.map((rating) => ({
            value: rating.id,
            label: rating.label,
          }))}
        >
          <SelectTrigger className="w-full" aria-label="年龄限制">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {AGE_RATINGS.map((rating) => (
              <SelectItem key={rating.id} value={rating.id}>
                {rating.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Section>

      {/* ── 自定义横幅 ─────────────────────────────────────────────── */}
      <Section
        title="自定义横幅"
        hint="将呈现于正文上方；内容留空则不呈现。"
      >
        <Select
          value={draft.customBanner?.type ?? "info"}
          onValueChange={(value) =>
            update({
              customBanner: {
                type: (value ?? "info") as CustomBannerType,
                content: draft.customBanner?.content ?? "",
              },
            })
          }
          items={CUSTOM_BANNER_TYPES.map((type) => ({
            value: type.id,
            label: type.label,
          }))}
        >
          <SelectTrigger className="w-full" aria-label="横幅样式">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {CUSTOM_BANNER_TYPES.map((type) => (
              <SelectItem key={type.id} value={type.id}>
                {type.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        <BannerTextRow
          key={draft.customBanner?.type ?? "info"}
          defaultValue={draft.customBanner?.content ?? ""}
          fallbackType={draft.customBanner?.type ?? "info"}
          /*
            ⚠️ 空内容存成 `null` 而不是 `{type, content: ""}`。

            两者在前台的表现一样（都不渲染），但它们是**两件事**：「这条横幅不存在」
            与「有一条空的横幅」。存空对象的话，作者把内容清掉之后再选一次样式，那个
            样式就留在了库里 —— 而它什么都显示不出来。
          */
          onSave={(content) =>
            update({
              customBanner:
                content.trim() === ""
                  ? null
                  : { type: draft.customBanner?.type ?? "info", content },
            })
          }
        />
      </Section>

      {/*
        ── 版权声明 ─────────────────────────────────────────────────────
        它是一个**选择**，不是一个开关。

        「附不附声明」与「附哪一份」是同一个问题的两面 —— 分两个控件的话会出现
        「开着声明、但不知道是哪一份」这种状态，而那时只能靠一个没人记得的隐含约定
        （「开着就一律 CC BY-NC-SA」）来兜。所以「不附声明」是列表里的**一个取值**，
        与那几份协议并列。

        ⚠️ 它的取值直接落进 `articles.license` 那个枚举列，所以这里的选项必须与
        `ARTICLE_LICENSES` 一一对应 —— 文案可以改，`value` 不行。
      */}
      <Section
        title="版权声明"
        hint="选中的协议名与说明会附在正文底部。"
      >
        <Select
          value={draft.license}
          onValueChange={(value) =>
            update({
              license: (value ?? DEFAULT_ARTICLE_LICENSE) as ArticleLicense,
            })
          }
          items={ARTICLE_LICENSES.map((item) => ({
            value: item.value,
            label: item.label,
          }))}
        >
          <SelectTrigger className="w-full" aria-label="版权声明">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {ARTICLE_LICENSES.map((item) => (
              <SelectItem key={item.value} value={item.value}>
                {item.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Section>

      {/* ── 声明与开关 ─────────────────────────────────────────────── */}
      <Section title="声明与显示">
        <div className="space-y-3">
          <ToggleRow
            id="meta-watermark"
            label="添加水印"
            hint="将叠加一层访客标识水印。"
            checked={draft.watermark}
            onCheckedChange={(next) => update({ watermark: next })}
          />

          <ToggleRow
            id="meta-pinned"
            label="置顶"
            hint="在列表页中排在前列。"
            checked={draft.isPinned}
            onCheckedChange={(next) => update({ isPinned: next })}
          />

          {draft.isPinned ? (
            <div className="space-y-1">
              <Label htmlFor="meta-pin-level" className="text-xs font-normal">
                置顶等级
              </Label>
              <div className="flex items-center gap-2">
                <PinIcon className="size-3.5 shrink-0 text-muted-foreground" />
                <Input
                  id="meta-pin-level"
                  type="number"
                  value={draft.pinLevel}
                  /*
                    只改草稿，**不在失焦时回退**。

                    上一版会在失焦那一刻把认不出的值弹回原样 —— 因为那时失焦就是
                    写库的时刻，而一个非数字写不进去。现在写库在保存按钮上，作者在
                    输入过程里完全可以处于「刚清空、还没想好填几」的状态。真正的
                    校验在 `metaPatchFrom`：认不出的值不进补丁，于是保存时它被跳过，
                    而草稿里那个空框原样留着，作者看得见自己还没填。
                  */
                  onChange={(event) => update({ pinLevel: event.target.value })}
                  className="text-xs"
                />
              </div>
              <p className="text-[11px] leading-relaxed text-muted-foreground">
                数值越小越靠前；可为负数。
              </p>
            </div>
          ) : null}
        </div>
      </Section>

      {/*
        推流优化放在最后。

        前面几组（封面、日期、分类、标签…）只影响站内，本组影响站外：搜索结果与
        分享卡片。放在最后便于作者收尾时复查站外呈现。
      */}
      <SeoSection
        editor={editor}
        title={article.title}
        siteTitle={siteTitle}
        /*
          ⚠️ 三项都读草稿。

          以前这里另有一份 `seo` 本地状态，而**父组件也有一份** `excerpt`（面板顶部
          那个摘要框）—— 同一个字段两个输入框、两条保存路径，最后一次写入赢。现在
          摘要有唯一的出处（`SeoSection` 里那个带「获取」按钮的），父组件那份已经删掉。
        */
        values={{
          seoTitle: draft.seoTitle,
          seoDescription: draft.seoDescription,
        }}
        onChange={(patch) => update(patch)}
        /*
          ⚠️ `onCommit` 传一个什么都不做的函数。

          `SeoSection` 用它当「这个框失去焦点了，可以提交了」的信号 —— 而那个信号在
          这里**没有接收方**：本面板的提交时机只有一个，就是保存按钮（父组件那边）。
          传 `update` 会让失焦变成一次没有意义的重复 setState；不传又是必填的。
        */
        onCommit={() => undefined}
      />
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* 辅助控件                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * 只在需要时出现的文本框。
 *
 * `key` 由调用方按当前档位给 —— 换档位时整块重建，于是 `defaultValue` 会重新生效。
 * 用一个 `value` + `useEffect` 同步反而更绕，而且那是一次「effect 里 setState」。
 */
function CustomTextRow({
  visible,
  label,
  defaultValue,
  placeholder,
  onSave,
}: {
  visible: boolean;
  label: string;
  defaultValue: string;
  placeholder: string;
  onSave: (value: string) => void;
}) {
  const [value, setValue] = React.useState(defaultValue);
  if (!visible) return null;

  return (
    <div className="space-y-1">
      <Label className="text-xs font-normal">{label}</Label>
      <Textarea
        value={value}
        onChange={(event) => setValue(event.target.value)}
        onBlur={() => onSave(value)}
        rows={2}
        placeholder={placeholder}
        className="text-xs"
      />
    </div>
  );
}

/** 横幅内容。为空时清掉整条横幅，而不是留一个空盒子。 */
function BannerTextRow({
  defaultValue,
  onSave,
}: {
  defaultValue: string;
  fallbackType: CustomBannerType;
  onSave: (content: string) => void;
}) {
  const [value, setValue] = React.useState(defaultValue);

  return (
    <Textarea
      value={value}
      onChange={(event) => setValue(event.target.value)}
      onBlur={() => onSave(value)}
      rows={2}
      placeholder="横幅内容。留空则不呈现此横幅。"
      aria-label="横幅内容"
      className="text-xs"
    />
  );
}

/**
 * 关联阅读的选择器：已选的列出、可搜可加。
 *
 * 搜索走一个 Server Action，而不是把全部文章传到浏览器再前端过滤 —— 文章可能上千篇，
 * 而这里一次只需要十来个候选。
 */
function RelatedPicker({
  articleId,
  value,
  onChange,
}: {
  articleId: string;
  value: readonly Article[];
  onChange: (next: Article[]) => void;
}) {
  const [query, setQuery] = React.useState("");
  const [candidates, setCandidates] = React.useState<Article[]>([]);
  const [open, setOpen] = React.useState(false);
  const requestId = React.useRef(0);

  React.useEffect(() => {
    if (!open) return;

    const ticket = ++requestId.current;
    const timer = window.setTimeout(async () => {
      const found = await searchArticlesAction(query, articleId);
      if (ticket !== requestId.current) return;

      // 已经关联过的不再出现 —— 点了等于什么都没发生。
      setCandidates(found.filter((item) => !value.some((v) => v.id === item.id)));
    }, 150);

    return () => window.clearTimeout(timer);
  }, [query, open, articleId, value]);

  return (
    <div className="space-y-1.5">
      {value.length > 0 ? (
        <ul className="flex flex-wrap gap-1.5">
          {value.map((item) => (
            <li key={item.id}>
              <span className="inline-flex max-w-full items-center gap-1 rounded-md bg-muted py-0.5 pr-1 pl-2 text-[11px] whitespace-nowrap">
                <span className="truncate">{item.title}</span>
                <button
                  type="button"
                  aria-label={`取消关联「${item.title}」`}
                  onClick={() => onChange(value.filter((v) => v.id !== item.id))}
                  className="grid size-4 shrink-0 place-items-center rounded text-muted-foreground transition-colors hover:bg-background hover:text-foreground"
                >
                  <XIcon className="size-3" />
                </button>
              </span>
            </li>
          ))}
        </ul>
      ) : null}

      <div className="relative">
        <div className="flex items-center gap-1.5 rounded-lg border border-input px-2 py-1.5 focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50">
          <SearchIcon className="size-3.5 shrink-0 text-muted-foreground" />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onFocus={() => setOpen(true)}
            onBlur={() => window.setTimeout(() => setOpen(false), 150)}
            placeholder="搜索已发布的文章"
            aria-label="搜索要关联的文章"
            className="h-5 min-w-0 flex-1 bg-transparent text-xs outline-none placeholder:text-muted-foreground"
          />
        </div>

        {open && candidates.length > 0 ? (
          <ul className="absolute top-full left-0 z-50 mt-1 max-h-56 w-full overflow-y-auto rounded-lg border border-border/70 bg-popover p-1 shadow-md">
            {candidates.map((item) => (
              <li key={item.id}>
                <button
                  type="button"
                  // `onMouseDown` 而不是 `onClick`：点击时输入框会先失焦，而上面的延迟
                  // 关闭可能已经先把列表收起来了。
                  onMouseDown={(event) => {
                    event.preventDefault();
                    onChange([...value, item]);
                    setQuery("");
                  }}
                  className="block w-full truncate rounded-md px-2 py-1.5 text-left text-xs hover:bg-muted"
                >
                  {item.title}
                </button>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* 相册选择                                                                    */
/* -------------------------------------------------------------------------- */

