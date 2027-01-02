"use client";
import { Button } from "@/components/ui/button";
export default function StoreError({ reset }: { reset: () => void }) {
  return (
    <div role="alert" className="space-y-4">
      <p>暂时无法读取应用信息。</p>
      <Button onClick={reset}>重试</Button>
    </div>
  );
}
