import * as React from "react";
import { cn } from "@/lib/utils";

export interface EmptyStateAction {
  label: string;
  onClick?: () => void;
  href?: string;
  icon?: React.ReactNode;
  variant?: "primary" | "secondary";
}

export interface EmptyStateProps {
  icon?: React.ReactNode;
  title: string;
  description?: string;
  action?: EmptyStateAction;
  secondaryAction?: EmptyStateAction;
  compact?: boolean;
  className?: string;
}

function ActionButton({ item }: { item: EmptyStateAction }) {
  const isPrimary = item.variant !== "secondary";
  const classes = cn(
    "inline-flex min-h-[44px] sm:min-h-[36px] items-center justify-center gap-1.5 rounded-lg px-4 py-2 sm:py-1.5 text-xs font-semibold transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40",
    isPrimary
      ? "bg-white text-black hover:bg-zinc-200"
      : "border border-white/[0.12] bg-white/[0.04] text-zinc-200 hover:bg-white/[0.09] hover:text-white",
  );

  if (item.href) {
    return (
      <a href={item.href} className={classes}>
        {item.icon}
        <span>{item.label}</span>
      </a>
    );
  }
  return (
    <button type="button" onClick={item.onClick} className={classes}>
      {item.icon}
      <span>{item.label}</span>
    </button>
  );
}

export function EmptyState({
  icon,
  title,
  description,
  action,
  secondaryAction,
  compact = false,
  className,
}: EmptyStateProps) {
  return (
    <div
      className={cn(
        "flex flex-col items-center justify-center text-center min-w-0",
        compact ? "px-4 py-7 space-y-2.5" : "px-5 py-10 sm:py-12 space-y-3",
        className,
      )}
    >
      {icon && (
        <div
          aria-hidden="true"
          className={cn(
            "grid place-items-center rounded-xl border border-white/[0.1] bg-white/[0.03] text-zinc-400 shrink-0",
            compact ? "size-9" : "size-11",
          )}
        >
          {icon}
        </div>
      )}
      <div className="space-y-1 max-w-md min-w-0">
        <p className={cn("font-semibold text-white", compact ? "text-xs sm:text-sm" : "text-sm")}>
          {title}
        </p>
        {description && (
          <p className="text-xs text-zinc-400 leading-relaxed">{description}</p>
        )}
      </div>
      {(action || secondaryAction) && (
        <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
          {action && <ActionButton item={action} />}
          {secondaryAction && <ActionButton item={{ ...secondaryAction, variant: "secondary" }} />}
        </div>
      )}
    </div>
  );
}
