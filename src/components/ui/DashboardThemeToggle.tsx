import { Moon, Sun } from "lucide-react";
import { cn } from "@/lib/utils";
import { useDashboardTheme } from "@/services/platform/lib/dashboard-theme";

export interface DashboardThemeToggleProps {
  compact?: boolean;
  className?: string;
}

/**
 * Adaptive Light/Dark theme switch strictly for SparrowX Client Areas & Dashboards.
 * Display-only consumer of the dashboard theme state; parent dashboard shell owns `active = true`.
 */
export function DashboardThemeToggle({ compact = false, className }: DashboardThemeToggleProps) {
  const { preference, resolvedTheme, isDark, toggleTheme } = useDashboardTheme(false);
  const nextLabel = isDark ? "Switch to light mode" : "Switch to dark mode";
  const modeHint = preference === "system" ? "Auto (System)" : `Pinned ${resolvedTheme}`;

  return (
    <button
      type="button"
      onClick={toggleTheme}
      aria-label={nextLabel}
      aria-pressed={!isDark}
      title={`${nextLabel} · ${modeHint}`}
      data-testid="dashboard-theme-toggle"
      className={cn(
        "spx-dash-theme-toggle inline-flex items-center justify-center gap-1.5 rounded-lg border transition-colors cursor-pointer shrink-0",
        compact ? "h-8.5 px-2.5 text-xs" : "h-9 px-3 text-xs font-medium",
        className,
      )}
    >
      {isDark ? (
        <Sun className="size-3.5 text-amber-300 shrink-0" aria-hidden="true" />
      ) : (
        <Moon className="size-3.5 text-slate-700 shrink-0" aria-hidden="true" />
      )}
      <span className={cn("font-medium", compact ? "hidden sm:inline" : "inline")}>
        {isDark ? "Light" : "Dark"}
      </span>
    </button>
  );
}
