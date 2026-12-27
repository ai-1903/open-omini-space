"use client";

import { usePickerBridge } from "@/components/media/use-picker";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export function VideoPickerField({
  id,
  label,
  value,
  onChange,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  const picker = usePickerBridge();

  async function chooseVideo() {
    const url = await picker.pick("video");
    if (url !== null) onChange(url);
  }

  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <div className="flex flex-wrap items-center gap-2">
        <Input
          id={id}
          value={value}
          placeholder="/uploads/… 或 https://…"
          onChange={(event) => onChange(event.target.value)}
          className="min-w-0 flex-1"
        />
        <Button type="button" variant="outline" size="sm" onClick={() => void chooseVideo()}>
          选择或上传视频
        </Button>
      </div>
      {picker.element}
    </div>
  );
}
