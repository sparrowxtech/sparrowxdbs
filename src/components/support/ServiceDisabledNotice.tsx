import React from "react";
import { ArrowLeft, AlertTriangle } from "lucide-react";
import {
  getTemporarilyDisabledConfig,
  type TemporarilyDisabledServiceKey,
} from "@/lib/service-availability";
import { SupportChannelButtons } from "@/components/support/SupportChannelButtons";

export interface ServiceDisabledNoticeProps {
  service: TemporarilyDisabledServiceKey;
  /** Optional override for the back link href. Defaults to https://sparrowx.net */
  homeHref?: string;
}

export function ServiceDisabledNotice({
  service,
  homeHref = "https://sparrowx.net",
}: ServiceDisabledNoticeProps) {
  const config = getTemporarilyDisabledConfig(service);

  return (
    <main
      data-testid={`service-disabled-notice-${service}`}
      role="status"
      aria-live="polite"
      className="min-h-dvh w-full bg-[#05070B] text-white flex items-center justify-center px-4 py-12"
    >
      <div className="w-full max-w-lg rounded-2xl border border-white/12 bg-[#090C14] p-7 sm:p-9 space-y-6">
        <div className="flex items-center gap-3">
          <img
            src={config.logoSrc}
            alt={config.logoAlt}
            className="size-9 rounded-lg object-contain bg-black/40 border border-white/10 p-1 shrink-0"
          />
          <div className="min-w-0">
            <div className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
              {config.serviceName}
            </div>
            <div className="text-xs font-mono text-zinc-500 truncate">
              {config.domain}
            </div>
          </div>
        </div>

        <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 flex items-start gap-3">
          <AlertTriangle
            className="size-5 text-amber-400 shrink-0 mt-0.5"
            aria-hidden="true"
          />
          <div className="space-y-1">
            <div className="text-xs font-semibold uppercase tracking-wider text-amber-300">
              Temporarily Disabled
            </div>
            <p className="text-sm text-amber-100/90 leading-relaxed">
              {config.message}
            </p>
          </div>
        </div>

        <div className="space-y-2">
          <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-white">
            {config.title}
          </h1>
          <p className="text-sm text-zinc-400 leading-relaxed">
            {config.detail}
          </p>
        </div>

        <div className="pt-1 space-y-3">
          <SupportChannelButtons
            whatsappMessage={`Hi SparrowX, I have a question regarding ${config.serviceName} (${config.domain}) being temporarily disabled.`}
            size="sm"
            compact
          />
          <a
            href={homeHref}
            className="w-full inline-flex items-center justify-center gap-2 rounded-xl border border-white/12 bg-white/[0.04] hover:bg-white/[0.09] px-4 py-2.5 text-sm font-medium text-zinc-200 hover:text-white transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40"
          >
            <ArrowLeft className="size-4" aria-hidden="true" />
            <span>Back to SparrowX Home</span>
          </a>
        </div>
      </div>
    </main>
  );
}
