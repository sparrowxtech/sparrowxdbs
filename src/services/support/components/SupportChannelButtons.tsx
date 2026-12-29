import React from "react";
import {
  DISCORD_SUPPORT_LABEL,
  DISCORD_SUPPORT_URL,
  WHATSAPP_SUPPORT_DISPLAY,
  buildWhatsAppSupportUrl,
} from "@/services/support/lib/whatsapp-support";
import { IAAS_ONLY_REVIEW_MODE } from "@/services/security/lib/compliance-mode";

export function DiscordLogo({ className = "size-4" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className={className} fill="currentColor">
      <path d="M20.317 4.369A19.79 19.79 0 0 0 15.432 2.85a.074.074 0 0 0-.079.037c-.21.375-.444.864-.608 1.249a18.27 18.27 0 0 0-5.487 0 12.64 12.64 0 0 0-.617-1.249.077.077 0 0 0-.079-.037A19.736 19.736 0 0 0 3.677 4.37a.07.07 0 0 0-.032.027C.533 9.046-.32 13.58.099 18.057a.082.082 0 0 0 .031.056 19.9 19.9 0 0 0 5.993 3.03.078.078 0 0 0 .084-.028c.462-.63.874-1.295 1.226-1.994a.076.076 0 0 0-.041-.106 13.1 13.1 0 0 1-1.872-.892.077.077 0 0 1-.008-.128c.126-.094.252-.192.372-.291a.074.074 0 0 1 .077-.01c3.927 1.793 8.18 1.793 12.061 0a.074.074 0 0 1 .078.009c.12.1.246.198.373.292a.077.077 0 0 1-.006.127 12.3 12.3 0 0 1-1.873.892.077.077 0 0 0-.041.107c.36.698.772 1.362 1.225 1.993a.076.076 0 0 0 .084.029 19.84 19.84 0 0 0 6.002-3.03.077.077 0 0 0 .032-.055c.5-5.177-.838-9.674-3.549-13.66a.061.061 0 0 0-.031-.028ZM8.02 15.331c-1.183 0-2.157-1.086-2.157-2.419 0-1.333.955-2.419 2.157-2.419 1.21 0 2.176 1.095 2.157 2.42 0 1.332-.955 2.418-2.157 2.418Zm7.975 0c-1.183 0-2.157-1.086-2.157-2.419 0-1.333.955-2.419 2.157-2.419 1.21 0 2.176 1.095 2.157 2.42 0 1.332-.946 2.418-2.157 2.418Z" />
    </svg>
  );
}

export function WhatsAppGlyph({ className = "size-4" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className={className} fill="currentColor">
      <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51a12.8 12.8 0 0 0-.57-.01c-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 0 1-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 0 1-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 0 1 2.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0 0 12.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.88 11.88 0 0 0 5.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 0 0-3.48-8.413Z" />
    </svg>
  );
}

export interface SupportChannelButtonsProps {
  /** Pre-filled WhatsApp message. */
  whatsappMessage?: string | undefined;
  /** Visual size. */
  size?: "sm" | "md" | undefined;
  /** Stack vertically on all breakpoints. */
  stacked?: boolean | undefined;
  /** Hide the WhatsApp phone number inside the WhatsApp button. */
  compact?: boolean | undefined;
  className?: string | undefined;
  discordLabel?: string | undefined;
  whatsappLabel?: string | undefined;
}

/**
 * Unified SparrowX support desk buttons — Discord + WhatsApp side by side.
 * Use everywhere a support / contact / order CTA is shown.
 */
export function SupportChannelButtons({
  whatsappMessage,
  size = "md",
  stacked = false,
  compact = false,
  className = "",
  discordLabel = "Discord Support",
  whatsappLabel = "WhatsApp",
}: SupportChannelButtonsProps) {
  const pad = size === "sm" ? "px-3 py-1.5 text-xs" : "px-4 py-2.5 text-sm";
  const icon = size === "sm" ? "size-3.5" : "size-4";
  return (
    <div
      data-testid="support-channel-buttons"
      className={`flex ${stacked ? "flex-col" : "flex-col sm:flex-row"} gap-2 ${className}`}
    >
      {!IAAS_ONLY_REVIEW_MODE && (
      <a
        href={DISCORD_SUPPORT_URL}
        target="_blank"
        rel="noopener noreferrer"
        aria-label={`${DISCORD_SUPPORT_LABEL} (opens Discord)`}
        className={`inline-flex flex-1 items-center justify-center gap-2 rounded-xl border border-[#5865F2]/45 bg-[#5865F2]/15 hover:bg-[#5865F2]/30 hover:border-[#5865F2]/70 ${pad} font-semibold text-indigo-100 hover:text-white transition-colors`}
      >
        <DiscordLogo className={`${icon} text-[#8B95FF]`} />
        <span>{discordLabel}</span>
      </a>
      )}
      <a
        href={buildWhatsAppSupportUrl(whatsappMessage)}
        target="_blank"
        rel="noopener noreferrer"
        aria-label={`WhatsApp Support ${WHATSAPP_SUPPORT_DISPLAY} (opens WhatsApp)`}
        className={`inline-flex flex-1 items-center justify-center gap-2 rounded-xl border border-emerald-500/40 bg-emerald-500/12 hover:bg-emerald-500/25 hover:border-emerald-400/65 ${pad} font-semibold text-emerald-100 hover:text-white transition-colors`}
      >
        <WhatsAppGlyph className={`${icon} text-emerald-400`} />
        <span>{whatsappLabel}</span>
        {!compact && (
          <span className="font-mono text-[0.85em] text-emerald-300/80">
            {WHATSAPP_SUPPORT_DISPLAY}
          </span>
        )}
      </a>
    </div>
  );
}
