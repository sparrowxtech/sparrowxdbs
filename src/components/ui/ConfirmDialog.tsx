import React, { useEffect, useId, useRef, useState } from "react";
import { AlertTriangle, X } from "lucide-react";

export interface ConfirmDialogProps {
  open: boolean;
  title: string;
  description: React.ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: "danger" | "warning" | "default";
  /**
   * When set, the user must type this exact string before the confirm button unlocks.
   * Ideal for irreversible actions like dropping a database or terminating a server.
   */
  requireConfirmText?: string | undefined;
  busy?: boolean;
  onConfirm: () => void | Promise<void>;
  onCancel: () => void;
}

/**
 * Reusable Midnight Black confirmation modal built on the native `<dialog>` element
 * (styled via `.spx-native-dialog`), replacing raw `window.confirm()` / `confirm()` popups.
 */
export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel = "Confirm",
  cancelLabel = "Cancel",
  tone = "danger",
  requireConfirmText,
  busy = false,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const titleId = useId();
  const descId = useId();
  const inputId = useId();
  const [typedText, setTypedText] = useState("");

  const trimmedTarget = requireConfirmText?.trim() ?? "";
  const needsTextMatch = trimmedTarget.length > 0;
  const textMatches = !needsTextMatch || typedText.trim() === trimmedTarget;

  useEffect(() => {
    const el = dialogRef.current;
    if (!el) return;
    if (open) {
      setTypedText("");
      if (typeof el.showModal === "function") {
        if (!el.open) el.showModal();
      } else {
        el.setAttribute("open", "");
      }
      if (needsTextMatch) {
        requestAnimationFrame(() => inputRef.current?.focus());
      }
    } else if (typeof el.close === "function" && el.open) {
      el.close();
    } else {
      el.removeAttribute("open");
    }
  }, [open, needsTextMatch]);

  if (!open) return null;

  const confirmBtnClass =
    tone === "danger"
      ? "bg-rose-600 hover:bg-rose-500 text-white border border-rose-500/50"
      : tone === "warning"
        ? "bg-amber-500 hover:bg-amber-400 text-black border border-amber-400/60"
        : "bg-white hover:bg-zinc-200 text-black border border-white/20";

  const iconWrapClass =
    tone === "danger"
      ? "bg-rose-500/15 border-rose-500/35 text-rose-300"
      : tone === "warning"
        ? "bg-amber-500/15 border-amber-500/35 text-amber-300"
        : "bg-white/[0.06] border-white/15 text-zinc-200";

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      aria-describedby={descId}
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) onCancel();
      }}
      onClick={(e) => {
        if (e.target === dialogRef.current && !busy) onCancel();
      }}
      className="spx-native-dialog w-[min(460px,calc(100vw-1.5rem))] rounded-2xl border border-white/12 bg-[#080808] p-0 text-[#F4F6FA] shadow-[0_24px_80px_rgba(0,0,0,0.95)] backdrop:bg-black/80 backdrop:backdrop-blur-sm"
    >
      <div className="p-5 sm:p-6 space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <div className={`size-9 rounded-xl border grid place-items-center shrink-0 ${iconWrapClass}`}>
              <AlertTriangle className="size-4" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <h2 id={titleId} className="text-base font-semibold text-white tracking-tight">
                {title}
              </h2>
              <div id={descId} className="mt-1.5 text-xs sm:text-[13px] leading-relaxed text-zinc-300">
                {description}
              </div>
            </div>
          </div>

          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            aria-label="Close confirmation dialog"
            className="size-8 rounded-lg border border-white/10 bg-[#050505] hover:bg-white/10 text-zinc-300 hover:text-white grid place-items-center shrink-0 cursor-pointer transition-colors disabled:opacity-50"
          >
            <X className="size-4" aria-hidden="true" />
          </button>
        </div>

        {needsTextMatch && (
          <div className="space-y-1.5 rounded-xl border border-white/10 bg-[#050505] p-3.5">
            <label htmlFor={inputId} className="block text-[11px] font-mono text-zinc-300">
              Type <span className="font-bold text-white select-all">{trimmedTarget}</span> to confirm:
            </label>
            <input
              ref={inputRef}
              id={inputId}
              type="text"
              autoComplete="off"
              spellCheck={false}
              value={typedText}
              onChange={(e) => setTypedText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && textMatches && !busy) {
                  e.preventDefault();
                  void onConfirm();
                }
              }}
              placeholder={trimmedTarget}
              className="w-full rounded-lg border border-white/15 bg-black px-3 py-2 text-xs font-mono text-white placeholder:text-zinc-500 focus:outline-none focus-visible:border-rose-400/70 focus-visible:ring-2 focus-visible:ring-rose-500/25"
            />
            {typedText.length > 0 && (
              <p
                className={`text-[11px] font-mono ${
                  textMatches ? "text-emerald-400" : "text-amber-300"
                }`}
              >
                {textMatches
                  ? "Confirmation matched — ready to proceed"
                  : `Input must match "${trimmedTarget}" exactly`}
              </p>
            )}
          </div>
        )}

        <div className="flex flex-col-reverse sm:flex-row sm:items-center justify-end gap-2 pt-2 border-t border-white/[0.08]">
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            className="min-h-[38px] rounded-lg border border-white/12 bg-[#050505] hover:bg-white/[0.07] px-4 py-2 text-xs font-medium text-zinc-200 hover:text-white cursor-pointer transition-colors disabled:opacity-50"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            disabled={busy || !textMatches}
            onClick={() => void onConfirm()}
            className={`min-h-[38px] rounded-lg px-4 py-2 text-xs font-semibold cursor-pointer transition-colors disabled:opacity-45 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60 ${confirmBtnClass}`}
          >
            {busy ? "Working…" : confirmLabel}
          </button>
        </div>
      </div>
    </dialog>
  );
}
