"use client";

import * as React from "react";

import {
  PathAvailabilityHint,
  usePathAvailability,
} from "@/components/dashboard/path-availability";
import { useToast } from "@/components/feedback/toast";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { saveLiveTextPathAction } from "@/lib/actions/live-text";

type Slot = {
  id: string;
  label: string;
  description: string;
  editable: boolean;
  defaultPath: string;
  currentPath: string;
};

/**
 * Live Text 的地址设置。
 *
 * ⚠️ **保存按钮是按槽位独立的**，不是整页一个。理由很实际：改地址是一次可能被拒的
 * 操作（那个地址可能已被占用），而整页一个保存按钮意味着「改了两个、第二个被拒、
 * 第一个也没存进去」时，站主分不清哪一条生效了。
 *
 * ⚠️ **前端说完不算数。** 占用判据与形状校验都在服务端（`lib/services/site-paths`），
 * 保存被拒时原样显示服务端给出的说明；输入中的提示只来自已登记的动作
 * `checkPathAvailability`，与保存侧共用同一内核，不在前端复制规则清单。
 */
export function LiveTextSettingsPanel({ slots }: { slots: Slot[] }) {
  const toast = useToast();

  return (
    <div className="space-y-6">
      {slots.map((slot) => (
        <SlotCard key={slot.id} slot={slot} onSaved={() => toast.success("地址已保存。")} />
      ))}
    </div>
  );
}

function SlotCard({ slot, onSaved }: { slot: Slot; onSaved: () => void }) {
  const [savedPath, setSavedPath] = React.useState(slot.currentPath);
  const [value, setValue] = React.useState(slot.currentPath);
  const [error, setError] = React.useState<string | null>(null);
  const [pending, setPending] = React.useState(false);

  const availability = usePathAvailability({
    owner: "liveText",
    value,
    currentPath: savedPath,
    enabled: slot.editable,
  });

  const dirty = value.trim() !== savedPath;
  const hintId = `slot-${slot.id}-hint`;

  async function save() {
    setPending(true);
    setError(null);

    const result = await saveLiveTextPathAction(slot.id, value);

    setPending(false);

    if (!result.ok) {
      // 服务端给的那句话原样显示 —— 它知道具体是哪一条规则挡下的。
      setError(result.fieldErrors?.path?.[0] ?? result.message);
      return;
    }

    /*
      保存成功后把基线换成服务端规范化后的值：输入框与「未改动」判断均以该值为准，
      避免同一条地址刚存完又被判成未保存或与自身冲突。
    */
    setSavedPath(result.data.path);
    setValue(result.data.path);
    onSaved();
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{slot.label}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <p className="text-sm text-muted-foreground">{slot.description}</p>

        <div className="space-y-2">
          <Label htmlFor={`slot-${slot.id}`}>地址</Label>
          <div className="flex items-center gap-2">
            <Input
              id={`slot-${slot.id}`}
              value={value}
              disabled={!slot.editable || pending}
              onChange={(event) => {
                setValue(event.target.value);
                setError(null);
              }}
              aria-invalid={
                error || availability.state === "conflict" ? true : undefined
              }
              aria-describedby={hintId}
            />
            <Button
              type="button"
              disabled={!slot.editable || pending || !dirty}
              onClick={() => void save()}
            >
              {pending ? "保存中" : "保存"}
            </Button>
          </div>

          {error ? (
            <p id={hintId} className="text-xs text-destructive" role="alert">
              {error}
            </p>
          ) : (
            <>
              <PathAvailabilityHint id={hintId} availability={availability} />
              {availability.state === "idle" ? (
                <p className="text-xs text-muted-foreground">
                  默认值为 <code>{slot.defaultPath}</code>。修改后旧地址立即失效。
                </p>
              ) : null}
            </>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
