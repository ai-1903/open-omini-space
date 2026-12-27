"use client";

import { ListRow, ListRowMenu, ListSurface } from "@/components/dashboard/content-list";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import {
  CheckIcon,
  PencilIcon,
  PlusIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react";
import { useRouter } from "next/navigation";
import * as React from "react";

import { useModal } from "@/components/feedback/modal";
import { useToast } from "@/components/feedback/toast";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  createEssayTopicAction,
  deleteEssayTopicAction,
  updateEssayTopicAction,
} from "@/lib/actions/essays";
import type { EssayTopic } from "@/lib/db/schema";
import {
  MAX_TOPIC_DESCRIPTION_LENGTH,
  MAX_TOPIC_ICON_LENGTH,
  MAX_TOPIC_NAME_LENGTH,
} from "@/lib/validation/essays";

/**
 * 专题的管理界面。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  为什么是行内编辑，不是每行一个编辑页
 * ══════════════════════════════════════════════════════════════════════════
 * 一个专题只有几个字段，而一个站点通常有个位数的专题。为它做一套「列表 → 点进去
 * → 改 → 保存 → 跳回来」的路由，代价是三个页面文件加一趟跳转，换来的只是把几个
 * 输入框放进另一个页面。
 *
 * ⚠️ 编辑表单必须带上**全部**字段。服务层那一条 `updateEssayTopic` 是整表单覆盖，
 * 只提交名称与 slug 的话，一次改名会把描述、介绍与图标一起抹掉 —— 而那三个字段
 * 在界面上"看起来没被碰过"。
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  删除的那一次确认说清了两件事
 * ══════════════════════════════════════════════════════════════════════════
 * 一是「下面的随笔不会被删」（外键是 `set null`，这与人默认的预期不同，而「删分类
 * 把文章一起删了」是任何人在按下那个按钮前都会担心的事）；二是它挂在多少篇随笔上
 * —— 那是一个只有这一页知道、而按下按钮的人想知道的事实。
 *
 * ⚠️ 那一段是**界面表现**，不是保证：真正决定结果的是数据库那条外键。界面上写对了
 * 而外键写成了 cascade，一样会把稿子带走 —— 所以有一条探针专门盯这个。
 */
type TopicForm = {
  name: string;
  slug: string;
  description: string;
  introduce: string;
  introduceFormat: EssayTopic["introduceFormat"];
  icon: string;
};

const EMPTY_FORM: TopicForm = {
  name: "",
  slug: "",
  description: "",
  introduce: "",
  introduceFormat: "markdown",
  icon: "",
};

function formFrom(topic: EssayTopic): TopicForm {
  return {
    name: topic.name,
    slug: topic.slug,
    description: topic.description,
    introduce: topic.introduce ?? "",
    introduceFormat: topic.introduceFormat,
    icon: topic.icon ?? "",
  };
}

export function EssayTopicManager({
  topics,
  counts,
}: {
  topics: readonly EssayTopic[];
  /** 专题 id → 它下面有几篇随笔。 */
  counts: Record<string, number>;
}) {
  const toast = useToast();
  const modal = useModal();
  const router = useRouter();

  const [pending, setPending] = React.useState(false);

  const [creating, setCreating] = React.useState(false);
  const [draft, setDraft] = React.useState<TopicForm>(EMPTY_FORM);

  const [editingId, setEditingId] = React.useState<string | null>(null);
  const [edit, setEdit] = React.useState<TopicForm>(EMPTY_FORM);

  /*
    服务端动作里已经 revalidatePath 过，但这一页是客户端组件持有的状态 ——
    不 refresh 的话，改完名字列表还是旧的，而提示已经说「已保存」。
  */
  function refresh() {
    router.refresh();
  }

  function resetCreate() {
    setCreating(false);
    setDraft(EMPTY_FORM);
  }

  async function create() {
    if (draft.name.trim() === "") {
      toast.error("无法创建专题", "请填写名称。");
      return;
    }

    setPending(true);
    try {
      const result = await createEssayTopicAction(draft);

      if (!result.ok) {
        toast.error("无法创建专题", result.message);
        return;
      }

      toast.success("专题已创建");
      resetCreate();
      refresh();
    } finally {
      setPending(false);
    }
  }

  function startEdit(topic: EssayTopic) {
    setEditingId(topic.id);
    setEdit(formFrom(topic));
  }

  async function saveEdit(id: string) {
    setPending(true);
    try {
      const result = await updateEssayTopicAction(id, edit);

      if (!result.ok) {
        toast.error("无法保存专题", result.message);
        return;
      }

      toast.success("专题已保存");
      setEditingId(null);
      refresh();
    } finally {
      setPending(false);
    }
  }

  async function remove(topic: EssayTopic) {
    const used = counts[topic.id] ?? 0;

    const confirmed = await modal.confirm({
      size: "md",
      variant: "warning",
      title: "删除此专题？",
      description: "此操作不可撤销。",
      content: (
        <div className="space-y-2">
          <p className="font-medium text-foreground">{topic.name}</p>
          <p>
            {used === 0
              ? "当前没有随笔归属此专题。"
              : `有 ${used} 篇随笔归属此专题。随笔不会被删除，仅不再属于任何专题。`}
          </p>
        </div>
      ),
      primaryLabel: "永久删除",
      cancelLabel: "取消",
    });

    if (!confirmed) return;

    setPending(true);
    try {
      const result = await deleteEssayTopicAction(topic.id);

      if (!result.ok) {
        toast.error("无法删除专题", result.message);
        return;
      }

      toast.success("专题已删除");
      refresh();
    } finally {
      setPending(false);
    }
  }

  /** 新建与编辑共用的一组分栏 —— 两处的字段永远相同。 */
  function fields(
    form: TopicForm,
    setForm: (next: TopicForm) => void,
    idPrefix: string,
    disabled: boolean,
  ) {
    const set = (patch: Partial<TopicForm>) => setForm({ ...form, ...patch });

    return (
      <div className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor={`${idPrefix}-name`} className="text-xs">
              名称
            </Label>
            <Input
              id={`${idPrefix}-name`}
              value={form.name}
              maxLength={MAX_TOPIC_NAME_LENGTH}
              disabled={disabled}
              onChange={(e) => set({ name: e.target.value })}
              placeholder="专题名称"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`${idPrefix}-slug`} className="text-xs">
              链接标识
            </Label>
            <Input
              id={`${idPrefix}-slug`}
              value={form.slug}
              disabled={disabled}
              onChange={(e) => set({ slug: e.target.value })}
              placeholder="留空则按名称生成"
              className="font-mono text-xs"
            />
          </div>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor={`${idPrefix}-description`} className="text-xs">
            描述
          </Label>
          <Input
            id={`${idPrefix}-description`}
            value={form.description}
            maxLength={MAX_TOPIC_DESCRIPTION_LENGTH}
            disabled={disabled}
            onChange={(e) => set({ description: e.target.value })}
            placeholder="一句话说明专题内容"
          />
        </div>

        <div className="space-y-1.5">
          <Label htmlFor={`${idPrefix}-introduce`} className="text-xs">
            介绍
          </Label>
          <Textarea
            id={`${idPrefix}-introduce`}
            value={form.introduce}
            disabled={disabled}
            onChange={(e) => set({ introduce: e.target.value })}
            placeholder="专题页上的一段介绍，支持 Markdown"
            rows={4}
          />
        </div>

        <div className="space-y-1.5">
          <Label htmlFor={`${idPrefix}-icon`} className="text-xs">
            图标
          </Label>
          <Input
            id={`${idPrefix}-icon`}
            value={form.icon}
            maxLength={MAX_TOPIC_ICON_LENGTH}
            disabled={disabled}
            onChange={(e) => set({ icon: e.target.value })}
            placeholder="一个字符，或一段图片地址"
            className="font-mono text-xs"
          />
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">随笔专题</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {topics.length === 0
              ? "尚无专题。"
              : `共计 ${topics.length} 个专题。`}
          </p>
        </div>
        {creating ? null : (
          <Button onClick={() => setCreating(true)}>
            <PlusIcon data-icon="inline-start" />
            新建专题
          </Button>
        )}
      </div>

      {creating ? (
        /*
          入场用预设类，不写时长与曲线 —— 见 `docs/design-spec.md` §1.1。
          `rise-in` 是「上浮并淡入」，用于一块**面积从无到有**的内容：表单是从按钮
          下方展开的，从下往上出现比从中心放大更贴合它出现的方向。

          ⚠️ 只有入场，没有退场。这段是条件渲染，`{creating ? … : null}` 的语义是
          「关掉就立刻卸载」，节点已经从 DOM 上摘掉，没有任何东西可播退场动画。
          要退场就得把条件交给 `AnimatePresence` 那一层（见 `modal-presence.tsx`）
          —— 那是给浮层用的，一个行内表单为此引入它不划算。
        */
        <Card className="animate-rise-in">
          <CardContent className="space-y-4 py-5">
            {fields(draft, setDraft, "new-topic", pending)}
            <div className="flex items-center gap-2">
              <Button disabled={pending} onClick={() => void create()}>
                创建
              </Button>
              <Button variant="ghost" disabled={pending} onClick={resetCreate}>
                取消
              </Button>
            </div>
          </CardContent>
        </Card>
      ) : null}

      {topics.length === 0 ? (
        <Card className="border-dashed bg-card">
          <CardContent className="py-16 text-center">
            <p className="text-sm text-muted-foreground">尚无专题。</p>
          </CardContent>
        </Card>
      ) : (
        <ListSurface>
        <ul className="divide-y divide-border/70">
          {topics.map((topic) => {
            const editing = editingId === topic.id;
            const used = counts[topic.id] ?? 0;

            return (
              <ListRow as="li" key={topic.id} className="py-3">
                    {editing ? (
                      /*
                        与新建表单同一个预设、同一条理由 —— 它也是一块从无到有的
                        内容。这里没有退场，同上面那段说明。
                      */
                      <div className="animate-rise-in space-y-4">
                        {fields(edit, setEdit, `topic-${topic.id}`, pending)}
                        <div className="flex items-center gap-2">
                          <Button
                            size="sm"
                            disabled={pending}
                            onClick={() => void saveEdit(topic.id)}
                          >
                            <CheckIcon data-icon="inline-start" />
                            保存
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={pending}
                            onClick={() => setEditingId(null)}
                          >
                            <XIcon data-icon="inline-start" />
                            取消
                          </Button>
                        </div>
                      </div>
                    ) : (
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="truncate font-medium">
                            {topic.icon ? (
                              <span className="mr-1.5">{topic.icon}</span>
                            ) : null}
                            {topic.name}
                          </p>
                          <p className="truncate font-mono text-[11px] text-muted-foreground">
                            /{topic.slug}
                          </p>
                          {topic.description ? (
                            <p className="mt-1 truncate text-xs text-muted-foreground">
                              {topic.description}
                            </p>
                          ) : null}
                        </div>

                        <div className="flex shrink-0 items-center gap-1">
                          <span className="mr-1 text-xs text-muted-foreground">
                            {used === 0 ? "无随笔" : `${used} 篇`}
                          </span>
                          <ListRowMenu label={`「${topic.name}」的操作`} disabled={pending}>
                            <DropdownMenuItem onClick={() => startEdit(topic)}><PencilIcon />编辑</DropdownMenuItem>
                            <DropdownMenuItem variant="destructive" onClick={() => void remove(topic)}><Trash2Icon />删除</DropdownMenuItem>
                          </ListRowMenu>
                        </div>
                      </div>
                    )}
              </ListRow>
            );
          })}
        </ul>
        </ListSurface>
      )}
    </div>
  );
}
