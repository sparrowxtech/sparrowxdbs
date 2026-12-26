import { useEffect, useRef } from "react";

export interface VisibilityAwareIntervalOptions {
  /** Whether polling is currently active. Defaults to true. */
  enabled?: boolean;
  /** Fire callback immediately when enabled becomes true. Defaults to false. */
  runImmediately?: boolean;
}

/**
 * Runs a polling callback at `intervalMs` only while the document tab is visible.
 * Automatically pauses when `document.hidden` is true and cleans up on unmount.
 */
export function useVisibilityAwareInterval(
  callback: () => void,
  intervalMs: number | null,
  options: VisibilityAwareIntervalOptions = {},
): void {
  const { enabled = true, runImmediately = false } = options;
  const callbackRef = useRef(callback);
  callbackRef.current = callback;

  useEffect(() => {
    if (typeof window === "undefined" || !enabled || intervalMs == null || intervalMs <= 0) {
      return;
    }

    if (runImmediately && document.visibilityState === "visible") {
      callbackRef.current();
    }

    const timer = window.setInterval(() => {
      if (document.visibilityState === "hidden") return;
      callbackRef.current();
    }, intervalMs);

    return () => {
      window.clearInterval(timer);
    };
  }, [enabled, intervalMs, runImmediately]);
}
