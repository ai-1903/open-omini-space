"use client";

import { CheckIcon } from "lucide-react";
import * as React from "react";

import {
  UPDATE_CHANNEL_UI_LABELS,
} from "@/components/dashboard/update-channel-copy";
import {
  UPDATE_CHANNELS,
  type UpdateChannel,
} from "@/lib/update/channels";

/** 桌面 Modal 里的更新通道单选；用原生 radio。 */
export function UpdateChannelRadio({
  current,
  onChange,
}: {
  current: UpdateChannel;
  onChange: (channel: UpdateChannel) => void;
}) {
  const [selected, setSelected] = React.useState(current);

  return (
    <div className="overflow-hidden rounded-xl border border-border/60">
      {UPDATE_CHANNELS.map((channel) => {
        const active = channel === selected;

        return (
          <label
            key={channel}
            className="flex min-h-12 cursor-pointer items-center gap-3 border-b border-border/60 px-4 py-3 last:border-b-0"
          >
            <input
              type="radio"
              name="update-channel"
              value={channel}
              checked={active}
              onChange={() => {
                setSelected(channel);
                onChange(channel);
              }}
              className="size-4 accent-[var(--primary)]"
            />
            <span className="min-w-0 flex-1 text-sm font-medium">
              {UPDATE_CHANNEL_UI_LABELS[channel]}
            </span>
            {active ? (
              <CheckIcon aria-hidden className="size-4 text-primary" />
            ) : null}
          </label>
        );
      })}
    </div>
  );
}
