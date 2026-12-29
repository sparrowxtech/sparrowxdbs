import { Check, X } from "lucide-react";

const COMPARISON_ROWS = [
  {
    capability: "Utility Access (Keys, File Drop)",
    sparrowx: "Zero login required. 100% instant browser execution",
    legacy: "Mandatory account, phone SMS verification & credit card",
  },
  {
    capability: "Bandwidth & Data Egress",
    sparrowx: "100% Free unmetered egress. Zero surprise bills",
    legacy: "Punitive $0.09/GB egress tax charged every month",
  },
  {
    capability: "Data Privacy & Sovereign Keys",
    sparrowx: "Encrypted in your browser with no tracking",
    legacy: "Centralized metadata logging & tracking for marketing",
  },
  {
    capability: "Autonomous DDoS Defense",
    sparrowx: "Sub-second automated Anycast deflection & origin cloaking",
    legacy: "High enterprise add-on costs ($3,000+/mo) or delayed blackholing",
  },
  {
    capability: "Engineering Support Access",
    sparrowx: "Direct email & Discord access to the engineers writing the code (< 4hr SLA)",
    legacy: "Tiered paywalled support contracts ($100+/mo) or slow bots",
  },
] as const;

export function ComparisonSection() {
  return (
    <section
      id="comparison"
      aria-labelledby="comparison-heading"
      className="border-t border-white/15 bg-[#05060A] px-4 sm:px-6 py-12 sm:py-16 scroll-mt-24 overflow-x-clip"
    >
      <div className="max-w-7xl mx-auto space-y-8">
        <div className="space-y-2">
          <h2
            id="comparison-heading"
            className="text-2xl sm:text-3xl font-extrabold text-white tracking-tight font-sans text-balance"
          >
            Why Builders Choose SparrowX vs Legacy Monopolies
          </h2>
          <p className="text-xs sm:text-sm text-zinc-300 max-w-2xl leading-relaxed">
            We eliminated the corporate red tape, mandatory credit cards for simple utilities, and
            surprise bandwidth bills. Here is how we compare.
          </p>
        </div>

        {/* Mobile Stacked Comparison Cards (Zero Horizontal Scroll on 320px-767px) */}
        <div className="md:hidden space-y-3 font-mono text-xs">
          {COMPARISON_ROWS.map((row) => (
            <article
              key={row.capability}
              className="rounded-lg border border-white/15 bg-[#090B10] overflow-hidden shadow-lg"
            >
              <div className="px-4 py-3 border-b border-white/15 bg-[#0D1017] font-semibold text-white">
                {row.capability}
              </div>
              <div className="p-4 bg-white/[0.04] border-b border-white/10 space-y-1">
                <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-zinc-300">
                  <span className="size-1.5 rounded-full bg-white" aria-hidden="true" />
                  <span>SparrowX Cloud</span>
                </div>
                <div className="flex items-start gap-2 text-white leading-relaxed">
                  <Check className="size-4 text-emerald-400 shrink-0 mt-0.5" aria-hidden="true" />
                  <span className="min-w-0 break-words">{row.sparrowx}</span>
                </div>
              </div>
              <div className="p-4 space-y-1">
                <div className="text-[10px] font-bold uppercase tracking-wider text-zinc-400">
                  Legacy Cloud Providers
                </div>
                <div className="flex items-start gap-2 text-zinc-300 leading-relaxed">
                  <X className="size-4 text-zinc-400 shrink-0 mt-0.5" aria-hidden="true" />
                  <span className="min-w-0 break-words">{row.legacy}</span>
                </div>
              </div>
            </article>
          ))}
        </div>

        {/* Tablet & Desktop Comparison Table */}
        <div className="hidden md:block border border-white/20 bg-[#090B10] rounded-lg overflow-hidden shadow-xl">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs font-mono border-collapse min-w-[640px]">
              <caption className="sr-only">
                Feature comparison between SparrowX Cloud and legacy cloud providers
              </caption>
              <thead>
                <tr className="border-b border-white/20 bg-[#0D1017] text-zinc-300">
                  <th scope="col" className="p-4 font-bold text-white uppercase tracking-wider text-[11px] w-1/3">
                    Core Capability
                  </th>
                  <th scope="col" className="p-4 font-bold text-white uppercase tracking-wider text-[11px] w-1/3 bg-white/[0.08]">
                    <div className="flex items-center gap-1.5">
                      <span className="size-2 rounded-full bg-white" aria-hidden="true" />
                      <span>SparrowX Cloud</span>
                    </div>
                  </th>
                  <th scope="col" className="p-4 font-bold text-zinc-300 uppercase tracking-wider text-[11px] w-1/3">
                    Legacy Cloud Providers
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/15 text-zinc-300">
                {COMPARISON_ROWS.map((row) => (
                  <tr key={row.capability} className="hover:bg-white/[0.03] transition-colors">
                    <th scope="row" className="p-4 font-semibold text-white text-left">
                      {row.capability}
                    </th>
                    <td className="p-4 bg-white/[0.05] text-white">
                      <div className="flex items-start gap-2">
                        <Check className="size-4 text-white shrink-0 mt-0.5" aria-hidden="true" />
                        <span>{row.sparrowx}</span>
                      </div>
                    </td>
                    <td className="p-4 text-zinc-300">
                      <div className="flex items-start gap-2">
                        <X className="size-4 text-zinc-400 shrink-0 mt-0.5" aria-hidden="true" />
                        <span>{row.legacy}</span>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </section>
  );
}
