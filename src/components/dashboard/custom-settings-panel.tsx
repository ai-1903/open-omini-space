"use client";

import {
  ArrowLeftIcon,
  Code2Icon,
  FileCode2Icon,
  InfoIcon,
  Loader2Icon,
  PlusIcon,
  Trash2Icon,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import * as React from "react";

import { CodeField } from "@/components/dashboard/code-field";
import { useModal } from "@/components/feedback/modal";
import { useToast } from "@/components/feedback/toast";
import { SearchableMultiSelect, type SelectOption } from "@/components/ui/advanced-select";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { SideDrawer } from "@/components/ui/side-drawer";
import { SplitButton, type SplitButtonItem } from "@/components/ui/split-button";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import {
  deleteCustomAssetAction,
  saveCustomAssetAction,
} from "@/lib/actions/custom-assets";
import {
  deleteSettingAction,
  saveCustomSettingAction,
} from "@/lib/actions/settings";
import {
  CUSTOM_CSS_PREFIX,
  CUSTOM_JS_PREFIX,
  customAssetKind,
  getBlockedDependencyKeys,
  isValidCustomAssetSuffix,
  parseCustomAssetValue,
} from "@/lib/custom-assets";
import type { SiteSetting } from "@/lib/db/schema";
import {
  isInternalSettingKey,
  isReservedDomain,
  isValueTypeAllowed,
  languageForValueType,
  ownerIsEditable,
  RESERVED_DOMAIN_WARNING,
  SETTING_OWNERS,
  VALUE_TYPES,
  valueTypeMeta,
  type SettingOwnerId,
  type ValueTypeId,
} from "@/lib/settings/content";
import { defaultOwnerFor } from "@/lib/settings/custom-keys";
import { EXPOSURES, getDescriptor, type Exposure } from "@/lib/settings/registry";
import { composeSettingKey } from "@/lib/validation/settings";
import { cn } from "@/lib/utils";

/**
 * 只存在于数据库里的配置项。
 *
 * ── 这个页面在解决什么问题 ──────────────────────────────────────────────
 * 站点的其它设置都由注册表声明：类型写在代码里、界面由通用渲染器生成、值只是存储。
 * 这里反过来 —— 键名、类型、暴露域全部由站主自己定，不改代码、不做迁移。这正是把值
 * 放进 JSONB 换来的东西。
 *
 * ── 两条正交的轴 ────────────────────────────────────────────────────────
 * **值类型**说的是这个值长什么样（文本、数值、JSON……），决定它按什么解析、用什么控件
 * 编辑。**归属**说的是谁在写它：自定义的值由站主在本页维护，系统托管的值由站点系统读写、
 * 界面上只读。两者必须分开 —— 一个由系统写入的计数器完全可能同时是对外公开的；把
 * 「谁在写」挤进「暴露域」之后，就再也没有地方表达「可读但不可手改」了。
 *
 * ── 为什么编辑在弹窗里，而不是回到上面的表单 ────────────────────────────
 * 上面那张表单是**新建**用的，每次提交都从空白开始。把一条已有的项载进去之后，它就同时
 * 承担了两种语义 —— 而「我到底是在新建还是在改」是这一页最不该让人犹豫的问题。弹窗还有
 * 第二个好处：值可能很长（一段 JSON、一份 CSS），弹窗能给到整屏的高度。
 */

/* -------------------------------------------------------------------------- */
/* 表单状态                                                                    */
/* -------------------------------------------------------------------------- */

type SettingDraft = {
  /** 编辑时是原来那个键；新建时为空串。 */
  originalKey: string;
  /** 键名的两半。合成点分键只发生在服务端。 */
  domain: string;
  name: string;
  valueType: ValueTypeId;
  owner: SettingOwnerId;
  exposure: Exposure;
  description: string;
  /** 值的文本形态。按类型解析成真正入库的值是服务端的事。 */
  value: string;
};

function emptyDraft(): SettingDraft {
  return {
    originalKey: "",
    domain: "",
    name: "",
    valueType: "text",
    owner: "custom",
    exposure: "private",
    description: "",
    value: "",
  };
}

/**
 * 从整键里切出名称那一半。
 *
 * 切的是**库里存着的注册域**，不是「第一段」—— 注册域本身可以带点（`com.icerya`），
 * 所以「域名到哪儿结束」无法从键名反推。见 `schema.ts` 里 `domain` 列的说明。
 */
function nameOf(key: string, domain: string): string {
  if (domain === "") return key;
  const prefix = `${domain}.`;
  return key.startsWith(prefix) ? key.slice(prefix.length) : key;
}

/**
 * 库里的值 → 文本框里的文字。
 *
 * 按**声明的类型**渲染，而不是按值的运行时类型：一个 `text` 项存的是字符串 `"42"`，
 * 这里要显示成 `42`（不带引号），否则站主一改就会多出一对引号。反过来，JSON 必须带
 * 缩进 —— 压成一行之后它就没法读了。
 */
function valueToText(value: unknown, valueType: string): string {
  if (value === null || value === undefined) return "";

  if (valueType === "json") {
    try {
      return JSON.stringify(value, null, 2);
    } catch {
      return String(value);
    }
  }

  return typeof value === "string" ? value : String(value);
}

/**
 * 不在数据库里的只读项，出处有哪几种。
 *
 * 两处都是「库外之物」：`.env` 里的环境变量由进程启动时的环境决定，构建配置由
 * `next.config.ts` 在构建期定死。它们在后台的表现完全一致（只读、不可删），差别只有
 * 两样：**值从哪儿来**、**要改得去哪儿改**。所以这里用一个判别式表达，而不是给每一处
 * 各开一个布尔字段。
 *
 * 加一处新来源时，下面这个 `Record` 会逼着人把两条文案都写出来 —— 而那正是这类只读项
 * 在界面上唯一需要交代的东西。
 */
export type SystemSourceId = "env" | "next-config";

const SYSTEM_SOURCES: Record<
  SystemSourceId,
  { label: string; changeHint: string }
> = {
  env: {
    label: "本地环境文件",
    changeHint: "变更须修改本地环境文件后重启。",
  },
  "next-config": {
    label: "站点构建配置",
    changeHint: "变更须重新构建站点。",
  },
};

/**
 * 注册域为空的那一组在界面上叫什么。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  它为什么存在：一个已经修掉的写入 bug
 * ══════════════════════════════════════════════════════════════════════════
 * `saveCustomSettingAction` 曾经把注册域从表单里解析出来、用它合成点分键，然后**没有
 * 把它交给写入层** —— 于是 `site_settings.domain` 一直是列的默认值空串。
 *
 * 症状有两个，都在界面上：
 *   1. 编辑一条已有的项时，注册域那一格是空的，而**整条键名（含注册域）落在名称那一格**。
 *      这不是巧合：切出名称的那一半靠的正是库里存着的注册域（见 `nameOf`），而它没有值，
 *      于是「切掉前缀」这一步无事可做。
 *   2. 按注册域归组时它们全落进同一个空组 —— `com.icerya`、`com.open`、`com.123` 看起来
 *      是同一个域。
 *
 * ── 为什么不去猜一个注册域补上 ──────────────────────────────────────────
 * 键名本身**不含**这条信息：`com.open.feature.flag` 的注册域可能是 `com`、`com.open`，
 * 也可能是 `com.open.feature`，三者都合法。任何自动拆分都是在替站主做一个他从未做过的
 * 决定，而且拆错之后存进去的是一个**看起来正常**的项 —— 那比一个明确报错的空字段糟得多。
 *
 * 所以这里如实标出来，让站主自己补一次：编辑时注册域是空的，而它在 schema 里是必填，
 * 保存会被挡下，直到他填进去。
 */
const LEGACY_DOMAIN_LABEL = "未登记注册域";

const LEGACY_DOMAIN_HINT =
  "本组配置项由旧版本创建，未记录注册域。打开其中一项并补全注册域后保存即可。";

/**
 * 列表里的一项，不论它从哪儿来。
 *
 * ── 为什么要多这一层 ────────────────────────────────────────────────────
 * 这一页有三种条目：数据库里真有的自定义配置项，从本地 `.env` 读出来的环境变量，以及
 * 由 `next.config.ts` 在构建期注入的构建配置。后两种在库里都没有对应的行 —— 它们每次
 * 请求现合成一份，值也不可能被写回去（那些文件不归这个程序管）。但它们在这张列表上
 * 应该是同一种东西：同样的分组、同样的键名、同样的值类型标注。所以三者先各自摊平成
 * 一个视图结构，下面的渲染只认这一个形状。
 *
 * `providedBy` 是唯一的区别所在：非空即表示「这一项不归本页处置」，于是详情弹窗不给
 * 编辑、删除按钮不给按。用数据表达这个差别，而不是在渲染时到处判断来源。
 */
type SettingRow = {
  id: string;
  key: string;
  domain: string;
  valueType: string;
  owner: SettingOwnerId;
  exposure: Exposure;
  description: string | null;
  value: unknown;
  /**
   * 脱敏项要显示的那句话（「已配置」这类），非空表示**这一行没有值可显示**。
   *
   * 与 `value` 并存而不是取代它：列表、详情、编辑弹窗三处都要显示「值」，而它们
   * 读的字段是同一个。多一个字段比在每个渲染点各判一次「这一项有没有值」省事，
   * 也少一处会漏判的地方。
   */
  maskedLabel: string | null;
  /** 非空表示这一项在库里没有行、由别处合成，里面是出处的说明。 */
  providedBy: { label: string; changeHint: string } | null;
};

/** 数据库里的一行 → 列表项。 */
function rowFromSetting(setting: SiteSetting): SettingRow {
  return {
    id: setting.id,
    key: setting.key,
    domain: setting.domain,
    valueType: setting.valueType,
    owner: setting.owner as SettingOwnerId,
    exposure: setting.exposure,
    description: setting.description,
    value: setting.value,
    // 库里那些行有真值，永远不脱敏。
    maskedLabel: null,
    providedBy: null,
  };
}

/**
 * 一条库外只读项 → 列表项。
 *
 * 归属与暴露域都写死为「系统」：这些值由进程之外的东西决定，站主在本页改不了它 ——
 * 而那两个字段回答的正是「谁在写」与「谁读得到」。
 */
function rowFromSystem(entry: SystemEntryProp, index: number): SettingRow {
  const source = SYSTEM_SOURCES[entry.source];

  return {
    id: `${entry.source}-${entry.key}-${index}`,
    key: entry.key,
    domain: "system",
    valueType: entry.valueType,
    owner: "system",
    exposure: "system",
    // 键名已经写明了它是什么，归属与暴露域两枚标记也已经说明它是系统项，所以这里只
    // 留下站主唯一看不出来的那件事：值的出处。
    description: `取自${source.label}。`,
    /*
      `.env` 那一支没有 `value`，只有 `status` —— 折成一句显示用的话。
      构建期那一支照旧带值（版本号、依赖清单是公开信息）。
    */
    value: entry.status === undefined ? entry.value : null,
    maskedLabel:
      entry.status === undefined ? null : SYSTEM_STATUS_LABEL[entry.status],
    providedBy: source,
  };
}

function draftFromRow(row: SettingRow): SettingDraft {
  return {
    originalKey: row.key,
    domain: row.domain,
    name: nameOf(row.key, row.domain),
    valueType: row.valueType as ValueTypeId,
    owner: row.owner,
    exposure: row.exposure,
    description: row.description ?? "",
    // 脱敏项把那句状态放进「值」这一格：编辑弹窗对系统项本来就只读，
    // 而一格空白看起来像查询坏了。
    value: row.maskedLabel ?? valueToText(row.value, row.valueType),
  };
}

/**
 * 编辑弹窗顶上那句话。
 *
 * 三种情况各说一句，按「站主打开它时最需要先知道什么」排：
 * 未登记注册域的项要先补注册域才能保存（见 `LEGACY_DOMAIN_LABEL`），系统 / App 归属
 * 的值改不了，其余就是一个普通的保存。
 */
function editorDescription(row: SettingRow): string {
  if (row.providedBy) return `此项取自${row.providedBy.label}，不可修改。`;
  if (row.domain === "" && row.owner === "custom") {
    return "此项未登记注册域，补上之后再保存。";
  }
  if (row.owner !== "custom") return "值由站点系统写入，不可修改。";
  return "保存后立即生效。";
}

/**
 * 库外只读项的形状。
 *
 * 与 `lib/env-file.ts` 的 `EnvEntry` 和 `lib/system-config.ts` 的 `SystemConfigEntry`
 * 结构相同，但在这里**另写一遍**：`env-file` 顶着 `import "server-only"`，从客户端组件
 * 里 import 它的类型虽然会被编译器擦掉，却给「这个值不该出现在浏览器里」埋了一个只靠
 * 构建产物才能验证的假设。写在两边，结构对不上时 TypeScript 会直接报错 —— 那比一个
 * 静默的运行时差异好得多。
 */
/**
 * 脱敏条目的三个状态。
 *
 * ⚠️ 字面量**在这里再写一遍**，与上面那条理由相同：真正的定义在 `lib/env-file.ts`
 * （顶着 `server-only`），跨这条边界 import 类型不值当。两边对不上时，页面里传
 * `systemEntries` 的那一处会当场报错 —— 那正是这套写法的保障方式。
 */
type SystemEntryStatus = "configured" | "invalid" | "missing";

/** 三态各自显示成什么。写成一张表，免得三个字面量散在渲染分支里各写一遍。 */
const SYSTEM_STATUS_LABEL: Record<SystemEntryStatus, string> = {
  configured: "已配置",
  invalid: "未正确配置",
  missing: "未配置",
};

/**
 * 库外只读项。
 *
 * ⚠️ **分两支，而不是「`value` 可选 + `status` 可选」。** 那一版在类型上允许
 * 「两个都没有」与「两个都有」，而这两种组合在这一层没有任何意义 —— 判别式让
 * 「有值」和「只有状态」互斥，于是少一类要防的状态。
 *
 * 两支的分界是**值有没有过服务器边界**：
 *
 *   · 有 `value` —— 构建期那一档（版本号、依赖清单），本来就是公开信息
 *   · 只有 `status` —— `.env` 那一档。**它的值根本不在那份数据里**，
 *     所以「界面要不要渲染它」这个问题不存在（见 `lib/env-file.ts` 文件头）
 */
export type SystemEntryProp = {
  key: string;
  valueType: ValueTypeId;
  source: SystemSourceId;
} & (
  | { value: string; status?: undefined }
  | { value?: undefined; status: SystemEntryStatus }
);

/** 把一份草稿装进 `FormData`。弹窗那条路径不进 `<form>`，所以这一步要自己做。 */
function draftToFormData(draft: SettingDraft): FormData {
  const data = new FormData();
  data.set("originalKey", draft.originalKey);
  data.set("domain", draft.domain);
  data.set("name", draft.name);
  data.set("valueType", draft.valueType);
  data.set("owner", draft.owner);
  data.set("exposure", draft.exposure);
  data.set("description", draft.description);
  data.set("value", draft.value);
  return data;
}

/* -------------------------------------------------------------------------- */
/* 暴露域胶囊                                                                  */
/* -------------------------------------------------------------------------- */

/**
 * 暴露域 → 颜色。
 *
 * 按「有多容易被看到」排成红黄绿灰，取 GitHub 标签用的那几个色值：公开最危险（红）、
 * 受保护次之（黄）、私有最安全（绿）、系统域与外界无关（灰）。
 *
 * 空心胶囊（只描边、不填底）是刻意的：这几个标记在一行里会并排出现很多次，填了底就变成
 * 一排色块，把键名压下去。描边足够区分颜色，又不会喧宾夺主。
 */
const EXPOSURE_STYLE: Record<Exposure, string> = {
  public:
    "border-[#cf222e]/50 text-[#cf222e] dark:border-[#f85149]/50 dark:text-[#f85149]",
  protected:
    "border-[#9e6a03]/50 text-[#9e6a03] dark:border-[#d29922]/50 dark:text-[#d29922]",
  private:
    "border-[#1a7f37]/50 text-[#1a7f37] dark:border-[#3fb950]/50 dark:text-[#3fb950]",
  system:
    "border-[#57606a]/50 text-[#57606a] dark:border-[#8b949e]/50 dark:text-[#8b949e]",
};

/**
 * 暴露域的中文标记。
 *
 * 库与接口里仍是 public / protected / private / system 四个键；界面只显示中文，
 * 与其余设置页的枚举显示口径一致。含义在下面的说明里，对照库值时忽略该行。
 */
const EXPOSURE_LABEL: Record<Exposure, string> = {
  public: "公开",
  protected: "受保护",
  private: "私有",
  system: "系统",
};

/** 只写「谁读得到」，不写实现（「不进入浏览器」是实现，「访客看不到」才是取舍）。 */
const EXPOSURE_HINT: Record<Exposure, string> = {
  public: "前后台均可读，并发布至浏览器。",
  protected: "后台可读，不发布至浏览器。",
  private: "仅本注册域可读。",
  system: "仅系统域与本注册域可读。",
};

function ownerLabel(owner: SettingOwnerId): string {
  return SETTING_OWNERS.find((entry) => entry.id === owner)?.label ?? owner;
}

function ExposureTag({ exposure }: { exposure: Exposure }) {
  return (
    <span
      className={cn(
        "inline-block shrink-0 rounded-full border px-1.5 py-px text-[10px] leading-4",
        EXPOSURE_STYLE[exposure],
      )}
    >
      {EXPOSURE_LABEL[exposure]}
    </span>
  );
}

/* -------------------------------------------------------------------------- */
/* 面板                                                                        */
/* -------------------------------------------------------------------------- */

export type CustomSettingsHeader = {
  groupHref: string;
  groupLabel: string;
  title: string;
  description: string;
};

type AssetDrawerState = {
  kind: "css" | "js";
  originalKey?: string;
  suffix: string;
  deps: string[];
  code: string;
};

export function CustomSettingsPanel({
  settings,
  systemEntries,
  isAdmin = true,
  header,
}: {
  settings: readonly SiteSetting[];
  systemEntries: readonly SystemEntryProp[];
  isAdmin?: boolean;
  header?: CustomSettingsHeader;
}) {
  const router = useRouter();
  const toast = useToast();
  const modal = useModal();

  // 普通自定义配置项抽屉（新建或编辑）
  const [settingDrawerOpen, setSettingDrawerOpen] = React.useState(false);
  const [settingDraft, setSettingDraft] = React.useState<SettingDraft>(emptyDraft);
  const [settingErrors, setSettingErrors] = React.useState<Record<string, string[]>>({});
  const [settingSaving, setSettingSaving] = React.useState(false);
  const [editingRowMeta, setEditingRowMeta] = React.useState<SettingRow | null>(null);

  // 自定义 CSS / JS 专用抽屉
  const [assetDrawer, setAssetDrawer] = React.useState<AssetDrawerState | null>(null);
  const [assetSaving, setAssetSaving] = React.useState(false);
  const [assetSuffixError, setAssetSuffixError] = React.useState<string | null>(null);

  function applyKnownOwnerDefault(next: SettingDraft): void {
    if (next.originalKey !== "") {
      setSettingDraft(next);
      return;
    }
    const key = composeSettingKey(next.domain, next.name);
    const owner = defaultOwnerFor(key);
    setSettingDraft(owner ? { ...next, owner } : next);
  }

  function openCreateSettingDrawer() {
    setEditingRowMeta(null);
    setSettingDraft(emptyDraft());
    setSettingErrors({});
    setSettingDrawerOpen(true);
  }

  function openAssetDrawer(kind: "css" | "js", existing?: SettingRow) {
    const prefix = kind === "css" ? CUSTOM_CSS_PREFIX : CUSTOM_JS_PREFIX;
    if (existing) {
      const parsed = parseCustomAssetValue(existing.value);
      setAssetDrawer({
        kind,
        originalKey: existing.key,
        suffix: existing.key.startsWith(prefix)
          ? existing.key.slice(prefix.length)
          : existing.key,
        deps: parsed.deps,
        code: parsed.code,
      });
    } else {
      setAssetDrawer({
        kind,
        suffix: "",
        deps: [],
        code: "",
      });
    }
    setAssetSuffixError(null);
  }

  async function handleSaveSetting() {
    setSettingSaving(true);
    try {
      const result = await saveCustomSettingAction(null, draftToFormData(settingDraft));
      if (result?.ok) {
        toast.success(
          settingDraft.originalKey ? "配置项已保存" : "配置项已添加",
          result.data.key,
        );
        setSettingDrawerOpen(false);
        setSettingErrors({});
        router.refresh();
      } else if (result) {
        setSettingErrors(result.fieldErrors ?? {});
        toast.error(settingDraft.originalKey ? "保存失败" : "添加失败", result.message);
      }
    } finally {
      setSettingSaving(false);
    }
  }

  async function handleSaveAsset() {
    if (!assetDrawer) return;
    const trimmedSuffix = assetDrawer.suffix.trim();
    if (!trimmedSuffix) {
      setAssetSuffixError("请输入后置键名。");
      return;
    }
    if (!isValidCustomAssetSuffix(trimmedSuffix)) {
      setAssetSuffixError("仅支持英文字母、数字、下划线（_）、连字符（-）和点（.），最长 64 字符。");
      return;
    }

    setAssetSuffixError(null);
    setAssetSaving(true);
    try {
      const result = await saveCustomAssetAction({
        kind: assetDrawer.kind,
        suffix: trimmedSuffix,
        originalKey: assetDrawer.originalKey,
        code: assetDrawer.code,
        deps: assetDrawer.deps,
      });
      if (result.ok) {
        const versionTag =
          "data" in result &&
          result.data &&
          typeof result.data === "object" &&
          "version" in result.data
            ? ` · v${String((result.data as { version: number }).version)}`
            : "";
        if ("syntaxWarning" in result && result.syntaxWarning) {
          toast.warning(
            `已保存，但存在语法问题（前台将跳过载入）`,
            String(result.syntaxWarning),
          );
        } else {
          toast.success(
            `${assetDrawer.kind === "css" ? "自定义 CSS" : "自定义 JavaScript"} 已保存${versionTag}`,
          );
        }
        setAssetDrawer(null);
        router.refresh();
      } else {
        toast.error("保存失败", result.message);
      }
    } finally {
      setAssetSaving(false);
    }
  }

  /*
    这一页管的是**注册表没有描述过**的行。

    内置设置项由各自的页面负责，不该在这里冒出来。库外那两组则相反：它们没有任何一行
    数据库记录，是每次渲染现合成的，所以和自定义项并排显示。
  */
  const rows: SettingRow[] = React.useMemo(() => {
    const all = [
      ...settings
        .filter((setting) => !getDescriptor(setting.key))
        // 屏蔽所有系统 / 安全 / 内置应用命名空间前缀，防止内部运行期键或历史停用键泄漏到自定义配置项列表。
        .filter((setting) => !isInternalSettingKey(setting.key))
        .map(rowFromSetting),
      ...systemEntries.map(rowFromSystem),
    ];

    /*
      不可手改的项（系统与 App 写入的）一并沉到列表末尾。

      ── 为什么是按「能不能改」排，而不是按来源排 ──────────────────────────
      这一页的动作几乎全是编辑与删除，而系统项两样都不接受。把它们按来源插在中间，
      等于在一排可操作的条目里夹进几个点了没反应的东西 —— 每次都要先读一遍才知道
      哪些是能动的。沉到底部之后，上面那一段全是可操作的，下面那一段全是只读的，
      扫一眼就分得清。

      `sort` 在现代 JS 里是稳定的，所以两段内部各自保持原有顺序（自定义项按键名，
      环境变量按变量名）。
    */
    /*
      「不可手改」有两类：库外合成的（`.env` 与构建配置），和库里的系统 / App 归属。
      后者在库里真有一行、也能被删，只是值不由站主维护 —— 但它同样不该混在上半段那些
      点开就能改的项里。所以判据是**值的可编辑性**，而不是「从哪儿来」。
    */
    const readOnly = (row: SettingRow) =>
      row.providedBy !== null || row.owner !== "custom";

    return all.sort((a, b) => Number(readOnly(a)) - Number(readOnly(b)));
  }, [settings, systemEntries]);

  /*
    按注册域归组。组的先后由各组第一条出现的位置决定，所以上面那个排序同时决定了
    组的顺序 —— 只含只读项的注册域会整体落到最后。

    `row.domain` 是**库里存着的那一列**，不是从键名里切出来的 —— 注册域本身可以带点
    （`com.icerya`），「域名到哪儿结束」无法从键名反推。这正是它在库里单独占一列的原因
    （见 `schema.ts` 里 `domain` 列的说明）。切一段出来的话，`com.icerya`、`com.open`、
    `com.123` 会全部落进 `com` 那个组 —— 那正好是这一页曾经出过的 bug。

    空注册域单独成组：它是**旧版本留下的**行，见 `LEGACY_DOMAIN_LABEL`。
  */
  const groups = React.useMemo(() => {
    const byDomain = new Map<string, SettingRow[]>();
    for (const row of rows) {
      const bucket = byDomain.get(row.domain);
      if (bucket) bucket.push(row);
      else byDomain.set(row.domain, [row]);
    }
    return [...byDomain.entries()];
  }, [rows]);

  /* 打开编辑抽屉 */

  async function openEditor(row: SettingRow) {
    if (row.providedBy) {
      await modal.open({
        size: "lg",
        variant: "info",
        title: row.key,
        description: `此项取自${row.providedBy.label}，不可修改。`,
        primaryLabel: "好",
        content: <SystemSettingView row={row} />,
      });
      return;
    }

    const assetKind = customAssetKind(row.key);
    if (assetKind && row.owner === "custom") {
      openAssetDrawer(assetKind, row);
      return;
    }

    setEditingRowMeta(row);
    setSettingDraft(draftFromRow(row));
    setSettingErrors({});
    setSettingDrawerOpen(true);
  }

  async function handleDelete(row: SettingRow) {
    if (row.providedBy) {
      await modal.open({
        variant: "info",
        title: "此项不可删除",
        description: `系统提供的配置项不可删除。${row.providedBy.changeHint}`,
        primaryLabel: "好",
        content: row.key,
      });
      return;
    }

    const assetKind = customAssetKind(row.key);
    const confirmed = await modal.confirm({
      variant: "warning",
      title: assetKind
        ? `删除此自定义 ${assetKind.toUpperCase()}？`
        : "删除此项配置？",
      description: assetKind
        ? "删除后将自动移除其他项对该资源的依赖引用，并刷新前台资源版本。此操作不可撤销。"
        : "引用此配置项的代码或页面将回退至各自的默认值。此操作不可撤销。",
      content: row.key,
      primaryLabel: "删除",
      cancelLabel: "取消",
    });

    if (!confirmed) return;

    const result = assetKind
      ? await deleteCustomAssetAction(row.key)
      : await deleteSettingAction(row.key);
    if (result.ok) {
      toast.success(assetKind ? "前台扩展已删除" : "配置项已删除");
      router.refresh();
    } else {
      toast.error("删除失败", result.message);
    }
  }

  // 计算自定义 CSS / JS 抽屉中的依赖/引用选项（含循环依赖禁用态）
  const assetDepOptions = React.useMemo<SelectOption[]>(() => {
    if (!assetDrawer) return [];
    const prefix = assetDrawer.kind === "css" ? CUSTOM_CSS_PREFIX : CUSTOM_JS_PREFIX;
    const sameKindNodes = settings
      .filter((s) => s.key.startsWith(prefix) && s.owner === "custom")
      .map((s) => ({
        key: s.key,
        deps: parseCustomAssetValue(s.value).deps,
      }));

    const currentKey =
      assetDrawer.originalKey ??
      (assetDrawer.suffix.trim() ? `${prefix}${assetDrawer.suffix.trim()}` : "");

    const blocked = currentKey
      ? getBlockedDependencyKeys(sameKindNodes, currentKey)
      : new Set<string>();

    return sameKindNodes
      .filter((node) => node.key !== currentKey)
      .map((node) => {
        const isBlocked = blocked.has(node.key);
        return {
          value: node.key,
          label: node.key.slice(prefix.length),
          disabled: isBlocked,
          disabledReason: isBlocked
            ? assetDrawer.kind === "css"
              ? "已依赖当前样式"
              : "已引用当前脚本"
            : undefined,
        };
      });
  }, [assetDrawer, settings]);

  const splitMenuItems = React.useMemo<SplitButtonItem[]>(
    () => [
      {
        key: "new-css",
        label: "新建自定义 CSS…",
        description: "存入 custom.css.*，在前台样式后载入",
        icon: <Code2Icon className="size-4" />,
        disabled: !isAdmin,
        onSelect: () => openAssetDrawer("css"),
      },
      {
        key: "new-js",
        label: "新建自定义 JavaScript…",
        description: "存入 custom.js.*，支持脚本间相互引用",
        icon: <FileCode2Icon className="size-4" />,
        disabled: !isAdmin,
        onSelect: () => openAssetDrawer("js"),
      },
    ],
    [isAdmin],
  );

  /* -------------------------------- 渲染 -------------------------------- */

  return (
    <div className="space-y-6">
      {header ? (
        <header className="flex flex-wrap items-end justify-between gap-4">
          <div className="min-w-0">
            <Link
              href={header.groupHref}
              className="group inline-flex items-center gap-1.5 text-xs text-muted-foreground transition-colors hover:text-foreground max-lg:hidden"
            >
              <ArrowLeftIcon className="size-3.5 transition-transform group-hover:-translate-x-0.5" />
              {header.groupLabel}
            </Link>
            <h1 className="mt-4 text-2xl font-semibold tracking-tight">
              {header.title}
            </h1>
            <p className="mt-1 text-sm text-muted-foreground">
              {header.description}
            </p>
          </div>

          <SplitButton
            label="新建配置项"
            icon={<PlusIcon className="size-4" data-icon="inline-start" />}
            onClick={openCreateSettingDrawer}
            items={splitMenuItems}
            menuLabel="新建前台扩展"
          />
        </header>
      ) : (
        <div className="flex justify-end">
          <SplitButton
            label="新建配置项"
            icon={<PlusIcon className="size-4" data-icon="inline-start" />}
            onClick={openCreateSettingDrawer}
            items={splitMenuItems}
            menuLabel="新建前台扩展"
          />
        </div>
      )}

      {rows.length === 0 ? (
        <Card>
          <CardContent className="py-12 text-center">
            <p className="text-sm text-muted-foreground">尚无自定义配置项。</p>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-6">
          <p className="text-xs text-muted-foreground">
            共 {rows.length} 项，分属 {groups.length} 个注册域。
          </p>

          {groups.map(([domain, items]) => (
            <section key={domain} className="space-y-2">
              <h2 className="text-[11px] font-medium tracking-[0.08em] text-muted-foreground">
                {domain === "" ? LEGACY_DOMAIN_LABEL : domain}
              </h2>

              {domain === "" ? (
                <p className="rounded-md border border-[#9e6a03]/40 bg-[#9e6a03]/5 px-3 py-2 text-xs leading-relaxed text-[#9e6a03] dark:border-[#d29922]/40 dark:bg-[#d29922]/10 dark:text-[#d29922]">
                  {LEGACY_DOMAIN_HINT}
                </p>
              ) : null}

              <div className="space-y-2">
                {items.map((row) => (
                  <SettingBlock
                    key={row.id}
                    row={row}
                    onOpen={() => void openEditor(row)}
                    onDelete={() => void handleDelete(row)}
                  />
                ))}
              </div>
            </section>
          ))}
        </div>
      )}

      {/* 普通自定义配置项抽屉（新建 / 编辑） */}
      <SideDrawer
        open={settingDrawerOpen}
        onOpenChange={setSettingDrawerOpen}
        title={
          editingRowMeta ? editingRowMeta.key : "新建配置项"
        }
        description={
          editingRowMeta
            ? editorDescription(editingRowMeta)
            : "值按所选类型解析后存入。键名由注册域与名称两段拼成。"
        }
        className="max-w-xl!"
        footer={
          <>
            <Button
              type="button"
              variant="outline"
              disabled={settingSaving}
              onClick={() => setSettingDrawerOpen(false)}
            >
              取消
            </Button>
            <Button
              type="button"
              disabled={settingSaving}
              onClick={() => void handleSaveSetting()}
            >
              {settingSaving ? (
                <Loader2Icon className="animate-spin" data-icon="inline-start" />
              ) : null}
              {settingSaving
                ? "保存中…"
                : editingRowMeta
                  ? "保存"
                  : "添加配置项"}
            </Button>
          </>
        }
      >
        <SettingFields
          draft={settingDraft}
          onChange={applyKnownOwnerDefault}
          errors={settingErrors}
          idPrefix={editingRowMeta ? "edit-setting" : "new-setting"}
        />
      </SideDrawer>

      {/* 自定义 CSS / JavaScript 专用抽屉 */}
      <SideDrawer
        open={assetDrawer !== null}
        onOpenChange={(open) => {
          if (!open) setAssetDrawer(null);
        }}
        title={
          assetDrawer?.originalKey
            ? assetDrawer.originalKey
            : assetDrawer?.kind === "js"
              ? "新建自定义 JavaScript"
              : "新建自定义 CSS"
        }
        description={
          assetDrawer?.kind === "js"
            ? "语法检查通过后将在前台内置脚本完成后自动载入，并更新资源缓存版本号。"
            : "语法检查通过后将在前台内置样式完成后自动载入，并更新资源缓存版本号。"
        }
        className="max-w-2xl!"
        footer={
          <>
            <Button
              type="button"
              variant="outline"
              disabled={assetSaving}
              onClick={() => setAssetDrawer(null)}
            >
              取消
            </Button>
            <Button
              type="button"
              disabled={assetSaving}
              onClick={() => void handleSaveAsset()}
            >
              {assetSaving ? (
                <Loader2Icon className="animate-spin" data-icon="inline-start" />
              ) : null}
              {assetSaving ? "保存中…" : "保存并更新"}
            </Button>
          </>
        }
      >
        {assetDrawer ? (
          <div className="space-y-5">
            {/* 顶部：后置键名 */}
            <div className="space-y-2">
              <Label htmlFor="custom-asset-suffix">自定义标题</Label>
              <div className="flex items-center gap-1.5">
                <span className="inline-flex h-(--form-control-height) shrink-0 items-center rounded-lg border border-input bg-muted/50 px-3 font-mono text-xs text-muted-foreground">
                  {assetDrawer.kind === "css"
                    ? CUSTOM_CSS_PREFIX
                    : CUSTOM_JS_PREFIX}
                </span>
                <Input
                  id="custom-asset-suffix"
                  value={assetDrawer.suffix}
                  onChange={(e) => {
                    setAssetDrawer({ ...assetDrawer, suffix: e.target.value });
                    if (assetSuffixError) setAssetSuffixError(null);
                  }}
                  placeholder={
                    assetDrawer.kind === "css" ? "theme.override" : "analytics.init"
                  }
                  aria-invalid={Boolean(assetSuffixError)}
                  className="font-mono text-sm"
                />
              </div>
              <p className="text-xs text-muted-foreground">
                仅支持英文字母、数字、下划线（_）、连字符（-）和点（.）。
              </p>
              <FieldError message={assetSuffixError ?? undefined} />
            </div>

            {/* 中部：依赖（CSS）或引用（JS） */}
            <div className="space-y-2">
              <div className="flex items-center gap-1.5">
                <Label>
                  {assetDrawer.kind === "css" ? "依赖" : "引用"}
                </Label>
                <AssetRelationInfo kind={assetDrawer.kind} />
              </div>

              <SearchableMultiSelect
                options={assetDepOptions}
                value={assetDrawer.deps}
                onChange={(next) =>
                  setAssetDrawer({ ...assetDrawer, deps: next })
                }
                placeholder={
                  assetDepOptions.length === 0
                    ? assetDrawer.kind === "css"
                      ? "暂无其他自定义 CSS 可选"
                      : "暂无其他自定义 JavaScript 可选"
                    : assetDrawer.kind === "css"
                      ? "选择前置依赖样式…"
                      : "选择引用的前置脚本…"
                }
                searchPlaceholder={
                  assetDrawer.kind === "css" ? "搜索自定义 CSS…" : "搜索自定义 JS…"
                }
                emptyText="无匹配项"
                disabled={assetDepOptions.length === 0}
              />
            </div>

            {/* 正文：带语法高亮的代码编辑器 */}
            <div className="space-y-2">
              <Label htmlFor="custom-asset-code">正文</Label>
              <CodeField
                id="custom-asset-code"
                value={assetDrawer.code}
                onChange={(next) =>
                  setAssetDrawer({ ...assetDrawer, code: next })
                }
                language={assetDrawer.kind === "css" ? "css" : "javascript"}
                label={assetDrawer.kind === "css" ? "自定义 CSS 代码" : "自定义 JavaScript 代码"}
                placeholder={
                  assetDrawer.kind === "css"
                    ? "/* 在此编写自定义样式 */\n"
                    : "// 在此编写自定义脚本\n"
                }
                rows={15}
              />
              <p className="text-xs text-muted-foreground">
                语法存在错误时仍可保存草稿，但前台会自动跳过载入以保证站点可用。
              </p>
            </div>
          </div>
        ) : null}
      </SideDrawer>
    </div>
  );
}

/** 依赖 / 引用字段旁的圆圈提示图标，悬停或点击展示说明气泡。 */
function AssetRelationInfo({ kind }: { kind: "css" | "js" }) {
  const [open, setOpen] = React.useState(false);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <button
            type="button"
            aria-label={kind === "css" ? "依赖说明" : "引用说明"}
            onMouseEnter={() => setOpen(true)}
            onMouseLeave={() => setOpen(false)}
            className="inline-flex size-4 items-center justify-center rounded-full text-muted-foreground transition-colors hover:text-foreground"
          >
            <InfoIcon className="size-3.5" aria-hidden />
          </button>
        }
      />
      <PopoverContent
        side="top"
        align="start"
        sideOffset={6}
        onMouseEnter={() => setOpen(true)}
        onMouseLeave={() => setOpen(false)}
        className="w-72 p-3 text-xs leading-relaxed text-muted-foreground"
      >
        {kind === "css" ? (
          <p>
            <strong className="font-medium text-foreground">前置依赖：</strong>
            系统会先加载选中的样式表，再加载当前 CSS。如果其他自定义 CSS 已经依赖了当前项，对应选项会置灰不可选，避免形成循环依赖。
          </p>
        ) : (
          <p>
            <strong className="font-medium text-foreground">脚本引用：</strong>
            选中其他自定义 JavaScript 后，系统会自动按引用顺序先行加载前置脚本。如果其他脚本已引用当前项，对应选项会置灰不可选。
          </p>
        )}
      </PopoverContent>
    </Popover>
  );
}

/**
 * 列表里的一条。
 *
 * 上面是键名与暴露域，下面是说明，右侧是值类型。
 *
 * 主体与删除是两个并列的按钮，而不是把删除套在主体里 —— 按钮不能嵌套，那是无效的
 * HTML，浏览器对它的处理是「把内层提到外面」，于是删除键会跑到一个不可预料的位置。
 */
function SettingBlock({
  row,
  onOpen,
  onDelete,
}: {
  row: SettingRow;
  onOpen: () => void;
  onDelete: () => void;
}) {
  const type = valueTypeMeta(row.valueType);
  const assetKind = customAssetKind(row.key);
  const typeLabel =
    assetKind === "css"
      ? "自定义 CSS"
      : assetKind === "js"
        ? "自定义 JS"
        : type.label;

  return (
    <div className="flex items-stretch rounded-lg border border-border/60 bg-card transition-colors hover:bg-muted/40">
      <button
        type="button"
        onClick={onOpen}
        className="flex min-w-0 flex-1 items-start gap-3 rounded-l-lg p-3 text-left"
      >
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-2">
            <code className="truncate font-mono text-xs">{row.key}</code>
            <ExposureTag exposure={row.exposure} />

            {row.owner !== "custom" ? (
              <span className="text-[10px] text-muted-foreground">
                {ownerLabel(row.owner)}
              </span>
            ) : null}
          </span>

          {row.description ? (
            <span className="mt-1.5 block text-xs leading-relaxed text-muted-foreground">
              {row.description}
            </span>
          ) : null}
        </span>

        <span className="shrink-0 pt-0.5 text-[11px] text-muted-foreground">
          {typeLabel}
        </span>
      </button>

      <div className="flex items-start pr-2 pt-2">
        {/*
          库外项的删除键是灰的，但仍然可点 —— 点下去解释为什么不给删。
          见 `handleDelete` 里那段说明。
        */}
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={
            row.providedBy ? `${row.key}（不可删除）` : `删除 ${row.key}`
          }
          aria-disabled={row.providedBy ? true : undefined}
          onClick={onDelete}
          className={cn(
            "text-muted-foreground",
            row.providedBy
              ? "cursor-not-allowed opacity-40 hover:text-muted-foreground"
              : "hover:text-destructive",
          )}
        >
          <Trash2Icon />
        </Button>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* 只读详情                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * 库外只读项的详情。
 *
 * 每一项都画成一行「标签 → 值」，而不是复用编辑表单再禁用每个输入框：禁用态的表单
 * 长得像一张**可以填**的表单，会让人一直在找那个能解锁的地方。这里干脆不给输入框。
 *
 * 值用 `CodeField` 渲染（只读）而不是 `<pre>`：环境变量里可能有很长的一行（连接串就是
 * 典型），而依赖清单本身是 YAML —— `CodeField` 那套换行与等宽排版正好是给这种东西
 * 准备的，`yaml` 那一档还会上色。
 */
function SystemSettingView({ row }: { row: SettingRow }) {
  const type = valueTypeMeta(row.valueType);

  return (
    <div className="space-y-4">
      <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-xs">
        <dt className="text-muted-foreground">出处</dt>
        <dd>{row.providedBy?.label ?? "—"}</dd>

        <dt className="text-muted-foreground">归属</dt>
        <dd>{ownerLabel(row.owner)}</dd>

        <dt className="text-muted-foreground">暴露域</dt>
        <dd>
          <ExposureTag exposure={row.exposure} />
        </dd>

        <dt className="text-muted-foreground">值类型</dt>
        <dd>{type.label}</dd>
      </dl>

      <div className="space-y-2">
        <p className="text-xs text-muted-foreground">值</p>

        {row.maskedLabel ? (
          /*
            脱敏项：只报状态，不渲染值 —— 而「不渲染」在这里只是表象，
            真正的保证是那个值**根本不在 `row` 里**（见 `lib/env-file.ts` 文件头）。

            ⚠️ 那句解释不能省。一个只写着「已配置」却看不到值的格子，读起来像
            功能坏了或者没加载出来；说清楚「这是有意的、要改去哪儿改」，
            它才是一条信息。
          */
          <>
            <p className="text-sm">{row.maskedLabel}</p>
            <p className="text-xs text-muted-foreground">
              本项由部署配置提供，不可修改。
            </p>
          </>
        ) : (
          <CodeField
            id={`env-value-${row.id}`}
            value={valueToText(row.value, row.valueType)}
            onChange={() => undefined}
            language={languageForValueType(row.valueType)}
            label="值"
            rows={3}
            disabled
          />
        )}
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* 字段组                                                                      */
/* -------------------------------------------------------------------------- */

/**
 * 一份配置项的全部字段。
 *
 * 新建表单与编辑弹窗共用同一份 —— 分成两份的话，「加一个字段」就是两处修改，而漏掉的
 * 那一处只在某一条路径上显现。
 *
 * 输入框都是受控的，但都带着 `name`：新建走真正的 `<form>` 提交（`FormData` 由浏览器
 * 收集），编辑弹窗由 `draftToFormData` 自己装 —— 两条路拿到的数据形状相同。
 */
function SettingFields({
  draft,
  onChange,
  errors,
  idPrefix,
}: {
  draft: SettingDraft;
  onChange: (next: SettingDraft) => void;
  errors?: Record<string, string[]>;
  idPrefix: string;
}) {
  const set = <K extends keyof SettingDraft>(key: K, value: SettingDraft[K]) =>
    onChange({ ...draft, [key]: value });

  const type = valueTypeMeta(draft.valueType);
  const owner = SETTING_OWNERS.find((entry) => entry.id === draft.owner)!;
  const error = (field: string) => errors?.[field]?.[0];

  /** 带 `originalKey` 就是在改一条已有的项。归属与值都只在编辑态受限。 */
  const isEditing = draft.originalKey !== "";
  /** 只有「自定义」能手改值；系统与 App 的值由各自的写入方维护。 */
  const readOnlyValue = !ownerIsEditable(draft.owner);

  const ids = {
    domain: `${idPrefix}-domain`,
    name: `${idPrefix}-name`,
    valueType: `${idPrefix}-value-type`,
    owner: `${idPrefix}-owner`,
    exposure: `${idPrefix}-exposure`,
    description: `${idPrefix}-description`,
    value: `${idPrefix}-value`,
  };

  return (
    <div className="space-y-5">
      <input type="hidden" name="originalKey" value={draft.originalKey} />

      {/* ── 键名：两半 ─────────────────────────────────────────────── */}
      <div className="space-y-2">
        <Label htmlFor={ids.domain}>键名</Label>

        <div className="flex items-center gap-1.5">
          <Input
            id={ids.domain}
            name="domain"
            value={draft.domain}
            onChange={(event) => set("domain", event.target.value)}
            placeholder="com.icerya"
            aria-label="注册域"
            aria-invalid={Boolean(error("domain"))}
            className="font-mono text-sm"
          />
          <span className="shrink-0 font-mono text-sm text-muted-foreground">
            .
          </span>
          <Input
            name="name"
            value={draft.name}
            onChange={(event) => set("name", event.target.value)}
            placeholder="feature.flag"
            aria-label="名称"
            aria-invalid={Boolean(error("name"))}
            className="font-mono text-sm"
          />
        </div>

        <p className="text-xs leading-relaxed text-muted-foreground">
          本项须使用倒写域名。
        </p>

        {/*
          旧版本创建的行：注册域没被记下，于是整条键名都落在名称那一格。这里说清楚该
          怎么修，而不是等保存被 schema 挡下之后让人自己猜。见 `LEGACY_DOMAIN_LABEL`。
        */}
        {isEditing && draft.domain === "" && draft.name.includes(".") ? (
          <p
            role="alert"
            className="rounded-md border border-[#9e6a03]/40 bg-[#9e6a03]/5 px-3 py-2 text-xs leading-relaxed text-[#9e6a03] dark:border-[#d29922]/40 dark:bg-[#d29922]/10 dark:text-[#d29922]"
          >
            此项未登记注册域，注册域一段包含在名称中。将其移至注册域栏即可。
          </p>
        ) : null}

        {/*
          保留域只是**提醒**，不是拦截 —— 站主仍然可以注册 `ui`。挡住他没有意义：
          他会绕成 `com.icerya.ui`，冲突照旧，只是更难看清。所以这里说清楚后果，
          剩下的交给他判断。
        */}
        {isReservedDomain(draft.domain) ? (
          <p
            role="alert"
            className="rounded-md border border-[#9e6a03]/40 bg-[#9e6a03]/5 px-3 py-2 text-xs leading-relaxed text-[#9e6a03] dark:border-[#d29922]/40 dark:bg-[#d29922]/10 dark:text-[#d29922]"
          >
            {RESERVED_DOMAIN_WARNING}
          </p>
        ) : null}

        <FieldError message={error("domain") ?? error("name")} />
      </div>

      {/* ── 类型与归属：两条正交的轴 ───────────────────────────────── */}
      <div className="grid gap-5 sm:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor={ids.valueType}>值类型</Label>
          <Select
            name="valueType"
            value={draft.valueType}
            onValueChange={(next) => {
              if (next) set("valueType", next as ValueTypeId);
            }}
            items={VALUE_TYPES.map((entry) => ({
              value: entry.id,
              label: entry.label,
            }))}
          >
            <SelectTrigger id={ids.valueType} className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {/*
                七项始终全部列出。归属非自定义时，代码片段那两项禁用而不是消失 ——
                抽走会让人以为「CSS 在别的归属下存在，只是我这儿没有」，而它一直都在，
                只是当前这一档不该用它。见 `isValueTypeAllowed`。
              */}
              {VALUE_TYPES.map((entry) => (
                <SelectItem
                  key={entry.id}
                  value={entry.id}
                  disabled={!isValueTypeAllowed(draft.owner, entry.id)}
                >
                  {entry.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <p className="text-xs leading-relaxed text-muted-foreground">
            {type.hint}
          </p>
        </div>

        <div className="space-y-2">
          <Label htmlFor={ids.owner}>归属</Label>
          <Select
            name="owner"
            value={draft.owner}
            /*
              归属注册后不可更改，所以编辑已有项时这一栏是禁用的。理由见
              `site_settings.owner` 那一列的说明：它描述的是一个已经发生的事实。
            */
            disabled={isEditing}
            onValueChange={(next) => {
              if (!next) return;

              const nextOwner = next as SettingOwnerId;

              /*
                切到只读归属时，顺手把不再允许的代码片段类型落回「文本」。

                一次算完整份草稿，而不是连着调两次 `set` —— 后者第二次仍然读到改之前的
                `draft`，于是第一次的修改被整个丢掉。不落这一步的话，会留下一个
                「类型 = JavaScript、归属 = 系统」的中间态：保存时被服务端挡下，
                而站主看不出哪里不对。
              */
              onChange({
                ...draft,
                owner: nextOwner,
                valueType: isValueTypeAllowed(nextOwner, draft.valueType)
                  ? draft.valueType
                  : "text",
              });
            }}
            items={SETTING_OWNERS.map((entry) => ({
              value: entry.id,
              label: entry.label,
            }))}
          >
            <SelectTrigger id={ids.owner} className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {SETTING_OWNERS.map((entry) => (
                <SelectItem key={entry.id} value={entry.id}>
                  {entry.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <p className="text-xs leading-relaxed text-muted-foreground">
            {isEditing
              ? "归属注册后不可更改。"
              : `${owner.hint}注册后不可更改。`}
          </p>
        </div>
      </div>

      {/* ── 暴露域 ─────────────────────────────────────────────────── */}
      <div className="space-y-2">
        <Label htmlFor={ids.exposure}>暴露域</Label>
        <Select
          name="exposure"
          value={draft.exposure}
          onValueChange={(next) => {
            if (next && (EXPOSURES as readonly string[]).includes(next)) {
              set("exposure", next as Exposure);
            }
          }}
          items={EXPOSURES.map((entry) => ({
            value: entry,
            label: EXPOSURE_LABEL[entry],
          }))}
        >
          <SelectTrigger id={ids.exposure} className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {EXPOSURES.map((entry) => (
              <SelectItem key={entry} value={entry}>
                {EXPOSURE_LABEL[entry]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <p className="text-xs leading-relaxed text-muted-foreground">
          {EXPOSURE_HINT[draft.exposure]}
        </p>
      </div>

      {/* ── 值 ─────────────────────────────────────────────────────── */}
      <div className="space-y-2">
        <Label htmlFor={ids.value}>值</Label>

        <ValueField
          id={ids.value}
          draft={draft}
          onChange={onChange}
          type={draft.valueType}
          language={languageForValueType(draft.valueType)}
          disabled={readOnlyValue}
        />

        {readOnlyValue ? (
          <p className="text-xs leading-relaxed text-muted-foreground">
            此项归属为{owner.label}，值由写入方维护，不可修改。
          </p>
        ) : null}

        <FieldError message={error("value")} />
      </div>

      {/* ── 说明 ───────────────────────────────────────────────────── */}
      <div className="space-y-2">
        <Label htmlFor={ids.description}>
          说明
          <span className="ml-1 font-normal text-muted-foreground">可选</span>
        </Label>
        <Textarea
          id={ids.description}
          name="description"
          value={draft.description}
          onChange={(event) => set("description", event.target.value)}
          rows={2}
          placeholder="本项所控制的内容。"
          className="text-xs"
        />
      </div>
    </div>
  );
}

/**
 * 按类型渲染值输入框。
 *
 * 三种形态：布尔用开关、数值用数字框、其余用带高亮的文本框。数值单独一个数字框是为了
 * 让浏览器给出合适的键盘与步进；布尔用开关，是因为「true / false」打出来比点一下容易错。
 */
function ValueField({
  id,
  draft,
  onChange,
  type,
  language,
  disabled,
}: {
  id: string;
  draft: SettingDraft;
  onChange: (next: SettingDraft) => void;
  type: ValueTypeId;
  language: string | null;
  disabled: boolean;
}) {
  if (type === "boolean") {
    return (
      <Switch
        id={id}
        name="value"
        checked={draft.value === "true"}
        onCheckedChange={(next) =>
          onChange({ ...draft, value: next ? "true" : "false" })
        }
        value="true"
        uncheckedValue="false"
        disabled={disabled}
      />
    );
  }

  if (type === "number") {
    return (
      <Input
        id={id}
        name="value"
        type="number"
        value={draft.value}
        onChange={(event) => onChange({ ...draft, value: event.target.value })}
        disabled={disabled}
        className="text-sm"
      />
    );
  }

  return (
    <CodeField
      id={id}
      name="value"
      value={draft.value}
      onChange={(next) => onChange({ ...draft, value: next })}
      language={language}
      label="值"
      rows={type === "json" ? 10 : 6}
      disabled={disabled}
    />
  );
}

function FieldError({ message }: { message?: string }) {
  if (!message) return null;

  return (
    <p className="text-xs text-destructive" role="alert">
      {message}
    </p>
  );
}
