"use client";

import { usePathname } from "next/navigation";
import { useEffect } from "react";

import { escapeAirCodeStyle, isAirCodeSurface } from "@/lib/settings/air-code";

const executed = new Set<string>();

export function AirCode({ css, js, scopedCSS, scopedJS, initialPath }: {
  css: string[];
  js: string[];
  scopedCSS: string[];
  scopedJS: string[];
  initialPath: string;
}) {
  const pathname = usePathname();
  const allowed = isAirCodeSurface(pathname);
  const scoped = pathname === initialPath;
  useEffect(() => {
    if (!allowed) return;

    const scripts = scoped ? [...js, ...scopedJS] : js;
    for (const source of scripts) {
      if (executed.has(source)) continue;
      executed.add(source);
      const script = document.createElement("script");
      script.text = source;
      document.body.append(script);
      script.remove();
    }
  }, [allowed, js, scoped, scopedJS]);

  if (!allowed) return null;

  return (scoped ? [...css, ...scopedCSS] : css).map((source, index) => (
    <style key={index} dangerouslySetInnerHTML={{ __html: escapeAirCodeStyle(source) }} />
  ));
}
