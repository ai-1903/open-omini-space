"use client";

import { Dialog } from "@base-ui/react/dialog";
import {
  ArrowLeftIcon,
  CheckIcon,
  ChevronDownIcon,
  ImageOffIcon,
  LinkIcon,
  Loader2Icon,
  ShieldIcon,
  UploadIcon,
  XIcon,
} from "lucide-react";
import * as React from "react";
import { motion, useReducedMotion } from "motion/react";

import { useToast } from "@/components/feedback/toast";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { FileTile } from "@/components/media/file-tile";
import { UploadRing } from "@/components/ui/upload-ring";
import { resolveGalleryLayer } from "@/components/media/gallery-escape";
import {
  TargetPicker,
  defaultTargetValue,
  resolveUploadTarget,
  targetIdForSubmit,
  targetLabel,
} from "@/components/media/target-picker";
import {
  listUploadTargetsAction,
  loadMediaPageAction,
  loadUploadAcceptAction,
  registerExistingMediaAction,
  updateMediaMetaAction,
  uploadMediaAction,
} from "@/lib/actions/media";
import { AI_MODULE } from "@/lib/channel";
import { resolveExternalLoad } from "@/components/media/external-media-state";
import {
  MediaSourceBadge,
  mediaSourceOf,
} from "@/components/media/media-source-badge";
import { isImageMime } from "@/components/media/image-only";
import { IMAGE_STUDIO_COPY, ImageStudio } from "@/components/media/image-entry";
import { isMediaMime } from "@/lib/media-kind";
import type { MediaKind } from "@/lib/services/media";
import type { Media } from "@/lib/db/schema";
import { formatBytes } from "@/lib/format";
import { appendProbe, probeMediaFile } from "@/lib/media-probe";
import { EASE, motionDurationMs, motionNumber } from "@/lib/motion";
import {
  AGE_RATINGS,
  ALBUM_COLLECTION,
  type AgeRating,
} from "@/lib/settings/content";
import {
  MEDIA_COLLECTION_FIELD,
  MEDIA_FILE_FIELD,
  MEDIA_PRIVATE_FIELD,
  MEDIA_TARGET_FIELD,
  MEDIA_TARGET_LOCAL,
  type StorageTargetOption,
} from "@/lib/validation/media";
import { cn } from "@/lib/utils";

/**
 * 媒体选择器。整个页面大小的一层，里面是完整的图库。
 *
 * ── 为什么不是一个小下拉 ────────────────────────────────────────────────
 * 选封面是**看图**的事：文件名说明不了什么，缩略图才说明得了。而侧栏只有 19rem 宽，
 * 塞不下能看清的网格 —— 在那里堆几张缩略图，等于逼着人凭文件名猜。占满屏幕之后，
 * 一屏能看几十张，翻页也才有意义。
 *
 * ── 为什么自己取数而不全量传入 ──────────────────────────────────────────
 * 库里可能有几千个文件。全量传进来既拖慢编辑器首屏，也让「翻页」变成一个假动作 ——
 * 数据早就在手上了，翻的只是显示。这里从第二页起自己拉，与照片页是同一套分页机制。
 *
 * ── 为什么要挂到 `document.body` ────────────────────────────────────────
 * 它被用在文章编辑器右侧那个悬浮工具栏里，而那一块带 `backdrop-blur` 与
 * `transition-transform`。这两个属性都会让元素成为 `position: fixed` 后代的新包含块
 * —— 于是 `fixed inset-0` 不再是「整个视口」，而是「那一格侧栏」，选择器就被关在工具栏
 * 的框里，和它想要的效果正好相反。
 *
 * 传送到 `body` 之下就与祖先的样式彻底解耦：无论外面套了什么，这一层都是相对视口定位的。
 * 顺带也解决了层叠上下文 —— 侧栏的 `z-20` 再也不会把这个 `z-[130]` 压下去。
 *
 * ── 单选与多选 ──────────────────────────────────────────────────────────
 * 两种形态在类型上是**互斥**的（见下面 `MediaGalleryModalProps`），所以调用方拿到的
 * 一定是对的形状：要么一个 `Media`，要么一个 `Media[]`，不会是一个需要自己判断的联合。
 * 现有的两处调用（文章封面、设置页的图片列表）什么都不用改。
 *
 * 多选时**点选的先后就是结果的先后** —— 它会被当作内容里的排列顺序，所以那不是一个
 * 无关紧要的细节。角标上也因此显示序号而不是一个勾。
 */

/** 每批取多少个。与照片页保持一致。 */
const PAGE_SIZE = 30;

/** 网格与选中摘要里显示的名字；显示名为空时回落到原始文件名。 */
function displayLabelOf(media: Pick<Media, "displayName" | "filename">): string {
  return media.displayName === "" ? media.filename : media.displayName;
}

/**
 * 允许上传的类型。
 *
 * 与照片页的 `accept` 是同一份清单，但它**不是**权限本身 —— 真正的白名单在服务端的
 * `kindFor()` 里。这里只负责让文件选择框默认筛掉明显不对的东西，改这里不会放宽任何
 * 限制。
 */
const ACCEPT =
  "image/jpeg,image/png,image/webp,image/avif,image/svg+xml,video/mp4,video/webm";

/** 只列图片时的上传白名单。 */
const IMAGE_ACCEPT = "image/jpeg,image/png,image/webp,image/avif,image/svg+xml";

/**
 * 单选与多选是**两种形态**，不是同一个东西加一个开关。
 *
 * 类型上互斥而不是 `onPick(media: Media | Media[])`：那个签名把「这次调用该拿数组的哪
 * 一项」推给了每一个调用方，而两处现有调用（文章封面、设置页的图片列表）都只想要一项
 * —— 它们会各写一次 `media[0]` 或者 `Array.isArray`，而那种代码在一个只有一项的场景里
 * 读起来是纯粹的噪音。
 *
 * 这样分开之后，**现有的两处调用一个字都不用改**（它们不传 `multiple`，落到上面那一支），
 * 而多选的调用方拿到的是一个明确的 `Media[]`，不需要自己判断。
 */
/*
 * 这个浮层的时长与起始缩放，来自 `motion.css` 里那份模态定义（`--modal-duration` /
 * `--modal-scale`，见它的第五节），不是这里另写的数。
 *
 * ── 为什么不能像另外两个弹窗那样在 CSS 里读 ──────────────────────────────
 * 它的动画由 motion 驱动，时长与缩放在**渲染时**就得是具体数值，而 CSS 变量进不了
 * motion 的 `transition`。所以经 lib/motion.ts 去读同一份值 —— 读的仍是那一个定义。
 *
 * ⚠️ 读计算样式要 `document`，服务端没有。所以第一次调用只能发生在客户端，而它确实
 * 只在这个浮层被打开时才有意义（打开必然是用户点击的结果）。取到之后缓存住：它是全局
 * 常量，不随这个弹层变化，没必要每次渲染都去问一次计算样式。
 */
let modalTokens: { seconds: number; scale: number; settleSeconds: number } | null =
  null;

function readModalTokens() {
  modalTokens ??= {
    seconds: motionDurationMs("--modal-duration", 300) / 1000,
    scale: motionNumber("--modal-scale", 1.05),
    /*
      面板高度随内容改变时的时长，取「较大区域变化」档。生图与外链详情换的是
      整块内容，按小控件的时长走会显得被切断。
    */
    settleSeconds: motionDurationMs("--duration-slow", 300) / 1000,
  };
  return modalTokens;
}

type MediaGalleryModalProps = {
  collectionLabel: string;
  /**
   * 只列媒体、只列文件，或两者都要（省略）。
   *
   * ⚠️ 它与「分类」是**两条正交的轴**，这个组件两个都收。
   *
   * 分类回答「这个东西是干什么用的」（相册、附件），这一条回答「它是什么」——
   * 有没有一帧画面可以铺在格子上。下载卡片挑附件时用 `"file"`，而它同时还要限定
   * 分类，因为附件归在 `files` 那一档。
   */
  kind?: MediaKind;
  /**
   * 只列图片（`image/*`）。
   *
   * 图片选择器（封面、图标、相册格）不应出现音频与视频：音频按
   * `lib/media-kind.ts` 归在文件一类，视频虽然算媒体，但无可供图片位使用的
   * 画面比例。置真时先按 `kind: "media"` 取数（排除文件类），再在客户端按 mime
   * 前缀筛出图片，上传通道同时收紧为图片类型。
   */
  imagesOnly?: boolean;
  /** 只显示视频，且上传通道只接受视频。 */
  videosOnly?: boolean;
  /**
   * 从哪个分类里挑。省略就是相册。
   *
   * 📌 有默认值是有意的：两处现有调用（文章封面、设置页的图片列表）挑的本来就是
   * 相册里的东西，它们不必为这次多态化各改一个字。
   */
  collectionSlug?: string;
  /**
   * 选择框让挑什么。
   *
   * ⚠️ `null` 表示**整个不写 `accept`**（不限制），与空串不是一回事 ——
   * `accept=""` 会让选择框什么都不让选。省略则用媒体那一份默认清单。
   */
  accept?: string | null;
  /**
   * 打开时**已经选中的**那些，按顺序。
   *
   * ⚠️ 它服务的是「重新选择」：作者先前挑了五张，现在想把第三张换掉。
   *
   * 不带这个初值的话，重开一次选择器是**从零开始**的 —— 作者先前那五张全丢，
   * 得凭记忆再挑一遍，而且顺序也未必对得上。那比「不让改」还糟。
   *
   * 📌 顺序有意义：多选时 `picked` 的次序就是它们在内容里的排列顺序
   * （见下面 `picked` 那段的注释）。这里传进来的顺序会被原样保留。
   *
   * ⚠️ **只需要 `id` 与 `url`**，不是完整的 `Media`。
   *
   * 调用方手里往往只有节点里存的那点东西（相册块存的就是 `{ id, url, alt… }`），
   * 要凑出一个完整的 `Media` 得给十几个字段编占位值 —— 而那些值一个都不会被读。
   *
   * 选择器对预勾选项做的事只有两件：拿 `id` 比「这一张选没选中」，拿顺序排角标。
   * 于是按它**真正读的**那两个字段收窄，比让每个调用方去凑一个假的完整对象诚实。
   *
   * 📌 代价：作者没有动过的那些预勾选项，`onPick` 会把它们**原样**交回来 ——
   * 也就是只带 `id` 与 `url` 的对象。这对相册块正好够用（它存的本来就是这个形状）。
   */
  initialPicked?: readonly { id: string; url: string }[];
  /**
   * 首屏数据，由调用方在服务端读好递下来。
   *
   * **不给就自己拉第一页。** 两个调用方的处境不同：文章编辑器在页面加载时顺手就查了
   * 相册（它还要显示当前封面），而设置页里的那个图库只在打开时才需要数据 —— 让所有
   * 设置页都为一次可能不会发生的打开先查一次库，代价比这里多一个分支大得多。
   */
  initialItems?: readonly Media[];
  /** 与 `initialItems` 配套。**两个要么都给，要么都不给。** */
  initialTotal?: number;
  /**
   * 最多能选几个。只在多选时有意义，不给就是不限。
   *
   * 到了上限之后**再点没选中的格子会被拒绝并提示**，而不是静默顶掉最早选的那个 ——
   * 「我点了它却没被选上」和「我最早选的那个怎么没了」里，前者至少是当场可见的。
   */
  maxSelection?: number;
  /**
   * 只列出并允许选私有读写目标与本机存储中的文件。省略即关闭。
   *
   * 默认关不是偷懒。既有的全部调用方都该保持今天的行为，而过滤是一种收紧：只有
   * 收紧不会让任何既有调用方少看到东西时，才可以成为默认。
   *
   * 相册的调用点开着本条，理由是相册的图走 `/ice-img/<令牌>` 签名地址，而该链成立的
   * 前提是对象进私有桶、入口只有本站。对象落在公有读的目标里时，桶地址本身就能取，
   * 签名失去意义。见 `docs/air-data.md` 第 4.2.3 节。
   *
   * 过滤发生在本层，因此挡不住绕过界面的调用。相册的入库动作仍应自行校验一次来源
   * 对象的目标。
   *
   * 开着本条时不要同时传 `initialItems`：该数据由调用方在服务端读好，本组件无法再
   * 筛一遍，于是首页会漏进不该出现的项。当前唯一开着本条的调用方不传该参数。
   */
  privateAccess?: boolean;
  onClose: () => void;
} & (
  | { multiple?: false; onPick: (media: Media) => void }
  | { multiple: true; onPick: (media: Media[]) => void }
);

/**
 * 挑文件时那份 accept，问一次就记住。
 *
 * ⚠️ 「还没问」与「问过了，结果是不限制」是**两个**状态：前者是 `undefined`
 * （不写 accept、暂时不过滤），后者是 `null`（同样不写 accept，但那是确定的语义）。
 * 合成一个的话，第一次打开会在一瞬间按「不限制」渲染，而那时我们还不知道答案。
 */
let cachedFileAccept: string | null | undefined;

export function MediaGalleryModal(props: MediaGalleryModalProps) {
  const {
    collectionLabel,
    initialItems = [],
    initialTotal,
    maxSelection,
    onClose,
  } = props;

  const imagesOnly = props.imagesOnly === true;
  const videosOnly = props.videosOnly === true;
  const kind = imagesOnly || videosOnly ? "media" : props.kind;
  const collectionSlug = props.collectionSlug ?? ALBUM_COLLECTION;

  /** 省略即关闭。理由见 props 中 `privateAccess` 的说明。 */
  const privateAccess = props.privateAccess === true;

  /*
    ⚠️ 挑文件那一趟的 accept 要**问服务端**，因为扩展名名单存在设置里，而设置带
    `server-only` —— 这个组件是客户端组件，够不着它。

    把 `accept` 从服务端一路透传下来也是办法，但那要穿过整棵编辑器树（这个选择器
    开在下载卡片里），而它只是一个纯读取、不随打开而变的值。所以由它自己问一次，
    结果缓存在模块级。

    📌 没取到之前是 `undefined`，也就是**整个不写这个属性** —— 选择框暂时不做过滤。
    那是安全的那个方向：选到什么由服务端判，而少一次过滤只是让人多挑一下。
  */
  const [fileAccept, setFileAccept] = React.useState(cachedFileAccept);

  const wantsFile = props.kind === "file";
  const givenAccept = props.accept;
  const asked = cachedFileAccept !== undefined;

  React.useEffect(() => {
    // 只有「挑文件、调用方没自己给、且还没问过」这一种情形需要张这个口。
    if (!wantsFile || givenAccept !== undefined || asked) return;

    let alive = true;

    void (async () => {
      const result = await loadUploadAcceptAction();

      if (!alive || !result.ok) return;

      cachedFileAccept = result.data.accept;
      setFileAccept(cachedFileAccept);
    })();

    return () => {
      alive = false;
    };
  }, [wantsFile, givenAccept, asked]);

  const accept =
    videosOnly
      ? "video/*"
      : givenAccept !== undefined
      ? givenAccept
      : wantsFile
        ? fileAccept
        : imagesOnly
          ? IMAGE_ACCEPT
          : ACCEPT;

  const toast = useToast();

  /*
    减弱动效下把时长压到 0、缩放也收掉 —— 与 motion.css 里那把「把 --duration-* 压到
    1ms、--modal-scale 归 1」的开关是同一个意图，只是这里的时间由 JS 算，
    CSS 那把开关管不到它。
  */
  const reduceMotion = useReducedMotion();
  const {
    seconds: modalSeconds,
    scale: modalScale,
    settleSeconds: modalSettleSeconds,
  } = readModalTokens();
  const enterSeconds = reduceMotion ? 0 : modalSeconds;
  /* 进出同速（原路）—— 模态是一次完整的到达与离开，两段不同速会像被中途打断。 */
  const exitSeconds = enterSeconds;
  const panelScale = reduceMotion ? 1 : modalScale;
  /* 面板高度改变时的时长。减弱动效下布局动画关闭，数值不参与。 */
  const settleSeconds = reduceMotion ? 0 : modalSettleSeconds;

  const [items, setItems] = React.useState<Media[]>([...initialItems]);
  /*
    只列图片时在客户端再筛一道：服务端的媒体分类是图片与视频的合集，而图片位
    （封面、图标、相册格）只接受有画面比例的图片。分页仍按服务端总数推进，
    因此不会漏页。
  */
  const visibleItems = videosOnly
    ? items.filter((item) => item.mimeType.startsWith("video/"))
    : imagesOnly
      ? items.filter((item) => isImageMime(item.mimeType))
      : items;
  const [total, setTotal] = React.useState<number | null>(initialTotal ?? null);
  const [loading, setLoading] = React.useState(false);
  const [uploading, setUploading] = React.useState(false);
  const [dragging, setDragging] = React.useState(false);

  /**
   * 已经选中的文件，**按点选的先后**。
   *
   * 单选时它恒为 0 或 1 项，多选时它的顺序就是作者点选的顺序 —— 而这个顺序会被当作
   * 附件的排列顺序（见瞬息编辑器），所以它不能是 `Set`：`Set` 保留插入顺序是实现的
   * 细节，而这里读的是一个真实的语义（「我先挑了这张、再挑了那张」）。
   */
  /*
    ⚠️ 这里有一次收窄：`initialPicked` 只带 `id` 与 `url`，而状态是 `Media[]`。

    不是懒 —— 是**那个类型的其余字段在这里没有意义**，编一套占位值比不编更糟
    （它们会跟着 `onPick` 流回调用方，看起来像真的）。这一句把这个已知的差异
    收在一处，别处读到的仍然是正常的 `Media`。
  */
  const [picked, setPicked] = React.useState<Media[]>(
    () => [...(props.initialPicked ?? [])] as Media[],
  );

  const multiple = props.multiple === true;
  const atCapacity = maxSelection !== undefined && picked.length >= maxSelection;

  /**
   * 点一个格子。
   *
   * 单选：这次点选的**替换**上一次 —— 与 WordPress 那个「选封面」的行为一致，也就
   * 是这里原本的样子。
   *
   * 多选：已经选中的再点一次是取消，没选中的**追加到末尾**。追加的位置就是它将来在
   * 内容里的位置，所以顺序是它的一部分，不是副作用。
   */
  function toggle(media: Media) {
    if (!multiple) {
      setPicked([media]);
      return;
    }

    if (picked.some((item) => item.id === media.id)) {
      setPicked((previous) => previous.filter((item) => item.id !== media.id));
      return;
    }

    if (atCapacity) {
      toast.error("已经选满了", `最多一次选 ${maxSelection} 个，先取消一个再选。`);
      return;
    }

    setPicked((previous) => [...previous, media]);
  }

  const fileInput = React.useRef<HTMLInputElement>(null);

  const remaining = total === null ? 0 : Math.max(total - items.length, 0);

  const loadPage = React.useCallback(
    async (offset: number) => {
      setLoading(true);
      try {
        const result = await loadMediaPageAction({
          collectionSlug,
          kind,
          privateOnly: privateAccess,
          offset,
          limit: PAGE_SIZE,
        });

        if (!result.ok) {
          toast.error("加载失败", result.message);
          return;
        }

        setItems((previous) =>
          offset === 0 ? result.data.items : [...previous, ...result.data.items],
        );
        setTotal(result.data.total);
      } finally {
        setLoading(false);
      }
    },
    // 三条筛选条件都要在依赖里：条件变了却不重取，切分类时列表会是上一批。
    [toast, collectionSlug, kind, privateAccess],
  );

  /*
    没给首屏数据时自己拉第一页。

    用 ref 挡一道而不是靠依赖数组：开发模式下 StrictMode 会把 effect 跑两遍，而这个
    effect 的产物是一次网络请求 —— 两次就是两倍的往返，还不算重复的 setState。
  */
  const fetchedInitial = React.useRef(initialTotal !== undefined);

  React.useEffect(() => {
    if (fetchedInitial.current) return;
    fetchedInitial.current = true;
    void loadPage(0);
  }, [loadPage]);

  /**
   * 从这里上传的文件归入**相册**，不是「系统资源」。
   *
   * 系统资源那一档是设置页自己的上传通道（站点图标、登录背景），它有一件只有它自己
   * 知道的规矩：替换旧文件时要顺手删掉上一张。图库里随手传一张图不属于那条路径，
   * 也不该继承它的清理语义 —— 那些文件是站主的素材，不是某个设置位的当前取值。
   */
  /**
   * 正在等站主选定落点的文件，以及可选的落点。
   *
   * `file` 为 `null` 表示本次只是改默认落点，无待传的文件；顶栏的「上传位置」
   * 控件走的就是该分支。
   */
  const [targetPicker, setTargetPicker] = React.useState<{
    file: File | null;
    options: readonly StorageTargetOption[];
  } | null>(null);
  const [chosenTarget, setChosenTarget] = React.useState<string>(
    MEDIA_TARGET_LOCAL,
  );

  /**
   * 可落点清单，以及当前默认落点。
   *
   * 为什么要在打开时就问一遍：用户报的「选不了上传路径」有两层含义。一层是多处
   * 可落时无法选择；另一层是一处可落时界面什么都不说，传完也不知道文件落在哪。
   * 后一层靠常驻的落点显示解决，而该显示必须在打开时就拿到清单，不能等上传时
   * 才去问。
   *
   * 上传时仍会再问一遍服务端（见 upload）：站主可能刚在另一个标签页里停用了某个
   * 目标，而一次轻查询的代价远小于「落点是一处已经不可用的位置」。
   */
  const [targetOptions, setTargetOptions] = React.useState<
    readonly StorageTargetOption[] | null
  >(null);
  const [landingTarget, setLandingTarget] =
    React.useState<string>(MEDIA_TARGET_LOCAL);

  /**
   * 外链载入的状态机。
   *
   * `idle` 还没载过；`loading` 提交中；`ok` 已登记进媒体库；`error` 失败。
   * 失败必须与「已选」分开：服务端不联网探测可达性，因此「载入失败」只覆盖
   * 校验与登记失败，图片能不能显示要等浏览器加载才知道。
   */
  const [externalUrl, setExternalUrl] = React.useState("");
  const [externalStatus, setExternalStatus] = React.useState<
    "idle" | "loading" | "ok" | "error"
  >("idle");
  const [externalMessage, setExternalMessage] = React.useState("");
  const [externalMedia, setExternalMedia] = React.useState<Media | null>(null);
  const [externalAlt, setExternalAlt] = React.useState("");
  const [externalRating, setExternalRating] =
    React.useState<AgeRating>("all");

  /** 框里有内容时，顶栏按钮从「上传」变成「载入」。 */
  const externalActive = externalUrl.trim() !== "";

  /**
   * IRIX 生图界面。
   *
   * 与图库共用同一层窗口，只换内容区：顶栏的标题、返回与关闭不另起一份，尺寸变化
   * 由面板的布局动画接住。不叠第二层弹窗，也不替换浮层本身。
   */
  const [studioOpen, setStudioOpen] = React.useState(false);

  /** 生图请求进行中。顶栏的关闭与返回在此期间禁用，退出之后无法选用。 */
  const [studioBusy, setStudioBusy] = React.useState(false);

  /** 顶栏的生图入口。从生图返回时焦点交回此处。 */
  const studioButtonRef = React.useRef<HTMLButtonElement>(null);

  React.useEffect(() => {
    let alive = true;

    void (async () => {
      const asked = await listUploadTargetsAction(privateAccess);
      if (!alive || !asked.ok) return;

      setTargetOptions(asked.data.options);
      setLandingTarget(defaultTargetValue(asked.data.options));
    })();

    return () => {
      alive = false;
    };
  }, [privateAccess]);

  /** 图库面板本身。位置选择收起后焦点交回该面板，见下方 effect。 */
  const galleryPanelRef = React.useRef<HTMLDivElement>(null);

  /** 位置选择所在的一层。打开时把焦点收进来，见下方 effect。 */
  const targetPickerRef = React.useRef<HTMLDivElement>(null);

  /*
    Escape 关闭最顶上的一层。

    位置选择盖在图库之上，因此浮层开着时，Escape 收回的是位置选择，图库留在原处；
    浮层不在时，Escape 才关闭图库本身。一并关闭两层，站主刚选好的文件会跟着丢。

    收哪一层由 `resolveGalleryLayer()` 判，与遮罩点击共用同一处判据。
  */
  function dismissTopLayer() {
    if (studioBusy) return;
    if (resolveGalleryLayer(targetPicker !== null) === "picker") {
      setTargetPicker(null);
      return;
    }
    onClose();
  }

  /*
    焦点随层的开合来回交。

    打开位置选择时把焦点收进浮层。站主的第二个回车紧跟在系统文件选择窗口关闭之后，
    焦点若仍留在页面上，该回车会被别的元素接走，落点选择便失去意义。焦点不必移进
    候选列表：高亮项在浮层打开时已经定好（见 defaultTargetValue），浮层自身接住回车。

    收起时交回图库面板，不让焦点落到 body：焦点在 body 上时，后续 Tab 从页面根部
    开始走，绕开仍在屏幕上的图库。
  */
  const pickerWasOpen = React.useRef(false);

  React.useEffect(() => {
    if (targetPicker !== null) {
      pickerWasOpen.current = true;
      targetPickerRef.current?.focus();
      return;
    }

    if (!pickerWasOpen.current) return;
    pickerWasOpen.current = false;
    galleryPanelRef.current?.focus();
  }, [targetPicker]);

  /*
    从生图退回网格时，焦点交回顶栏的生图入口。

    焦点若留在刚卸载的内容上，后续 Tab 会从页面根部重新走一遍，绕开仍在屏幕上
    的图库。判据与位置选择收回时交回面板相同。
  */
  const studioWasOpen = React.useRef(false);

  React.useEffect(() => {
    if (studioOpen) {
      studioWasOpen.current = true;
      return;
    }

    if (!studioWasOpen.current) return;
    studioWasOpen.current = false;
    studioButtonRef.current?.focus();
  }, [studioOpen]);

  /**
   * 上传前先问落点，再决定是否弹选择。
   *
   * 每次都问一遍服务端，不做缓存：站主可能刚在另一个标签页里停用了某个目标，而一次
   * 轻查询的代价远小于「落点是一处已经不可用的位置」。
   *
   * 候选项多于一处时弹选择；只有一处时直接提交，但要把落点说出来（顶栏常驻显示，
   * 加上一条回执）—— 此前是静默直传，站主传完不知道文件落在哪。
   */
  async function upload(file: File) {
    if (videosOnly && file.type && !file.type.startsWith("video/")) {
      toast.error("上传失败", "请选择视频文件。");
      return;
    }

    const asked = await listUploadTargetsAction(privateAccess);

    if (!asked.ok) {
      toast.error("上传失败", asked.message);
      return;
    }

    const options = asked.data.options;
    setTargetOptions(options);

    /*
      该直接传还是该先问，由纯函数判 —— 判据可逐条钉住，见 resolveUploadTarget。
    */
    const decision = resolveUploadTarget(options, landingTarget);

    if (decision.mode === "direct") {
      setLandingTarget(decision.value);
      await send(file, decision.targetId);
      return;
    }

    setChosenTarget(decision.preselected);
    setTargetPicker({ file, options });
  }

  /** 地址变了就退回未载入：已载入的行与框里的地址不再是同一件事。 */
  function changeExternalUrl(next: string) {
    setExternalUrl(next);
    setExternalStatus("idle");
    setExternalMessage("");
    setExternalMedia(null);
    setPicked((previous) =>
      previous.filter((item) => item.id !== externalMedia?.id),
    );
  }

  /**
   * 打开 IRIX 生图。
   *
   * 先收起外链详情：返回键落回网格，若落在一份可能载入失败的详情上，还得再找一次
   * 出口。地址框同时留空，顶栏的载入按钮也回到「上传」。
   */
  function openStudio() {
    changeExternalUrl("");
    setStudioBusy(false);
    setStudioOpen(true);
  }

  /** 从生图退回网格。生图请求进行中时，顶栏的按钮与 Escape 都不退出。 */
  function closeStudio() {
    setStudioBusy(false);
    setStudioOpen(false);
  }

  /** 生图选用。与在网格里点中一张图走同一条路径，形态由调用方决定。 */
  function studioPicked(media: Media) {
    setStudioBusy(false);
    setStudioOpen(false);
    if (props.multiple === true) props.onPick([media]);
    else props.onPick(media);
    onClose();
  }

  /**
   * 载入。失败不置为已选 —— 界面上「选上了」与「读到了」必须分开，
   * 否则站主会拿着一条登记失败的行去提交。
   */
  async function loadExternal() {
    const url = externalUrl.trim();
    if (url === "") return;

    setExternalStatus("loading");
    setExternalMessage("");

    /*
      入参除 url 外全可选，返回整行 Media —— 与 T11 的契约签名一致，不需要窄化断言。
    */
    const result = await registerExistingMediaAction({
      url,
      alt: externalAlt,
      ageRating: externalRating,
      collectionSlug,
    });

    /*
      结果怎么落到状态上由纯函数判，「失败不置为已选」因此可逐条钉住，
      见 resolveExternalLoad。
    */
    const state = resolveExternalLoad(result, { multiple });

    if (state.status === "error") {
      setExternalStatus("error");
      setExternalMessage(state.message);
      setExternalMedia(null);
      // 失败时把同地址的已选项摘掉：该行并未登记成功。
      setPicked((previous) => previous.filter((item) => item.url !== url));
      return;
    }

    setExternalStatus("ok");
    setExternalMedia(state.media);
    setItems((previous) => [
      state.media,
      ...previous.filter((item) => item.id !== state.media.id),
    ]);

    if (state.select) setPicked([state.media]);
  }

  /**
   * 载入之后改替代文本与分级。
   *
   * 走 updateMediaMetaAction 而不是再登记一次：T11 的登记动作在 URL 冲突时刻意
   * 不动 alt 与 ageRating（管理员手工填的元数据，重传不该抹掉），因此再登记一次
   * 不带来更新。实测见交付说明里的联调读数。
   */
  async function saveExternalMeta() {
    if (externalMedia === null) return;

    const result = await updateMediaMetaAction({
      id: externalMedia.id,
      // 本表单只改替代文本与分级，显示名原样带回，避免一次保存将其清空。
      displayName: externalMedia.displayName,
      alt: externalAlt,
      ageRating: externalRating,
    });

    if (!result.ok) {
      toast.error("保存失败", result.message);
      return;
    }

    setExternalMedia(result.data.media);
    setItems((previous) =>
      previous.map((item) =>
        item.id === result.data.media.id ? result.data.media : item,
      ),
    );
    setPicked((previous) =>
      previous.map((item) =>
        item.id === result.data.media.id ? result.data.media : item,
      ),
    );
    toast.success("已保存");
  }

  /** 顶栏的「上传位置」控件：只改默认落点，无待传的文件。 */
  function openTargetChooser() {
    if (targetOptions === null || targetOptions.length <= 1) return;
    setChosenTarget(landingTarget);
    setTargetPicker({ file: null, options: targetOptions });
  }

  /** 站主在位置选择里按下确定。 */
  function confirmTarget() {
    if (targetPicker === null) return;

    const { file } = targetPicker;
    setTargetPicker(null);
    setLandingTarget(chosenTarget);

    if (file === null) return;
    void send(file, targetIdForSubmit(chosenTarget));
  }

  /** 真正提交。targetId 为 undefined 表示不指定，交给存储层的默认规则。 */
  async function send(file: File, targetId: string | null | undefined) {
    setUploading(true);
    try {
      const data = new FormData();
      data.set(MEDIA_FILE_FIELD, file);
      data.set(MEDIA_COLLECTION_FIELD, ALBUM_COLLECTION);
      /*
        私密声明随表单一起提交。列表侧的过滤（privateOnly）只能挡住选到不该选的，
        挡不住传进不该传的：上传在服务端看来，两类调用方提交的东西完全一样，
        因此必须由调用方显式声明。见 MEDIA_PRIVATE_FIELD 的说明。
      */
      data.set(MEDIA_PRIVATE_FIELD, privateAccess ? "1" : "");
      /*
        落点。空串表示不指定，由存储层取第一个可用目标；本机存储写 MEDIA_TARGET_LOCAL。
        目标 id 是否可用由存储层校验，不信任界面提交上来的值。
      */
      data.set(
        MEDIA_TARGET_FIELD,
        targetId === null ? MEDIA_TARGET_LOCAL : (targetId ?? ""),
      );
      // 尺寸与时长是**建议值**，探不到就是 null，不让上传因此失败。
      appendProbe(data, await probeMediaFile(file));

      const result = await uploadMediaAction(data);

      if (!result.ok) {
        toast.error("上传失败", result.message);
        return;
      }

      /*
        新文件排在最前并直接选中。

        「传完就用它」是这里唯一说得通的默认：刚上传却还要在一屏缩略图里把它找出来，
        等于把刚做完的事又让人做一遍。
      */
      /*
        上传成功后的回执把落点说出来。

        只有一处可落时不会弹选择层，落点若不回执，站主就无从知道文件去了哪，而
        「不知道落在哪」正是用户报的「选不了上传路径」的另一半。
      */
      if (targetOptions !== null && targetId !== undefined) {
        toast.success(
          "已上传",
          `存放位置：${targetLabel(
            targetOptions,
            targetId ?? MEDIA_TARGET_LOCAL,
          )}`,
        );
      }

      setItems((previous) => [result.data.media, ...previous]);
      setTotal((previous) => (previous === null ? null : previous + 1));
      if (videosOnly && !result.data.media.mimeType.startsWith("video/")) {
        toast.error("无法选用", "上传的文件未识别为视频。");
        return;
      }

      /*
        多选时是**追加**，不是替换 —— 刚传完就把前面选好的顶掉，等于让人重选一遍。
        到上限时只把它放进网格、不选中：文件已经传上去了，收不收进这一次选择是另一件事。
      */
      setPicked((previous) => {
        if (!multiple) return [result.data.media];
        if (maxSelection !== undefined && previous.length >= maxSelection) {
          return previous;
        }
        return [...previous, result.data.media];
      });
    } finally {
      setUploading(false);
    }
  }

  /** 按下选文件时清空 value，否则连续选同一个文件不会再触发 change。 */
  function uploadFromInput(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (file) void upload(file);
  }

  function onDrop(event: React.DragEvent) {
    event.preventDefault();
    setDragging(false);

    // 生图视图里缺少可落的目标，文件拖进来不上传。
    if (studioOpen) return;

    const file = event.dataTransfer.files?.[0];
    if (file) void upload(file);
  }

  const popup = (
    /*
      根节点是 motion 的元素，因为它要**播退场**。

      这个浮层此前完全没有动画 —— 挂载即出现，而调用方一置假就立刻把它从树上摘掉，
      所以它连播退场的机会都没有。动态塞进 DOM 再瞬间拔掉这件事 CSS 结构上做不到：
      `@starting-style` 只管进场，管不到「先留着、把退场播完再走」。这正是
      docs/design-spec.md 第六节里划给 motion 的三类之一。

      调用方那边套一层 `ModalPresence`（AnimatePresence）来托住这段时机；两者是一对，
      少任何一个退场都不会播。进出场的形状与曲线仍然来自这一层的 token（EASE）。
    */
    <Dialog.Popup
      className="fixed inset-0 z-[130] flex items-center justify-center p-3 sm:p-6"
      initialFocus={galleryPanelRef}
      render={
        <motion.div
          initial={{ opacity: 0 }}
          animate={{
            opacity: 1,
            transition: { duration: enterSeconds, ease: EASE.standard },
          }}
          exit={{
            opacity: 0,
            transition: { duration: exitSeconds, ease: EASE.standard },
          }}
        />
      }
    >
      {/*
        点击面板之外同样关闭最顶上的一层，与 Escape 同一套语义：浮层开着时收回浮层，
        否则关闭图库。两种退出方式给出两种结果，最容易让人以为文件丢了。
      */}
      <button
        type="button"
        aria-label={
          resolveGalleryLayer(targetPicker !== null) === "picker" ? "返回" : "关闭"
        }
        tabIndex={-1}
        onClick={dismissTopLayer}
        className="absolute inset-0 bg-black/50 backdrop-blur-sm"
      />

      {/*
        `max-h` 扣掉外层内边距，与弹窗那条规则同一个道理：不扣的话在矮屏上会顶出屏幕，
        而底部的「使用此文件」正是最不该被顶掉的那个按钮。
      */}
      <motion.div
        ref={galleryPanelRef}
        tabIndex={-1}
        className="relative flex max-h-[calc(100dvh-1.5rem)] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-border/70 bg-popover shadow-2xl outline-none sm:max-h-[calc(100dvh-3rem)]"
        /*
          面板从大到小收回终态，遮罩同期淡入 —— 与另外两个模态弹窗同一个形状
          （见 src/styles/motion.css 第五节）。

          这里**没有**位移：早先版本给面板加了 10px 的上移，那是「从下面浮上来」的
          语汇，与模态的「到达」不是一回事，也让三个弹层的手感分了叉。现在只有缩放。
        */
        initial={{ opacity: 0, scale: panelScale }}
        animate={{
          opacity: 1,
          scale: 1,
          transition: { duration: enterSeconds, ease: EASE.standard },
        }}
        exit={{
          opacity: 0,
          scale: panelScale,
          transition: { duration: exitSeconds, ease: EASE.standard },
        }}
        /*
          高度随内容改变时走布局动画，不硬跳。

          换进生图、换进外链详情、图片载入之后撑高面板，都是同一块区域换了尺寸。
          时长取「较大区域变化」档，曲线取 EASE 的常规一条 —— 两项都是现有令牌，
          不另写数字。减弱动效时布局动画关闭。
        */
        layout={!reduceMotion}
        transition={{ layout: { duration: settleSeconds, ease: EASE.standard } }}
        /*
          拖放的目标是整个浮层，而不是中间那块网格 —— 文件拖进来时鼠标多半在任意位置，
          要求人对准网格才松手是没必要的门槛。
        */
        onDragOver={(event) => {
          event.preventDefault();
          if (studioOpen) return;
          setDragging(true);
        }}
        onDragLeave={(event) => {
          // 在子元素之间移动也会触发 leave，靠「离开到浮层之外」来判定。
          if (!event.currentTarget.contains(event.relatedTarget as Node)) {
            setDragging(false);
          }
        }}
        onDrop={onDrop}
      >
        {/* ── 顶栏 ─────────────────────────────────────────────────── */}
        <header className="flex shrink-0 items-center gap-3 border-b border-border/60 px-5 py-4">
          {/*
            生图视图的返回。标题、关闭与顶栏都由图库提供，返回键补在标题之前：
            生图占的是内容区，当前在哪一层由标题说明。
          */}
          {studioOpen ? (
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label="返回图库"
              disabled={studioBusy}
              onClick={closeStudio}
            >
              <ArrowLeftIcon />
            </Button>
          ) : null}

          <div className="min-w-0 flex-1">
            <Dialog.Title className="text-sm font-semibold tracking-tight">
              {studioOpen
                ? IMAGE_STUDIO_COPY.dialogLabel
                : videosOnly ? "选择视频" : `选择${collectionLabel}中的文件`}
            </Dialog.Title>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {studioOpen ? (
                IMAGE_STUDIO_COPY.hint
              ) : (
                <>
                  {total === null
                    ? "读取中……"
                    : imagesOnly
                      ? `只显示图片，已加载 ${visibleItems.length} 张。`
                      : videosOnly
                        ? `只显示视频，已加载 ${visibleItems.length} 个。`
                        : `共 ${total} 个文件，已加载 ${items.length} 个。`}
                  {multiple
                    ? maxSelection === undefined
                      ? "可多选。"
                      : `可多选，最多 ${maxSelection} 个。`
                    : ""}
                </>
              )}
            </p>
          </div>

          {/*
            以下控件针对网格：落点、外链与上传都作用在列表上，生图视图里缺少可作用
            的对象，因此整组收起，只留返回与关闭。
          */}
          {studioOpen ? null : (
            <>
              <input
                ref={fileInput}
                type="file"
                accept={accept ?? undefined}
                className="hidden"
                onChange={uploadFromInput}
              />

              {/*
                落点常驻显示。多处可落时是一个可点的控件，只有一处时是一行静态文字 ——
                两种情况都把「文件会落在哪」说清楚，不再等到传完才知道。
              */}
              {targetOptions === null || targetOptions.length === 0 ? null : (
                <button
                  type="button"
                  onClick={openTargetChooser}
                  disabled={targetOptions.length <= 1}
                  className={cn(
                    "hidden max-w-[14rem] shrink-0 items-center gap-1 rounded-md border border-border/70 px-2.5 py-1.5 text-xs sm:flex",
                    targetOptions.length > 1
                      ? "text-muted-foreground transition-colors hover:border-border hover:bg-muted/50 hover:text-foreground"
                      : "cursor-default text-muted-foreground",
                  )}
                >
                  <span className="truncate">
                    上传位置：{targetLabel(targetOptions, landingTarget)}
                  </span>
                  {targetOptions.length > 1 ? (
                    <ChevronDownIcon aria-hidden className="size-3.5 shrink-0" />
                  ) : null}
                </button>
              )}

              {!videosOnly ? <Input
                value={externalUrl}
                onChange={(event) => changeExternalUrl(event.target.value)}
                placeholder="粘贴图片外链"
                aria-label="图片外链地址"
                className="hidden w-56 sm:block"
              /> : null}

              {AI_MODULE && !videosOnly ? (
                <Button
                  ref={studioButtonRef}
                  type="button"
                  variant="outline"
                  size="sm"
                  aria-label={IMAGE_STUDIO_COPY.openLabel}
                  title={IMAGE_STUDIO_COPY.openLabel}
                  onClick={openStudio}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={IMAGE_STUDIO_COPY.markSrc}
                    alt=""
                    width={16}
                    height={16}
                    className="size-4"
                  />
                  <span className="hidden sm:inline">
                    {IMAGE_STUDIO_COPY.shortLabel}
                  </span>
                </Button>
              ) : null}

              {externalActive ? (
                <Button
                  type="button"
                  size="sm"
                  disabled={externalStatus === "loading"}
                  onClick={() => void loadExternal()}
                >
                  {externalStatus === "loading" ? (
                    <Loader2Icon className="animate-spin" />
                  ) : (
                    <LinkIcon />
                  )}
                  {externalStatus === "loading" ? "载入中…" : "载入"}
                </Button>
              ) : (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={uploading}
                  onClick={() => fileInput.current?.click()}
                >
                  {/* 上传中只留一个环，不显示文字；读屏文案由 UploadRing 提供。 */}
                  {uploading ? <UploadRing /> : <UploadIcon />}
                  {uploading ? null : "上传"}
                </Button>
              )}
            </>
          )}

          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label="关闭"
            disabled={studioBusy}
            onClick={onClose}
          >
            <XIcon />
          </Button>
        </header>

        {/*
          私有访问的说明条。

          它必须存在：开着过滤之后，站主看到的是一个比平时小的列表，而「少了东西」与
          「本来就只有这些」在界面上长得一样。这条把判据写出来，否则人会以为文件丢了。
        */}
        {privateAccess && !studioOpen ? (
          <div className="flex shrink-0 items-start gap-3 border-b border-border/60 bg-muted/40 px-5 py-3">
            <ShieldIcon
              aria-hidden
              className="mt-0.5 size-5 shrink-0 text-muted-foreground"
            />
            <div className="space-y-0.5">
              <p className="text-sm font-medium text-muted-foreground">
                私密访问
              </p>
              <p className="text-xs leading-relaxed text-muted-foreground">
                软件开启了文件保护，你只能从此访问安全存储的目标。
              </p>
            </div>
          </div>
        ) : null}

        {/*
          IRIX 生图占内容区，不另起一层窗口。网格留在原地并隐藏：返回时缩略图、
          滚动位置与已选状态都还在，不必重新找一遍。

          生图结果按相册入库，不跟随本次浏览的分类：挑附件的那一趟里生成的仍是图片，
          放进附件分类之后在文件选择器里反而找不回来。
        */}
        {studioOpen ? (
          <div className="min-h-0 flex-1">
            <ImageStudio
              embedded
              onBusyChange={setStudioBusy}
              onClose={closeStudio}
              onSaved={studioPicked}
            />
          </div>
        ) : null}

        {/* ── 网格，或外链载入后的详情 ─────────────────────────────── */}
        <div
          className={cn(
            "relative min-h-0 flex-1 overflow-y-auto p-5",
            studioOpen && "hidden",
          )}
        >
          {externalActive ? (
            /*
              列表被详情替换：外链是「一次处理一张」，与在一屏缩略图里挑一张是
              两件事；混在一层里会让两套控件争同一块视野。
            */
            <div className="mx-auto max-w-xl space-y-4">
              <div className="relative overflow-hidden rounded-xl border border-border/70 bg-muted/20">
                {externalStatus === "ok" && externalMedia !== null ? (
                  // 外链地址是任意外站，next/image 要求远端主机预先登记，因此用 img。
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={externalMedia.url}
                    alt={externalAlt}
                    className="mx-auto max-h-64 w-auto object-contain"
                  />
                ) : (
                  <div className="grid h-40 place-items-center px-4 text-center text-xs text-muted-foreground">
                    {externalStatus === "loading"
                      ? "正在读取……"
                      : "填入图片地址后点「载入」，图片会显示在此处。"}
                  </div>
                )}

                {externalStatus === "ok" ? (
                  <MediaSourceBadge source="external" />
                ) : null}
              </div>

              {externalStatus === "error" ? (
                <p
                  role="alert"
                  className="flex items-start gap-2 rounded-lg border border-dashed border-destructive/50 bg-destructive/5 px-3 py-2 text-xs text-destructive"
                >
                  <ImageOffIcon
                    aria-hidden
                    className="mt-0.5 size-3.5 shrink-0"
                  />
                  <span className="min-w-0">{externalMessage}</span>
                </p>
              ) : null}

              <div className="space-y-2">
                <Label htmlFor="media-external-alt">替代文本</Label>
                <Input
                  id="media-external-alt"
                  value={externalAlt}
                  onChange={(event) => setExternalAlt(event.target.value)}
                  placeholder="描述该图片的内容。装饰性图片可留空。"
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="media-external-rating">适龄档位</Label>
                <select
                  id="media-external-rating"
                  value={externalRating}
                  onChange={(event) =>
                    setExternalRating(event.target.value as AgeRating)
                  }
                  className="h-9 w-full rounded-md border border-border bg-background px-3 text-sm"
                >
                  {AGE_RATINGS.map((rating) => (
                    <option key={rating.id} value={rating.id}>
                      {rating.label}
                    </option>
                  ))}
                </select>
              </div>

              {externalStatus === "ok" ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => void saveExternalMeta()}
                >
                  保存替代文本与分级
                </Button>
              ) : null}
            </div>
          ) : (
            <>
          {/*
            拖放提示是一层覆盖，而不是把网格换成另一块内容：换掉的话拖动过程中网格会
            跳一下，而人正需要看着它判断往哪儿放。
          */}
          {dragging ? (
            <div className="pointer-events-none absolute inset-3 z-10 grid place-items-center rounded-xl border-2 border-dashed border-primary bg-background/85">
              <p className="text-sm font-medium text-primary">
                松开即上传到{collectionLabel}
              </p>
            </div>
          ) : null}

          {visibleItems.length === 0 && !loading ? (
            <p className="py-16 text-center text-sm text-muted-foreground">
              {imagesOnly
                ? "相册中尚无图片。可直接上传图片，或前往「文件 / 照片」整理。"
                : videosOnly
                  ? "当前未加载到视频。可以上传视频或继续查看相册。"
                  : "相册中尚无文件。可直接上传，或前往「文件 / 照片」整理。"}
            </p>
          ) : (
            <ul className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-5">
              {visibleItems.map((item) => (
                <li key={item.id}>
                  <GalleryCell
                    media={item}
                    order={picked.findIndex((choice) => choice.id === item.id)}
                    showOrder={multiple}
                    onSelect={() => toggle(item)}
                  />
                </li>
              ))}
            </ul>
          )}

          {remaining > 0 ? (
            <div className="flex justify-center pt-5">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={loading}
                onClick={() => void loadPage(items.length)}
              >
                {loading ? <Loader2Icon className="animate-spin" /> : null}
                {loading ? "加载中…" : `加载更多（剩余 ${remaining}）`}
              </Button>
            </div>
          ) : null}
            </>
          )}
        </div>

        {/* ── 底栏 ─────────────────────────────────────────────────── */}
        <footer
          className={cn(
            "flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-border/60 px-5 py-4",
            studioOpen && "hidden",
          )}
        >
          <p className="mr-auto truncate text-xs text-muted-foreground">
            {picked.length === 0
              ? "尚未选择文件"
              : multiple
                ? `已选 ${picked.length} 个：${picked.map(displayLabelOf).join("、")}`
                : (picked[0] === undefined ? "" : displayLabelOf(picked[0]))}
          </p>

          {multiple && picked.length > 0 ? (
            <Button type="button" variant="ghost" onClick={() => setPicked([])}>
              清空
            </Button>
          ) : null}

          <Button type="button" variant="ghost" onClick={onClose}>
            取消
          </Button>
          <Button
            type="button"
            disabled={picked.length === 0}
            onClick={() => {
              /*
                两个分支各自调用**各自的** `onPick`。这不是冗余 —— 上面那个互斥类型正
                是为了让这里能够确定「现在是哪一支」，而不是把数组和单个值混在一处。
              */
              if (props.multiple === true) props.onPick(picked);
              else if (picked[0]) props.onPick(picked[0]);
            }}
          >
            {multiple
              ? picked.length === 0
                ? "使用选中的文件"
                : `使用这 ${picked.length} 个文件`
              : "使用此文件"}
          </Button>
        </footer>

        {/*
          位置选择。覆盖在面板之上，而不是替换面板的内容：站主按下上传后先看落点，
          选完再回到图库，两件事各占一次完整的视野，不在一层里挤两套控件。

          两条路都会走到这里：多处可落时 upload() 先问落点再传；顶栏那个落点控件
          在只改默认位置时打开它。只有一处可落时 upload() 直接提交，落点由顶栏显示。

          浮层自身可聚焦，打开时取得焦点并接住回车；判据在 target-picker.tsx。
        */}
        {targetPicker === null ? null : (
          /*
            落点层。只改默认落点时 file 是 null，确认后不提交任何文件。
          */
          <div className="absolute inset-0 z-10">
            <TargetPicker
              ref={targetPickerRef}
              options={targetPicker.options}
              value={chosenTarget}
              onChange={setChosenTarget}
              onConfirm={confirmTarget}
              onCancel={() => setTargetPicker(null)}
            />
          </div>
        )}
      </motion.div>
    </Dialog.Popup>
  );

  return (
    <Dialog.Root
      open
      disablePointerDismissal
      onOpenChange={(open, details) => {
        if (open) return;
        details.cancel();
        dismissTopLayer();
      }}
    >
      <Dialog.Portal>{popup}</Dialog.Portal>
    </Dialog.Root>
  );
}


/**
 * 网格里的一格。
 *
 * 单击选中、再按底部的确认键结束 —— 与 WordPress 一致。不做单击即选中并关闭：
 * 那样一次误点就把封面换掉了，而这里没有撤销。
 *
 * ── 多选时角标上是**次序**，不是一个勾 ──────────────────────────────────
 * 这个次序是有意义的：它决定这些文件在内容里的排列（瞬息附件的 `sort_order`）。
 * 一个勾会说「它被选上了」，而「1、2、3」说得出更多 —— 一次选了五张之后，作者需要
 * 知道的第一件事就是它们的先后。
 */
function GalleryCell({
  media,
  order,
  showOrder,
  onSelect,
}: {
  media: Media;
  /** 在已选里的位置。**未选中的是 -1**，不是 `undefined` —— 0 是一个合法位置。 */
  order: number;
  /** 多选时显示序号，单选时显示勾。单选下「1」没有信息量。 */
  showOrder: boolean;
  onSelect: () => void;
}) {
  const selected = order >= 0;
  const [loaded, setLoaded] = React.useState(false);
  const isVideo = media.mimeType.startsWith("video/");

  /*
    ⚠️ 「是不是媒体」与「是不是视频」是两个判断。

    先前这里只有 `isVideo`，其余一律当图片 —— 于是挑附件那一趟会把每个 zip 都渲染成
    一个加载失败的 img，看上去是一块破损的方块。判据与媒体库那边同一个
    （`isMediaMime`），呈现也共用同一个件（`file-tile`）。
  */
  const isMedia = isMediaMime(media.mimeType);

  return (
    <button
      type="button"
      onClick={onSelect}
      aria-pressed={selected}
      className={cn(
        "block w-full overflow-hidden rounded-lg border text-left transition-colors",
        selected
          ? "border-primary ring-2 ring-primary/40"
          : "border-border/70 hover:border-border hover:bg-muted/40",
      )}
    >
      <span className="relative block aspect-square bg-muted/60">
        {/*
          文件没有可预览的画面，也就没有加载态 —— 走一条直接渲染的分支，
          免得那块骨架屏一直闪（它等的是永远不来的 onLoad）。
        */}
        {!isMedia ? (
          <FileTile filename={media.filename} />
        ) : (
          <>
            {!loaded ? (
              <span
                aria-hidden
                className="absolute inset-0 animate-pulse bg-muted-foreground/15"
              />
            ) : null}

            {isVideo ? (
              <video
                src={media.url}
                muted
                playsInline
                preload="metadata"
                onLoadedData={() => setLoaded(true)}
                className={cn(
                  "size-full object-cover transition-opacity duration-(--duration-base)",
                  loaded ? "opacity-100" : "opacity-0",
                )}
              />
            ) : (
              // eslint-disable-next-line @next/next/no-img-element -- 地址由运行时上传产生
              <img
                src={media.url}
                alt={media.alt}
                loading="lazy"
                onLoad={() => setLoaded(true)}
                ref={(node) => {
                  if (node?.complete) setLoaded(true);
                }}
                className={cn(
                  "size-full object-cover transition-opacity duration-(--duration-base)",
                  loaded ? "opacity-100" : "opacity-0",
                )}
              />
            )}
          </>
        )}

        {selected ? (
          <span
            aria-hidden
            className={cn(
              "absolute top-1.5 left-1.5 grid size-5 place-items-center rounded-md bg-primary text-[10px] font-semibold text-primary-foreground",
              showOrder ? "px-0.5" : null,
            )}
          >
            {showOrder ? order + 1 : <CheckIcon className="size-3" />}
          </span>
        ) : null}

        {/* 外链来源角标。序号角标在左上，这一个在右下，两者不抢位置。 */}
        <MediaSourceBadge source={mediaSourceOf(media)} />
      </span>

      <span className="block px-2 py-1.5">
        <span className="block truncate text-[11px] font-medium">
          {displayLabelOf(media)}
        </span>
        <span className="mt-0.5 block text-[10px] text-muted-foreground">
          {formatBytes(media.sizeBytes)}
          {media.width && media.height ? ` · ${media.width}×${media.height}` : ""}
        </span>
      </span>
    </button>
  );
}
