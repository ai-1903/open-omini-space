import type { ReactNode } from "react";
import { cn } from "cn";

import { Label } from "@/components/ui/label";

export function FormField({
  id,
  label,
  description,
  error,
  width = "fill",
  multiline = false,
  className,
  children,
}: {
  id: string;
  label: ReactNode;
  description?: string;
  error?: string;
  width?: "compact" | "fill" | "stacked";
  multiline?: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={cn("form-field", className)} data-width={width} data-multiline={multiline || undefined}>
      <div className="form-field-row">
        <div className="form-field-caption">
          <Label htmlFor={id} className="leading-5">{label}</Label>
          {description && <p id={`${id}-description`} className="mt-1 text-xs leading-relaxed text-muted-foreground">{description}</p>}
        </div>
        <div className="form-field-control min-w-0">
          {children}
          {error && <p id={`${id}-error`} className="mt-1.5 text-xs text-destructive" role="alert">{error}</p>}
        </div>
      </div>
    </div>
  );
}
