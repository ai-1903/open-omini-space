"use client";

import * as React from "react";

import { checkPathAvailability } from "@/lib/actions/paths";

/**
 * 路径输入的实时可用性判定。
 *
 * 判定走已登记的动作 `checkPathAvailability`，与保存侧共用同一内核 —— 本组件不复制
 * 路由、保留前缀或槽位清单。输入后防抖发起一次判定；空串、与当前值相同、或字段
 * 不可编辑时不判定。
 *
 * 状态由 `checked` 里的候选地址与当前输入是否一致推导，effect 内不做同步状态写入：
 * 候选变了而结果还没回来时，展示态自动落到「检查中」。
 */

const DEBOUNCE_MS = 300;

export type PathOwner = "liveText" | "linker";

export type PathAvailability =
  | { state: "idle" }
  | { state: "checking" }
  | { state: "available" }
  | { state: "conflict"; message: string }
  | { state: "error"; message: string };

type Checked = {
  candidate: string;
  outcome: "available" | "conflict" | "error";
  message?: string;
};

export function usePathAvailability({
  owner,
  value,
  currentPath,
  enabled = true,
}: {
  owner: PathOwner;
  /** 输入框里的当前文本。 */
  value: string;
  /** 已保存的当前值。判定时排除「与当前值相同」的误报，也用于「未改动」判断。 */
  currentPath: string;
  enabled?: boolean;
}): PathAvailability {
  const [checked, setChecked] = React.useState<Checked | null>(null);

  const candidate = value.trim();
  const skip =
    !enabled || candidate === "" || candidate === currentPath.trim();

  React.useEffect(() => {
    if (skip) return;

    let cancelled = false;

    const timer = window.setTimeout(() => {
      void (async () => {
        const response = await checkPathAvailability({
          for: candidate,
          in: owner,
          with: { ownCurrentPath: currentPath },
        });

        if (cancelled) return;

        if (!response.ok) {
          setChecked({
            candidate,
            outcome: "error",
            message: response.message,
          });
          return;
        }

        setChecked(
          response.data.available
            ? { candidate, outcome: "available" }
            : {
                candidate,
                outcome: "conflict",
                message: response.data.conflict?.message ?? "地址不可用。",
              },
        );
      })();
    }, DEBOUNCE_MS);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [skip, candidate, owner, currentPath]);

  if (skip) return { state: "idle" };
  if (checked === null || checked.candidate !== candidate) {
    return { state: "checking" };
  }
  if (checked.outcome === "available") return { state: "available" };
  if (checked.outcome === "error") {
    return { state: "error", message: checked.message ?? "检查失败。" };
  }

  return { state: "conflict", message: checked.message ?? "地址不可用。" };
}

/**
 * 判定结果的展示行。
 *
 * 保存失败时调用方优先渲染服务端给出的 `fieldErrors.path`，无保存错误时由本组件
 * 显示状态。可用状态用成功色，冲突与检查失败用危险色；检查中保持中性文本。
 */
export function PathAvailabilityHint({
  availability,
  id,
}: {
  availability: PathAvailability;
  id?: string;
}) {
  if (availability.state === "idle") return null;

  if (availability.state === "checking") {
    return (
      <p id={id} className="text-xs text-muted-foreground">
        正在检查地址可用性…
      </p>
    );
  }

  if (availability.state === "available") {
    return (
      <p id={id} className="text-xs text-success">
        地址可用。
      </p>
    );
  }

  return (
    <p id={id} className="text-xs text-destructive" role="alert">
      {availability.state === "error"
        ? `检查失败：${availability.message}`
        : availability.message}
    </p>
  );
}
