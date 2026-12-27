import type * as React from "react";

import { cn } from "@/lib/utils";

/**
 * Fades content in as it scrolls into view.
 *
 * Pure CSS: `animation-timeline: view()` ties the animation to the element's
 * own scroll position, so there is no IntersectionObserver, no client bundle,
 * and no re-render. This stays a Server Component.
 *
 * Progressive enhancement is inverted from the usual approach — browsers
 * without scroll-driven animations never apply the `from` keyframe at all, so
 * content is simply visible rather than stuck at `opacity: 0`.
 *
 * `delay` is expressed in scroll-range percent (not milliseconds, which have no
 * meaning on a scroll timeline) and staggers siblings as they enter.
 */
export function Reveal({
  children,
  className,
  delay = 0,
  style,
  ...props
}: React.ComponentProps<"div"> & { delay?: number }) {
  return (
    <div
      style={
        {
          "--reveal-range": `entry ${delay}% entry ${delay + 60}%`,
          ...style,
        } as React.CSSProperties
      }
      className={cn("reveal", className)}
      {...props}
    >
      {children}
    </div>
  );
}
