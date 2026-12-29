import { useRef } from "react";
import { motion } from "framer-motion";
import { SERVICE_LIST, type ServiceId } from "@/services/platform/lib/services";
import { cn } from "@/lib/utils";

export function ServiceSwitcher({
  value,
  onChange,
  layoutId,
  size = "md",
}: {
  value: ServiceId;
  onChange: (id: ServiceId) => void;
  layoutId: string;
  size?: "md" | "lg";
}) {
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const handleKeyDown = (e: React.KeyboardEvent, idx: number) => {
    let nextIdx: number | null = null;
    if (e.key === "ArrowRight") nextIdx = (idx + 1) % SERVICE_LIST.length;
    else if (e.key === "ArrowLeft") nextIdx = (idx - 1 + SERVICE_LIST.length) % SERVICE_LIST.length;
    else if (e.key === "Home") nextIdx = 0;
    else if (e.key === "End") nextIdx = SERVICE_LIST.length - 1;
    if (nextIdx !== null) {
      e.preventDefault();
      const target = SERVICE_LIST[nextIdx];
      if (target) {
        onChange(target.id);
        tabRefs.current[nextIdx]?.focus();
      }
    }
  };

  return (
    <div
      role="tablist"
      aria-label="Choose a game"
      className="glass inline-flex max-w-full items-center gap-1 overflow-x-auto no-scrollbar rounded-full p-1"
    >
      {SERVICE_LIST.map((s, idx) => {
        const active = s.id === value;
        return (
          <button
            key={s.id}
            ref={(el) => {
              tabRefs.current[idx] = el;
            }}
            type="button"
            role="tab"
            aria-selected={active}
            tabIndex={active ? 0 : -1}
            onClick={() => onChange(s.id)}
            onKeyDown={(e) => handleKeyDown(e, idx)}
            className={cn(
              "relative shrink-0 cursor-pointer rounded-full font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-svc/80 focus-visible:ring-offset-2 focus-visible:ring-offset-black min-h-[40px] sm:min-h-0 inline-flex items-center justify-center",
              size === "lg" ? "px-4 sm:px-5 py-2.5 text-sm" : "px-3.5 py-2 sm:py-1.5 text-xs sm:text-sm",
              active ? "text-background" : "text-muted-foreground hover:text-foreground",
            )}
          >
            {active && (
              <motion.span
                layoutId={layoutId}
                className="absolute inset-0 rounded-full bg-svc glow-svc"
                transition={{ type: "spring", stiffness: 420, damping: 34 }}
              />
            )}
            <span className="relative z-10">{size === "lg" ? s.name : s.short}</span>
          </button>
        );
      })}
    </div>
  );
}
