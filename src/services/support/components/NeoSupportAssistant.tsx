import React, { useEffect, useState } from "react";
import { ArrowUpRight, X } from "lucide-react";
import { NeoMascot3D } from "@/services/support/components/NeoMascot3D";
import {
  buildWhatsAppSupportUrl,
  DISCORD_SUPPORT_URL,
  WHATSAPP_SUPPORT_DISPLAY,
} from "@/services/support/lib/whatsapp-support";
import { DiscordLogo, WhatsAppGlyph } from "@/services/support/components/SupportChannelButtons";
import { IAAS_ONLY_REVIEW_MODE } from "@/services/security/lib/compliance-mode";

export const OPEN_NEO_ASSISTANT_EVENT = "spx:open-neo-assistant";

export function openNeoSupportAssistant(message?: string) {
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent(OPEN_NEO_ASSISTANT_EVENT, {
      detail: { prompt: message },
    }),
  );
}

/**
 * Lightweight global Neo launcher.
 * Clicking Neo anywhere on the site opens a compact WhatsApp & Discord
 * direct support contact card—no AI chat, web chat, or ticket drawer.
 */
export function NeoSupportAssistant() {
  const [open, setOpen] = useState(false);
  const [contextMessage, setContextMessage] = useState<string | undefined>(undefined);

  useEffect(() => {
    const handleOpen = (e: Event) => {
      const detail = (e as CustomEvent<{ prompt?: string } | undefined>).detail;
      setContextMessage(detail?.prompt?.trim() ? detail.prompt.trim() : undefined);
      setOpen(true);
    };
    window.addEventListener(OPEN_NEO_ASSISTANT_EVENT, handleOpen);
    return () => window.removeEventListener(OPEN_NEO_ASSISTANT_EVENT, handleOpen);
  }, []);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open]);

  const whatsappUrl = buildWhatsAppSupportUrl(contextMessage);

  return (
    <>
      {!open && (
        <div
          data-neo-assistant="launcher"
          className="fixed bottom-[max(0.75rem,env(safe-area-inset-bottom))] right-3 z-40 flex items-center pointer-events-none"
        >
          <button
            type="button"
            onClick={() => setOpen(true)}
            aria-label="Contact SparrowX Support"
            title="Neo · Contact Support (WhatsApp & Discord)"
            className="pointer-events-auto group relative bg-transparent border-0 p-0 transition-transform duration-200 hover:scale-110 hover:-rotate-3 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)] rounded-full"
          >
            <NeoMascot3D pose="hero" size="sm" floating interactive={false} />
          </button>
        </div>
      )}

      {open && (
        <aside
          data-neo-assistant="open"
          aria-label="SparrowX Support Contact"
          className="fixed inset-x-3 sm:inset-x-auto sm:right-4 bottom-[max(0.75rem,env(safe-area-inset-bottom))] z-50 mx-auto sm:mx-0 w-auto sm:w-[340px] max-w-[340px] rounded-2xl border border-white/[0.14] bg-[#080B12]/96 text-[#F4F6FA] shadow-[0_24px_80px_rgba(0,0,0,0.88)] backdrop-blur-2xl overflow-hidden"
        >
          <div className="px-4 py-3.5 border-b border-white/[0.08] flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="-my-2 shrink-0">
                <NeoMascot3D pose="greeting" size="sm" floating={false} interactive={false} />
              </div>
              <div className="min-w-0">
                <h2 className="text-sm font-bold text-white tracking-tight">SparrowX Support</h2>
                <p className="text-[11px] text-zinc-400 truncate">
                  Neo connects you with our support team
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="Close support contact"
              className="shrink-0 inline-flex size-8 items-center justify-center rounded-lg border border-white/[0.1] bg-white/[0.04] hover:bg-white/[0.1] text-zinc-400 hover:text-white transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]"
            >
              <X className="size-4" aria-hidden="true" />
            </button>
          </div>

          <div className="p-4 space-y-2.5">
            <a
              href={whatsappUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="flex w-full items-center justify-between gap-3 rounded-xl border border-emerald-500/40 bg-emerald-500/12 hover:bg-emerald-500/22 hover:border-emerald-400/65 px-3.5 py-3 transition-colors group"
            >
              <span className="flex items-center gap-3 min-w-0">
                <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-emerald-500/18 border border-emerald-500/30">
                  <WhatsAppGlyph className="size-4 text-emerald-400" />
                </span>
                <span className="min-w-0">
                  <span className="block text-sm font-semibold text-emerald-100 group-hover:text-white">
                    WhatsApp Support
                  </span>
                  <span className="block font-mono text-[11px] text-emerald-300/80 tabular-nums">
                    {WHATSAPP_SUPPORT_DISPLAY}
                  </span>
                </span>
              </span>
              <ArrowUpRight
                className="size-4 shrink-0 text-emerald-400/80 group-hover:text-emerald-300"
                aria-hidden="true"
              />
            </a>

            {!IAAS_ONLY_REVIEW_MODE && (
              <a
                href={DISCORD_SUPPORT_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="flex w-full items-center justify-between gap-3 rounded-xl border border-[#5865F2]/45 bg-[#5865F2]/15 hover:bg-[#5865F2]/28 hover:border-[#5865F2]/70 px-3.5 py-3 transition-colors group"
              >
                <span className="flex items-center gap-3 min-w-0">
                  <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-[#5865F2]/20 border border-[#5865F2]/35">
                    <DiscordLogo className="size-4 text-[#8B95FF]" />
                  </span>
                  <span className="min-w-0">
                    <span className="block text-sm font-semibold text-indigo-100 group-hover:text-white">
                      Discord Support
                    </span>
                    <span className="block font-mono text-[11px] text-indigo-300/80">
                      discord.gg/JutnArETVD
                    </span>
                  </span>
                </span>
                <ArrowUpRight
                  className="size-4 shrink-0 text-[#8B95FF] group-hover:text-white"
                  aria-hidden="true"
                />
              </a>
            )}
          </div>
        </aside>
      )}
    </>
  );
}
