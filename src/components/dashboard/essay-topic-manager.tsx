"use client";

import { ListRow, ListRowMenu, ListSurface } from "@/components/dashboard/content-list";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import {
  Loader2Icon,
  PencilIcon,
  PlusIcon,
  Trash2Icon,
} from "lucide-react";
import { useRouter } from "next/navigation";
import * as React from "react";

import { useModal } from "@/components/feedback/modal";
import { useToast } from "@/components/feedback/toast";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SideDrawer } from "@/components/ui/side-drawer";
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

  const [drawerOpen, setDrawerOpen] = React.useState(false);
  const [editingTopic, setEditingTopic] = React.useState<EssayTopic | null>(null);
  const [form, setForm] = React.useState<TopicForm>(EMPTY_FORM);

  function refresh() {
    router.refresh();
  }

  function openCreate() {
    setEditingTopic(null);
    setForm(EMPTY_FORM);
    setDrawerOpen(true);
  }

  function startEdit(topic: EssayTopic) {
    setEditingTopic(topic);
    setForm(formFrom(topic));
    setDrawerOpen(true);
  }

  async function submitDrawer() {
    if (form.name.trim() === "") {
      toast.error(editingTopic ? "无法保存专题" : "无法创建专题", "请填写名称。");
      return;
    }

    setPending(true);
    try {
      const result = editingTopic
        ? await updateEssayTopicAction(editingTopic.id, form)
        : await createEssayTopicAction(form);

      if (!result.ok) {
        toast.error(editingTopic ? "无法保存专题" : "无法创建专题", result.message);
        return;
      }

      toast.success(editingTopic ? "专题已保存" : "专题已创建");
      setDrawerOpen(false);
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
        <Button onClick={openCreate}>
          <PlusIcon data-icon="inline-start" />
          新建专题
        </Button>
      </div>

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
              const used = counts[topic.id] ?? 0;

              return (
                <ListRow as="li" key={topic.id} className="py-3">
                  <div className="flex items-start justify-between gap-3">
                    <button
                      type="button"
                      onClick={() => startEdit(topic)}
                      className="min-w-0 flex-1 text-left"
                    >
                      <p className="truncate font-medium hover:underline">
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
                    </button>

                    <div className="flex shrink-0 items-center gap-1">
                      <span className="mr-1 text-xs text-muted-foreground">
                        {used === 0 ? "无随笔" : `${used} 篇`}
                      </span>
                      <ListRowMenu label={`「${topic.name}」的操作`} disabled={pending}>
                        <DropdownMenuItem onClick={() => startEdit(topic)}>
                          <PencilIcon />
                          编辑
                        </DropdownMenuItem>
                        <DropdownMenuItem
                          variant="destructive"
                          onClick={() => void remove(topic)}
                        >
                          <Trash2Icon />
                          删除
                        </DropdownMenuItem>
                      </ListRowMenu>
                    </div>
                  </div>
                </ListRow>
              );
            })}
          </ul>
        </ListSurface>
      )}

      <SideDrawer
        open={drawerOpen}
        onOpenChange={setDrawerOpen}
        title={editingTopic ? `编辑专题 · ${editingTopic.name}` : "新建专题"}
        description={
          editingTopic
            ? "修改专题信息后立即生效。"
            : "创建新的随笔专题，用于按主题归类随笔内容。"
        }
        className="max-w-lg!"
        footer={
          <>
            <Button
              type="button"
              variant="outline"
              disabled={pending}
              onClick={() => setDrawerOpen(false)}
            >
              取消
            </Button>
            <Button
              type="button"
              disabled={pending}
              onClick={() => void submitDrawer()}
            >
              {pending ? (
                <Loader2Icon className="animate-spin" data-icon="inline-start" />
              ) : null}
              {editingTopic ? "保存" : "创建"}
            </Button>
          </>
        }
      >
        {fields(
          form,
          setForm,
          editingTopic ? `topic-${editingTopic.id}` : "new-topic",
          pending,
        )}
      </SideDrawer>
    </div>
  );
}
