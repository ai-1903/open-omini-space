"use client";

import { XIcon } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import * as React from "react";

import {
  RecordTable,
  type RecordTableBatchAction,
  type RecordTableColumn,
} from "@/components/dashboard/record-table";
import { Button } from "@/components/ui/button";
import { SideDrawer } from "@/components/ui/side-drawer";
import { Card, CardContent } from "@/components/ui/card";
import { EASE, motionDurationMs } from "@/lib/motion";
import { cn } from "@/lib/utils";

/**
 * 后台的「列表 + 内联表单」工作台。
 *
 * 后台好几处列表都用同一种节奏：表格看记录，点新建或某一行时在列表下方原地展开一张
 * 表单，保存成功后收起并刷新列表。此前每处各写一遍展开容器、标题、关闭按钮与进出场
 * 动画，于是高度曲线、圆角、标题排版互不相同。工作台把展开位置、标题、关闭与动画
 * 收在一处：
 *
 * - 列表本身仍然交给 `RecordTable`（选择、全选、批量操作条与分页都不变）；
 * - 新建与编辑共用同一个展开位置，同一时间只有一张表单；
 * - 进出场走同一条弹簧高度 + 透明度曲线；减弱动效时只淡入淡出，不做高度动画；
 * - 表单内容由调用方以 render prop 交出，工作台不碰字段、校验与提交；
 * - 保存成功由表单调用 context 里的 `onSaved`：先收起面板，再触发列表刷新回调。
 */

const ENTER_S = motionDurationMs("--duration-slow", 300) / 1000;
const EXIT_S = motionDurationMs("--duration-base", 200) / 1000;
const SPRING = { type: "spring", stiffness: 320, damping: 32, mass: 0.9 } as const;

/** 表单拿到的操作句柄。 */
export type RecordWorkbenchFormContext = {
  /** 收起面板，不触发刷新。取消按钮调用此方法。 */
  close: () => void;
  /** 保存成功后调用：收起面板并触发工作台的 `onSaved`。 */
  onSaved: () => void;
  setPending: (pending: boolean) => void;
};

export type RecordWorkbenchProps<T extends { id: string }> = {
  rows: readonly T[];
  columns: readonly RecordTableColumn<T>[];
  /** 一行怎么称呼，交给复选框的无障碍标签。 */
  labelOf: (row: T) => string;
  /** 列表为空时显示的话。 */
  empty: string;
  /** 新建按钮的文案。 */
  createLabel: string;
  /** 新建表单。表单保存成功后调用 context.onSaved。 */
  createForm: (context: RecordWorkbenchFormContext) => React.ReactNode;
  /** 编辑表单；不给时列表不显示编辑入口。 */
  editForm?: (row: T, context: RecordWorkbenchFormContext) => React.ReactNode;
  /** 表单的呈现位置。 */
  formPresentation?: "inline" | "drawer";
  /** 展开面板的标题。 */
  createTitle?: string;
  editTitle?: (row: T) => string;
  /** 面板收起之后的列表刷新。 */
  onSaved?: () => void;
  /** 单条与批量删除走同一个回调，透传给 RecordTable。 */
  remove?: (ids: readonly string[]) => void;
  /** 批量操作按钮，透传给 RecordTable。 */
  batch?: (ids: readonly string[]) => RecordTableBatchAction[];
  /** 动作执行中，列表按钮禁用。 */
  busy?: boolean;
  /** 行分隔线起点列 key，透传给 RecordTable（例如 "content"）。 */
  dividerFrom?: string;
  /** 列表上方的额外工具条，例如搜索框或筛选器。 */
  toolbar?: React.ReactNode;
  /** 列表与展开面板之间的内容，例如「加载更多」按钮。省略时不占位。 */
  footer?: React.ReactNode;
  className?: string;
};

type Editing<T> = { mode: "create" } | { mode: "edit"; row: T };

export function RecordWorkbench<T extends { id: string }>({
  rows,
  columns,
  labelOf,
  empty,
  createLabel,
  createForm,
  editForm,
  formPresentation = "inline",
  createTitle = "新建",
  editTitle = () => "编辑",
  onSaved,
  remove,
  batch,
  busy = false,
  dividerFrom,
  toolbar,
  footer,
  className,
}: RecordWorkbenchProps<T>) {
  const reduceMotion = useReducedMotion() ?? false;
  const [editing, setEditing] = React.useState<Editing<T> | null>(null);
  const [formPending, setFormPending] = React.useState(false);
  const panelRef = React.useRef<HTMLDivElement | null>(null);

  const close = React.useCallback(() => setEditing(null), []);

  const finish = React.useCallback(() => {
    setEditing((current) => current === editing ? null : current);
    onSaved?.();
  }, [editing, onSaved]);

  /*
    展开后把面板滚进视野。用 `block: "nearest"`：面板已经完整可见时不动，
    只在面板被列表推到视口下方时才滚一点，不会把页头甩出屏幕。
  */
  React.useEffect(() => {
    if (!editing || formPresentation === "drawer") return;

    const frame = window.requestAnimationFrame(() => {
      panelRef.current?.scrollIntoView({
        behavior: reduceMotion ? "auto" : "smooth",
        block: "nearest",
      });
    });

    return () => window.cancelAnimationFrame(frame);
  }, [editing, formPresentation, reduceMotion]);

  const context = React.useMemo<RecordWorkbenchFormContext>(
    () => ({ close, onSaved: finish, setPending: setFormPending }),
    [close, finish],
  );

  const form =
    editing === null
      ? null
      : editing.mode === "create"
        ? createForm(context)
        : editForm?.(editing.row, context) ?? null;

  const title =
    editing === null
      ? ""
      : editing.mode === "create"
        ? createTitle
        : editTitle(editing.row);

  /* 编辑对象换了要重新渲染表单，否则表单里的草稿还停在上一条。 */
  const formKey =
    editing === null ? "closed" : editing.mode === "create" ? "create" : editing.row.id;

  return (
    <div className={cn("space-y-4", className)}>
      {toolbar === undefined ? null : <div>{toolbar}</div>}

      <RecordTable
        rows={rows}
        columns={columns}
        labelOf={labelOf}
        empty={empty}
        create={{
          label: createLabel,
          onClick: () => setEditing({ mode: "create" }),
        }}
        edit={editForm === undefined ? undefined : { onClick: (row) => setEditing({ mode: "edit", row }) }}
        remove={remove}
        busy={busy}
        batch={batch}
        dividerFrom={dividerFrom}
      />

      {footer === undefined ? null : <div>{footer}</div>}

      {formPresentation === "drawer" ? (
        <SideDrawer
          open={editing !== null}
          onOpenChange={(open) => { if (!open && !formPending) close(); }}
          title={title}
          className="max-w-2xl"
        >
          <div key={formKey}>{form}</div>
        </SideDrawer>
      ) : (
        <AnimatePresence initial={false}>
          {editing === null ? null : (
            <motion.div
              key="record-workbench-form"
              ref={panelRef}
              initial={reduceMotion ? { opacity: 0 } : { height: 0, opacity: 0, y: -6 }}
              animate={reduceMotion ? { opacity: 1 } : { height: "auto", opacity: 1, y: 0 }}
              exit={
                reduceMotion
                  ? { opacity: 0, transition: { duration: 0.15, ease: EASE.exit } }
                  : {
                      height: 0,
                      opacity: 0,
                      y: -6,
                      transition: { duration: EXIT_S, ease: EASE.exit },
                    }
              }
              transition={
                reduceMotion
                  ? { duration: 0.15, ease: EASE.standard }
                  : {
                      ...SPRING,
                      opacity: { duration: ENTER_S },
                    }
              }
              className="scroll-mt-24 overflow-hidden"
            >
              <Card>
                <div className="flex items-center justify-between gap-3 border-b border-border/60 px-4 py-3">
                  <h2 className="text-sm font-medium">{title}</h2>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label="关闭表单"
                    onClick={close}
                  >
                    <XIcon />
                  </Button>
                </div>

                <CardContent>
                  <div key={formKey}>{form}</div>
                </CardContent>
              </Card>
            </motion.div>
          )}
        </AnimatePresence>
      )}
    </div>
  );
}
